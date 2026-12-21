-- BUG-09: shift controls and a blind cash-up.
--
-- Before: a cashier could have several open shifts in a race, could sell with no shift, saw the
-- expected cash while counting, and the app sent the "expected" figure itself. A difference needed no
-- reason and nobody approved it, and it reached neither cash on hand nor the P&L.
--
-- Now:
-- * One open shift per cashier (each cashier works one till), enforced by a unique index.
-- * New shops require an open shift to sell (settings.requireShift defaults to true).
-- * Closing is blind: the cashier sends only what they counted. The database works out what was
--   expected (float + the shift's cash movements) and stores both. Only then is the expected figure
--   shown. The count cannot be changed afterwards.
-- * A count that matches closes the shift. A difference needs a reason, then approval by an owner or
--   manager who is not the cashier (in a shop with nobody else to ask, the owner may approve their own).
-- * On approval the difference is posted as an 'over_short' cash movement per currency, and its USD
--   value (ZiG at the rate when counted) is stored on the shift for the P&L's "Cash over/short" line.

alter table shifts drop constraint shifts_status_check;
alter table shifts
  add constraint shifts_status_check check (status in ('open', 'counted', 'closed')),
  add column counted_at timestamptz,
  add column difference_reason text,
  add column approved_by uuid references auth.users (id),
  add column approved_at timestamptz,
  add column approval_note text,
  add column over_short_usd_minor bigint not null default 0;
comment on column shifts.status is 'open: selling; counted: drawer counted, difference awaiting a reason and approval; closed';
comment on column shifts.over_short_usd_minor is 'USD cents, counted − expected, posted when approved: + over, − short';

create unique index shifts_one_open on shifts (shop_id, cashier_id) where status = 'open';

alter table shops alter column settings set default
  '{"receiptWidth":"58","maxDiscountPct":0,"requireShift":true,"receiptFooter":"","vatRegistered":false,"tin":""}';

-- What the drawer should hold: the float plus every cash movement of the shift.
create function _expected_drawer(p_shift uuid) returns table (usd bigint, zwg bigint)
language sql stable security definer set search_path = public as $$
  select s.float_usd_minor + coalesce(sum(c.amount_minor) filter (where c.currency = 'USD'), 0),
         s.float_zwg_minor + coalesce(sum(c.amount_minor) filter (where c.currency = 'ZWG'), 0)
    from shifts s left join cash_movements c on c.shift_id = s.id
   where s.id = p_shift
   group by s.id
$$;

-- ZiG per USD in force at a moment.
create function _rate_at(p_shop uuid, p_at timestamptz) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select rate from rates where shop_id = p_shop and at <= p_at order by at desc limit 1),
                  (select rate from rates where shop_id = p_shop order by at limit 1), 1)
$$;

drop function close_shift(uuid, bigint, bigint, bigint, bigint);

-- p: { shift_id, counted_usd, counted_zwg }
-- Returns { status, expected_usd, expected_zwg, difference_usd, difference_zwg }.
create function close_shift(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  s shifts;
  e record;
  v_usd bigint := (p ->> 'counted_usd')::bigint;
  v_zwg bigint := (p ->> 'counted_zwg')::bigint;
  v_status text;
begin
  select * into s from shifts where id = (p ->> 'shift_id')::uuid and shop_id = m.shop_id for update;
  if not found then raise exception 'Shift not found'; end if;
  if s.status <> 'open' then raise exception 'This shift has already been counted'; end if;
  if s.cashier_id <> m.user_id and m.role = 'cashier' then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_usd is null or v_zwg is null or v_usd < 0 or v_zwg < 0 then raise exception 'Enter what you counted in each currency'; end if;

  select * into e from _expected_drawer(s.id);
  v_status := case when v_usd = e.usd and v_zwg = e.zwg then 'closed' else 'counted' end;
  update shifts set status = v_status, counted_at = now(), closed_at = now(),
         counted_usd_minor = v_usd, counted_zwg_minor = v_zwg, expected_usd_minor = e.usd, expected_zwg_minor = e.zwg
   where id = s.id;
  if v_status = 'counted' then
    insert into notifications (shop_id, kind, title, body, href)
    values (m.shop_id, 'shift', 'Shift ' || s.number || ' needs approval',
            m.full_name || ' counted a difference. Check the reason and approve it.', '/cash');
  end if;
  perform _touch(m.shop_id, 'shifts', 'notifications');
  return jsonb_build_object('status', v_status, 'expected_usd', e.usd, 'expected_zwg', e.zwg,
                            'difference_usd', v_usd - e.usd, 'difference_zwg', v_zwg - e.zwg);
end;
$$;

-- The cashier (or a manager) explains a difference. Allowed until the shift is approved.
create function explain_shift(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  s shifts;
begin
  select * into s from shifts where id = p_id and shop_id = m.shop_id for update;
  if not found or s.status <> 'counted' then raise exception 'Shift not found'; end if;
  if s.cashier_id <> m.user_id and m.role = 'cashier' then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the cash is different'; end if;
  update shifts set difference_reason = trim(p_reason) where id = s.id;
  perform _touch(m.shop_id, 'shifts');
end;
$$;

-- An owner or manager other than the cashier approves the difference; it is posted to cash and the P&L.
create function approve_shift(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  s shifts;
  v_rate numeric;
  v_d_usd bigint;
  v_d_zwg bigint;
begin
  select * into s from shifts where id = p_id and shop_id = m.shop_id for update;
  if not found or s.status <> 'counted' then raise exception 'Shift not found'; end if;
  if s.difference_reason is null then raise exception 'The cashier has not given a reason for the difference yet'; end if;
  if s.cashier_id = m.user_id and (m.role <> 'owner' or exists (
       select 1 from memberships x where x.shop_id = m.shop_id and x.status = 'active' and x.role in ('owner', 'manager') and x.user_id <> m.user_id)) then
    raise exception 'Someone else must approve your own cash-up';
  end if;
  v_d_usd := s.counted_usd_minor - s.expected_usd_minor;
  v_d_zwg := s.counted_zwg_minor - s.expected_zwg_minor;
  v_rate := _rate_at(m.shop_id, s.counted_at);
  if v_d_usd <> 0 then
    insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, s.id, 'USD', v_d_usd, 'over_short', s.number);
  end if;
  if v_d_zwg <> 0 then
    insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, s.id, 'ZWG', v_d_zwg, 'over_short', s.number);
  end if;
  update shifts set status = 'closed', approved_by = m.user_id, approved_at = now(), approval_note = nullif(trim(p_note), ''),
         over_short_usd_minor = v_d_usd + _convert(v_d_zwg, 'ZWG', 'USD', v_rate)
   where id = s.id;
  perform _touch(m.shop_id, 'shifts', 'cash');
end;
$$;

grant execute on function close_shift(jsonb), explain_shift(uuid, text), approve_shift(uuid, text) to authenticated;
