-- SEC-8: an audit trail. audit_log existed but nothing wrote to it.
--
-- Triggers now record, with the row before and after, who did it and when:
--   sale.void, expense.void, product.create, product.price, product.cost_correction, stock.adjust,
--   stock_take.approve / stock_take.reject, shift.approve, rate.set, staff.add / staff.update /
--   staff.remove, customer.payment, supplier.payment, shop.settings
-- (subscription decisions are written by their functions, see the BUG-29/30 migration).
--
-- Who: the signed-in user (auth.uid()). Staff changes are made by a server route with the service
-- role, where auth.uid() is empty; that route sets memberships.updated_by, which the trigger uses.
-- Rows are never changed: updates to audit_log are refused, even for the service role.

alter table memberships add column updated_by uuid references auth.users (id);

create function _audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_after jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_after, v_before);
  v_action text := tg_argv[0];
begin
  if v_action = 'stock_take.decide' then v_action := 'stock_take.' || case when new.status = 'approved' then 'approve' else 'reject' end; end if;
  if v_action = 'staff' then v_action := 'staff.' || case tg_op when 'INSERT' then 'add' when 'DELETE' then 'remove' else 'update' end; end if;
  insert into audit_log (shop_id, user_id, action, entity, entity_id, before, after)
  values (
    (v_row ->> case when tg_table_name = 'shops' then 'id' else 'shop_id' end)::uuid,
    coalesce(auth.uid(),
             case when tg_op = 'UPDATE' then (v_after ->> 'updated_by')::uuid end,
             case when tg_op = 'INSERT' then (v_after ->> 'created_by')::uuid end),
    v_action, tg_table_name, (v_row ->> 'id')::uuid, v_before, v_after);
  perform _touch((v_row ->> case when tg_table_name = 'shops' then 'id' else 'shop_id' end)::uuid, 'audit');
  return null;
end;
$$;

create trigger audit_sale_void after update of status on sales
  for each row when (old.status = 'completed' and new.status = 'voided') execute function _audit('sale.void');
create trigger audit_expense_void after update of status on expenses
  for each row when (old.status = 'recorded' and new.status = 'voided') execute function _audit('expense.void');
create trigger audit_product_create after insert on products
  for each row execute function _audit('product.create');
create trigger audit_product_price after update of price_minor on products
  for each row when (old.price_minor is distinct from new.price_minor) execute function _audit('product.price');
create trigger audit_cost_correction after insert on cost_corrections
  for each row execute function _audit('product.cost_correction');
create trigger audit_adjustment after insert on adjustments
  for each row execute function _audit('stock.adjust');
create trigger audit_stock_take after update of status on stock_takes
  for each row when (old.status = 'submitted' and new.status <> 'submitted') execute function _audit('stock_take.decide');
create trigger audit_shift_approve after update of status on shifts
  for each row when (old.status = 'counted' and new.status = 'closed') execute function _audit('shift.approve');
create trigger audit_rate after insert on rates
  for each row execute function _audit('rate.set');
create trigger audit_staff after insert or delete or update of role, status, full_name, must_change_password on memberships
  for each row execute function _audit('staff');
create trigger audit_customer_payment after insert on customer_ledger
  for each row when (new.kind = 'payment') execute function _audit('customer.payment');
create trigger audit_supplier_payment after insert on supplier_ledger
  for each row when (new.kind = 'payment') execute function _audit('supplier.payment');
create trigger audit_shop_settings after update of name, phone, address, settings, expense_categories on shops
  for each row when (old.name is distinct from new.name or old.phone is distinct from new.phone or old.address is distinct from new.address
                     or old.settings is distinct from new.settings or old.expense_categories is distinct from new.expense_categories)
  execute function _audit('shop.settings');

create function _audit_log_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'The audit log cannot be changed' using errcode = '42501';
end;
$$;
create trigger audit_log_append_only before update on audit_log
  for each row execute function _audit_log_append_only();

create index audit_log_shop_at on audit_log (shop_id, at desc);
