-- BUG-26: a void showed no "who" or "when", and only the role decided who could void.
--
-- voided_by and voided_at were stored since Phase 1; the app now shows them on the sale and the
-- receipt. Who may void:
-- * an owner or manager, any sale;
-- * the cashier who made the sale, within 5 minutes of making it (to fix a mistake at the till).
-- A reason of at least 3 characters is required.

create or replace function void_sale(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  s sales;
  r record;
begin
  select * into s from sales where id = p_id and shop_id = m.shop_id for update;
  if not found or s.status = 'voided' then raise exception 'Sale not found'; end if;
  if m.role = 'cashier' and (s.cashier_id <> m.user_id or now() - s.at > interval '5 minutes') then
    raise exception 'Ask a manager to void this sale. Cashiers can void their own sale within 5 minutes.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason'; end if;
  update sales set status = 'voided', void_reason = trim(p_reason), voided_by = m.user_id, voided_at = now() where id = s.id;
  for r in select * from sale_items where sale_id = s.id order by line loop
    update products set stock = stock + r.qty where id = r.product_id;
    insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
    values (m.shop_id, r.product_id, 'void', r.qty, r.unit_cost_minor, s.number);
  end loop;
  if s.credit_minor > 0 and s.customer_id is not null then
    update customers set balance_minor = balance_minor - s.credit_minor where id = s.customer_id;
    insert into customer_ledger (shop_id, customer_id, kind, ref, amount_minor)
    values (m.shop_id, s.customer_id, 'payment', 'Void ' || s.number, -s.credit_minor);
  end if;
  insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
  select m.shop_id, s.shift_id, currency, -amount_minor, 'void', s.number from sale_payments where sale_id = s.id and kind = 'cash';
  if s.change_minor > 0 then
    insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, s.shift_id, s.change_currency, s.change_minor, 'void', s.number);
  end if;
  perform _touch(m.shop_id, 'sales', 'products', 'customers', 'cash');
end;
$$;
