-- RT-01: "Cash on hand" was worked out in the browser as the sum of the cash movements stamped
-- before the device's clock. It left out the float, and a movement stamped with a sale's own time
-- was missed whenever the phone's clock was behind. It is now one server function.
--
-- Cash on hand, per currency =
--   for each till (a cashier's drawer): the last counted amount, or the float of the first shift
--     when that till has never been counted, plus the cash movements of its shifts since that count;
--   plus the cash movements outside any shift (cash the owner records with no shift open).
-- A later shift's float is the counted cash carried over, so it is not added again.
--
-- RT-02: cash could be paid out that the drawer didn't have. A trigger now checks every cash-out
-- (expense, supplier payment, petty cash, drop, refund, change, void) against the cash in that
-- shift's drawer, or the shop's cash on hand when no shift is open. When there isn't enough it
-- refuses: "Only ZiG15.00 cash recorded in the drawer". An owner or manager can override with a
-- reason, sent in the x-cash-override request header (base64 UTF-8); the override and its reason
-- go to the audit log. The check is in the database, so every function and every client obeys it.

create function _cash_on_hand(p_shop uuid) returns table (usd bigint, zwg bigint)
language sql stable security definer set search_path = public as $$
  with last_count as (
    select distinct on (cashier_id) cashier_id, id, counted_at, counted_usd_minor as u, counted_zwg_minor as z
      from shifts where shop_id = p_shop and counted_at is not null
     order by cashier_id, counted_at desc
  ),
  live as (
    select s.id, (lc.id is null) as first_drawer, s.float_usd_minor as fu, s.float_zwg_minor as fz
      from shifts s left join last_count lc on lc.cashier_id = s.cashier_id
     where s.shop_id = p_shop and s.counted_at is null and (lc.id is null or s.opened_at > lc.counted_at)
  ),
  moves as (
    select c.currency, sum(c.amount_minor) as t
      from cash_movements c
     where c.shop_id = p_shop and (c.shift_id is null or c.shift_id in (select id from live))
     group by c.currency
  )
  select ((select coalesce(sum(u), 0) from last_count) + (select coalesce(sum(fu), 0) from live where first_drawer)
          + coalesce((select t from moves where currency = 'USD'), 0))::bigint,
         ((select coalesce(sum(z), 0) from last_count) + (select coalesce(sum(fz), 0) from live where first_drawer)
          + coalesce((select t from moves where currency = 'ZWG'), 0))::bigint
$$;

-- For the Cash & shifts and Dashboard cards. Owners and managers only; others get null.
create function cash_on_hand() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r record;
begin
  if not is_manager() then return null; end if;
  select * into r from _cash_on_hand(my_shop_id());
  return jsonb_build_object('USD', r.usd, 'ZWG', r.zwg);
end;
$$;
grant execute on function cash_on_hand() to authenticated;

create function _money_text(p_currency currency_t, p_minor bigint) returns text
language sql immutable as $$
  select case when p_minor < 0 then '−' else '' end || case p_currency when 'USD' then 'US$' else 'ZiG' end
         || to_char(abs(p_minor) / 100.0, 'FM999,999,999,990.00')
$$;

-- The override reason a request carries, or null.
create function _cash_override() returns text
language plpgsql stable as $$
declare
  v text := nullif(current_setting('request.headers', true), '')::json ->> 'x-cash-override';
begin
  if v is null or v = '' then return null; end if;
  return nullif(trim(convert_from(decode(v, 'base64'), 'UTF8')), '');
exception when others then
  return null;
end;
$$;

create function _cash_out_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_have bigint;
  v_reason text;
  v_role text;
begin
  -- A sale made offline is replayed later: it already happened, so its change is not refused.
  if new.kind = 'change' and new.at < now() - interval '2 minutes' then return new; end if;
  if new.shift_id is not null then
    select case when new.currency = 'USD' then usd else zwg end into v_have from _expected_drawer(new.shift_id);
  else
    select case when new.currency = 'USD' then usd else zwg end into v_have from _cash_on_hand(new.shop_id);
  end if;
  v_have := coalesce(v_have, 0);
  if v_have + new.amount_minor >= 0 then return new; end if;

  v_reason := _cash_override();
  if v_reason is not null then
    select role into v_role from memberships where shop_id = new.shop_id and user_id = auth.uid() and status = 'active';
    if v_role not in ('owner', 'manager') then
      raise exception 'Only an owner or manager can pay out more cash than the drawer holds' using errcode = '42501';
    end if;
    if length(v_reason) < 3 then raise exception 'Say why the drawer is short'; end if;
    insert into audit_log (shop_id, user_id, action, entity, entity_id, before, after)
    values (new.shop_id, auth.uid(), 'cash.override', 'cash_movements', new.id,
            jsonb_build_object('in_drawer', v_have, 'currency', new.currency),
            to_jsonb(new) || jsonb_build_object('reason', v_reason));
    perform _touch(new.shop_id, 'audit');
    return new;
  end if;

  raise exception 'Only % cash recorded in the drawer', _money_text(new.currency, greatest(v_have, 0))
    using errcode = 'P0001', hint = 'cash_short';
end;
$$;

create trigger cash_out_check before insert on cash_movements
  for each row when (new.amount_minor < 0 and new.kind in ('expense', 'supplier_payment', 'drop', 'petty_cash', 'refund', 'change', 'void'))
  execute function _cash_out_check();

-- Every cash write refreshes the cash cards, whichever function made it.
create function _cash_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _touch(new.shop_id, 'cash');
  return null;
end;
$$;
create trigger cash_movements_touch after insert on cash_movements
  for each row execute function _cash_touch();
