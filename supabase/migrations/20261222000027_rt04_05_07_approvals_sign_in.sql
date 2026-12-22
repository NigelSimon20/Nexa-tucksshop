-- RT-04: "Stock take MAIN-ST-000001 to approve" and "Shift … needs approval" stayed unread after
-- the item was decided. Deciding it now marks its notification read and resolved.
-- RT-05: Staff and roles said "Last signed in: Never" for an owner who had signed in: sign-up (and
-- any sign-in outside the sign-in route) didn't record it. It now follows auth.users.last_sign_in_at.
-- RT-07: an owner could approve their own stock count. A setting "Counts must be approved by
-- someone else" (settings.countsNeedOtherApprover) refuses that; when it has never been set it is
-- on if the shop has an active manager, so a one-person shop can still approve its own counts.
-- save_settings now merges the settings it knows over the stored ones, so a new setting is never
-- dropped by a screen that doesn't send it.

-- ---------- RT-04 ----------
create function _resolve_approval() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update notifications set read = true, resolved_at = coalesce(resolved_at, now())
   where shop_id = new.shop_id and resolved_at is null
     and ((tg_table_name = 'stock_takes' and kind = 'approval' and title = 'Stock take ' || new.number || ' to approve')
       or (tg_table_name = 'shifts' and kind = 'shift' and title = 'Shift ' || new.number || ' needs approval'));
  perform _touch(new.shop_id, 'notifications');
  return null;
end;
$$;

create trigger stock_take_resolve_notification after update of status on stock_takes
  for each row when (old.status = 'submitted' and new.status <> 'submitted') execute function _resolve_approval();
create trigger shift_resolve_notification after update of status on shifts
  for each row when (old.status = 'counted' and new.status = 'closed') execute function _resolve_approval();

-- Items already decided.
update notifications n set read = true, resolved_at = coalesce(t.decided_at, now())
  from stock_takes t
 where n.shop_id = t.shop_id and n.kind = 'approval' and n.resolved_at is null and t.status <> 'submitted'
   and n.title = 'Stock take ' || t.number || ' to approve';
update notifications n set read = true, resolved_at = coalesce(s.approved_at, now())
  from shifts s
 where n.shop_id = s.shop_id and n.kind = 'shift' and n.resolved_at is null and s.status = 'closed'
   and n.title = 'Shift ' || s.number || ' needs approval';

-- ---------- RT-05 ----------
create function _sync_last_sign_in() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update memberships set last_login_at = new.last_sign_in_at
   where user_id = new.id and last_login_at is distinct from new.last_sign_in_at;
  return null;
end;
$$;
create trigger sync_last_sign_in after update of last_sign_in_at on auth.users
  for each row when (new.last_sign_in_at is distinct from old.last_sign_in_at) execute function _sync_last_sign_in();

update memberships m set last_login_at = u.last_sign_in_at
  from auth.users u
 where u.id = m.user_id and u.last_sign_in_at is not null
   and (m.last_login_at is null or m.last_login_at < u.last_sign_in_at);

-- ---------- RT-07 ----------
create function _counts_need_other_approver(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((settings ->> 'countsNeedOtherApprover')::boolean,
                  exists (select 1 from memberships where shop_id = p_shop and role = 'manager' and status = 'active'))
    from shops where id = p_shop
$$;

create or replace function approve_stock_take(p_id uuid, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  t stock_takes;
  r record;
  prod products;
begin
  select * into t from stock_takes where id = p_id and shop_id = m.shop_id for update;
  if not found or t.status <> 'submitted' then raise exception 'Stock take not found'; end if;
  if p_ok and t.created_by = m.user_id and _counts_need_other_approver(m.shop_id) then
    raise exception 'Someone else must approve your own count (Settings: counts must be approved by someone else)';
  end if;
  if not p_ok and coalesce(trim(p_note), '') = '' then raise exception 'Say why the count is rejected'; end if;
  if p_ok then
    for r in select * from stock_take_lines where stock_take_id = t.id and counted <> expected loop
      update products set stock = stock + (r.counted - r.expected) where id = r.product_id returning * into prod;
      insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
      values (m.shop_id, r.product_id, 'count', r.counted - r.expected, prod.avg_cost_minor, t.number);
      perform _stock_alert(m.shop_id, prod, now());
    end loop;
  end if;
  update stock_takes set status = case when p_ok then 'approved' else 'rejected' end,
         decided_by = m.user_id, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = t.id;
  perform _touch(m.shop_id, 'products', 'stock', 'notifications');
end;
$$;

create or replace function save_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner');
  v jsonb := '{}';
begin
  if p ? 'receiptWidth' then v := v || jsonb_build_object('receiptWidth', case when p ->> 'receiptWidth' = '80' then '80' else '58' end); end if;
  if p ? 'maxDiscountPct' then v := v || jsonb_build_object('maxDiscountPct', greatest(0, least(100, coalesce((p ->> 'maxDiscountPct')::numeric, 0)))); end if;
  if p ? 'requireShift' then v := v || jsonb_build_object('requireShift', coalesce((p ->> 'requireShift')::boolean, false)); end if;
  if p ? 'receiptFooter' then v := v || jsonb_build_object('receiptFooter', coalesce(p ->> 'receiptFooter', '')); end if;
  if p ? 'vatRegistered' then v := v || jsonb_build_object('vatRegistered', coalesce((p ->> 'vatRegistered')::boolean, false)); end if;
  if p ? 'tin' then v := v || jsonb_build_object('tin', coalesce(p ->> 'tin', '')); end if;
  if p ? 'countsNeedOtherApprover' then
    v := v || jsonb_build_object('countsNeedOtherApprover', (p ->> 'countsNeedOtherApprover')::boolean);
  end if;
  update shops set settings = settings || v where id = m.shop_id;
  perform _touch(m.shop_id, 'shop');
end;
$$;
