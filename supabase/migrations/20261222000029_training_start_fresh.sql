-- Round 2, Phase 6.1: Training mode and "Start fresh".
--
-- Training mode is a shop setting (settings.trainingMode). While it is on, every screen shows a
-- training banner and receipts say "TRAINING – not a receipt", so staff can practise on the real
-- product list. "Start fresh" (owner only, confirmed by typing the shop code) then removes every
-- sale, shift, payment, stock movement, purchase, expense and count, sets stock and balances to
-- zero, restarts the receipt numbers and turns training off. Products, prices, costs, customers,
-- suppliers, staff, settings, rates and the subscription stay. The audit log keeps its history
-- and records the start-fresh itself.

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
  update shops set settings = settings || v where id = m.shop_id;
  perform _touch(m.shop_id, 'shop');
end;
$$;

create function start_fresh(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner');
  shop shops;
  counts jsonb;
begin
  select * into shop from shops where id = m.shop_id;
  if lower(trim(coalesce(p_code, ''))) <> lower(shop.code) then
    raise exception 'Type the shop code (%) to confirm', shop.code using hint = 'code_mismatch';
  end if;

  select jsonb_build_object(
    'sales', (select count(*) from sales where shop_id = shop.id),
    'shifts', (select count(*) from shifts where shop_id = shop.id),
    'expenses', (select count(*) from expenses where shop_id = shop.id),
    'deliveries', (select count(*) from goods_received where shop_id = shop.id)
  ) into counts;

  delete from sale_return_lines where shop_id = shop.id;
  delete from sale_returns where shop_id = shop.id;
  delete from sale_payments where shop_id = shop.id;
  delete from sale_items where shop_id = shop.id;
  delete from sales where shop_id = shop.id;
  delete from supplier_return_lines where shop_id = shop.id;
  delete from supplier_returns where shop_id = shop.id;
  delete from supplier_ledger where shop_id = shop.id;
  delete from goods_received_lines where shop_id = shop.id;
  delete from goods_received where shop_id = shop.id;
  delete from customer_ledger where shop_id = shop.id;
  delete from cash_movements where shop_id = shop.id;
  delete from shifts where shop_id = shop.id;
  delete from adjustments where shop_id = shop.id;
  delete from cost_corrections where shop_id = shop.id;
  delete from stock_movements where shop_id = shop.id;
  delete from stock_take_lines where shop_id = shop.id;
  delete from stock_takes where shop_id = shop.id;
  delete from expenses where shop_id = shop.id;
  delete from held_carts where shop_id = shop.id;
  delete from notifications where shop_id = shop.id and kind <> 'subscription';
  update counters set value = 0 where shop_id = shop.id;
  update products set stock = 0 where shop_id = shop.id and stock <> 0;
  update customers set balance_minor = 0, last_payment_at = null where shop_id = shop.id;
  update suppliers set balance_minor = 0 where shop_id = shop.id;
  update shops set settings = settings || '{"trainingMode": false}' where id = shop.id;

  insert into audit_log (shop_id, user_id, action, entity, entity_id, before, after)
  values (shop.id, auth.uid(), 'shop.start_fresh', 'shop', shop.id, counts, jsonb_build_object('trainingMode', false));

  perform _touch(shop.id, 'shop', 'products', 'sales', 'customers', 'notifications', 'stock', 'buying', 'expenses', 'shifts', 'held', 'cash', 'audit');
  return counts;
end;
$$;

revoke execute on function start_fresh(text) from public, anon;
grant execute on function start_fresh(text) to authenticated;
