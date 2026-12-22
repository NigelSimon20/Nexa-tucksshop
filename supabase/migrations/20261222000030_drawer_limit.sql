-- Round 2, Phase 6.2: cash drawer protection.
--
-- settings.drawerLimitUsd / drawerLimitZwg (minor units; 0 = off): when a drawer holds more, the
-- owner gets one "Drawer over limit" notification, and the till asks for a cash drop. The check runs
-- at commit, so a sale's cash in and change out are seen together. The notification is resolved
-- when the drawer is back at or under the limit; going over again later tells the owner again.
-- settings.ownerWhatsApp and shiftDifferenceWhatsApp: after a shift closes with a difference the
-- cashier is offered a WhatsApp message to the owner (a wa.me link; nothing is sent by the server).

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
  if p ? 'trainingMode' then v := v || jsonb_build_object('trainingMode', coalesce((p ->> 'trainingMode')::boolean, false)); end if;
  if p ? 'drawerLimitUsd' then v := v || jsonb_build_object('drawerLimitUsd', greatest(0, coalesce((p ->> 'drawerLimitUsd')::bigint, 0))); end if;
  if p ? 'drawerLimitZwg' then v := v || jsonb_build_object('drawerLimitZwg', greatest(0, coalesce((p ->> 'drawerLimitZwg')::bigint, 0))); end if;
  if p ? 'ownerWhatsApp' then
    if coalesce(p ->> 'ownerWhatsApp', '') !~ '^[0-9+ ()-]{0,20}$' then
      raise exception 'Enter the WhatsApp number like 0772 123 456';
    end if;
    v := v || jsonb_build_object('ownerWhatsApp', trim(coalesce(p ->> 'ownerWhatsApp', '')));
  end if;
  if p ? 'shiftDifferenceWhatsApp' then v := v || jsonb_build_object('shiftDifferenceWhatsApp', coalesce((p ->> 'shiftDifferenceWhatsApp')::boolean, false)); end if;
  update shops set settings = settings || v where id = m.shop_id;
  perform _touch(m.shop_id, 'shop');
end;
$$;

create function _drawer_limit_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_limit bigint;
  v_have bigint;
  v_label text;
begin
  select coalesce((settings ->> case when new.currency = 'USD' then 'drawerLimitUsd' else 'drawerLimitZwg' end)::bigint, 0)
    into v_limit from shops where id = new.shop_id;
  if coalesce(v_limit, 0) <= 0 then return null; end if;

  if new.shift_id is not null then
    select case when new.currency = 'USD' then usd else zwg end into v_have from _expected_drawer(new.shift_id);
    select 'Shift ' || number into v_label from shifts where id = new.shift_id;
  else
    select case when new.currency = 'USD' then usd else zwg end into v_have from _cash_on_hand(new.shop_id);
    v_label := 'The till';
  end if;
  v_have := coalesce(v_have, 0);

  if v_have > v_limit then
    if not exists (select 1 from notifications where shop_id = new.shop_id and title = 'Drawer over limit' and resolved_at is null
                    and body like v_label || ' (' || new.currency || '):%') then
      insert into notifications (shop_id, kind, title, body, href, created_by)
      values (new.shop_id, 'shift', 'Drawer over limit',
              v_label || ' (' || new.currency || '): ' || _money_text(new.currency, v_have) || ' in the drawer (limit '
                || _money_text(new.currency, v_limit) || '). Make a cash drop.', '/cash', new.created_by);
      perform _touch(new.shop_id, 'notifications');
    end if;
  else
    update notifications set read = true, resolved_at = now()
     where shop_id = new.shop_id and title = 'Drawer over limit' and resolved_at is null and body like v_label || ' (' || new.currency || '):%';
    if found then perform _touch(new.shop_id, 'notifications'); end if;
  end if;
  return null;
end;
$$;

create constraint trigger cash_drawer_limit after insert on cash_movements
  deferrable initially deferred for each row execute function _drawer_limit_check();
