-- Round 2, Phase 6.8: the owner away from the shop.
--
-- settings.alertOnVoid: when anyone but the owner voids a sale, the shop gets a "Sale voided"
-- notification. settings.alertOnBigDiscount: when anyone but the owner gives a discount above the
-- cashier limit (settings.maxDiscountPct; cashiers can't, so in practice a manager), a "Big
-- discount" notification. The app also offers a ready-written WhatsApp message to the owner.

alter table notifications drop constraint notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('low_stock', 'out_of_stock', 'credit', 'subscription', 'shift', 'approval', 'void', 'discount'));

create function _alert_void() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_who memberships;
begin
  if not coalesce((select (settings ->> 'alertOnVoid')::boolean from shops where id = new.shop_id), false) then return null; end if;
  select * into v_who from memberships where shop_id = new.shop_id and user_id = new.voided_by;
  if v_who.role = 'owner' then return null; end if;
  insert into notifications (shop_id, kind, title, body, href, created_by)
  values (new.shop_id, 'void', 'Sale voided',
          new.number || ' (' || _money_text('USD', new.total_minor) || ') voided by ' || coalesce(v_who.full_name, 'someone') || ': ' || coalesce(new.void_reason, ''),
          '/sales/' || new.id, new.voided_by);
  perform _touch(new.shop_id, 'notifications');
  return null;
end;
$$;
create trigger sale_void_alert after update of status on sales
  for each row when (new.status = 'voided' and old.status is distinct from 'voided') execute function _alert_void();

create function _alert_discount() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_settings jsonb;
  v_limit numeric;
  v_who memberships;
  v_subtotal bigint := new.total_minor + new.discount_minor;
begin
  select settings into v_settings from shops where id = new.shop_id;
  if not coalesce((v_settings ->> 'alertOnBigDiscount')::boolean, false) then return null; end if;
  v_limit := coalesce((v_settings ->> 'maxDiscountPct')::numeric, 0);
  if new.discount_minor * 100 <= v_subtotal * v_limit then return null; end if;
  select * into v_who from memberships where shop_id = new.shop_id and user_id = new.cashier_id;
  if v_who.role = 'owner' then return null; end if;
  insert into notifications (shop_id, kind, title, body, href, created_by)
  values (new.shop_id, 'discount', 'Big discount',
          new.number || ': ' || _money_text('USD', new.discount_minor) || ' off ' || _money_text('USD', v_subtotal) || ' ('
            || round(new.discount_minor * 100.0 / greatest(v_subtotal, 1)) || '%) by ' || coalesce(v_who.full_name, 'someone')
            || '. The cashier limit is ' || trim_scale(v_limit) || '%.',
          '/sales/' || new.id, new.cashier_id);
  perform _touch(new.shop_id, 'notifications');
  return null;
end;
$$;
create trigger sale_discount_alert after insert on sales
  for each row when (new.discount_minor > 0) execute function _alert_discount();

revoke execute on function _alert_void(), _alert_discount() from public, anon, authenticated;
