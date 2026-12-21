-- Missing workflow: partial returns and refunds.
--
-- Before, the only way to undo a sale was to void all of it. Now an owner or manager can take back
-- some or all of a sale's items:
-- * Each line may be returned up to the quantity sold, less what was already returned.
-- * The refund is the lines' share of what the customer paid (a sale discount is shared out in
--   proportion), in USD, paid back by a method in its own currency at today's rate, or taken off
--   the customer's account when the sale was to a customer.
-- * Stock comes back at the cost the sale recorded (a 'return' movement) and is blended into the
--   average cost like goods received.
-- * A cash refund leaves the drawer (a 'refund' cash movement on the caller's shift).
-- * The P&L shows returns as less revenue and less cost of goods, on the day of the return.

alter table stock_movements drop constraint stock_movements_type_check;
alter table stock_movements add constraint stock_movements_type_check
  check (type in ('opening', 'sale', 'receipt', 'adjustment', 'count', 'void', 'return', 'supplier_return'));
alter table cash_movements drop constraint cash_movements_kind_check;
alter table cash_movements add constraint cash_movements_kind_check
  check (kind in ('sale', 'change', 'void', 'debt_payment', 'expense', 'supplier_payment', 'float', 'drop', 'petty_cash', 'over_short', 'refund'));
alter table customer_ledger drop constraint customer_ledger_kind_check;
alter table customer_ledger add constraint customer_ledger_kind_check check (kind in ('opening', 'sale', 'payment', 'return'));

create table sale_returns (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  sale_id uuid not null references sales (id),
  at timestamptz not null default now(),
  reason text not null,
  refund_method text not null,           -- a payment method's name, or 'Customer account'
  refund_currency currency_t not null,
  refund_minor bigint not null,          -- as paid back, in refund_currency
  refund_usd_minor bigint not null,      -- USD taken off revenue
  rate numeric(12, 4) not null,
  cost_minor numeric(14, 4) not null,    -- cost of the goods that came back, taken off cost of goods
  shift_id uuid references shifts (id),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);
create index sale_returns_sale on sale_returns (sale_id);

create table sale_return_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  return_id uuid not null references sale_returns (id) on delete cascade,
  sale_item_id uuid not null references sale_items (id),
  product_id uuid not null references products (id),
  qty int not null check (qty > 0),
  unit_cost_minor numeric(14, 4) not null,
  value_minor bigint not null,           -- this line's share of the refund, USD
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

alter table sale_returns enable row level security;
alter table sale_return_lines enable row level security;
grant select on sale_returns, sale_return_lines to authenticated;
create policy managers on sale_returns for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on sale_return_lines for select to authenticated using (shop_id = my_shop_id() and is_manager());

-- p: { sale_id, lines: [{line, qty}], reason, refund_method_id (null = customer account) }
create function return_sale(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  s sales;
  pm payment_methods;
  v_to_account boolean := nullif(p ->> 'refund_method_id', '') is null;
  v_subtotal bigint;
  v_value bigint := 0;
  v_cost numeric := 0;
  v_rate numeric := _current_rate(m.shop_id);
  v_currency currency_t := 'USD';
  v_refund bigint;
  v_shift uuid;
  v_number text;
  v_id uuid;
  v_line_value bigint;
  v_old int;
  r record;
  item sale_items;
  prod products;
begin
  select * into s from sales where id = (p ->> 'sale_id')::uuid and shop_id = m.shop_id for update;
  if not found or s.status <> 'completed' then raise exception 'Sale not found'; end if;
  if length(trim(coalesce(p ->> 'reason', ''))) < 3 then raise exception 'Give a reason for the return'; end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]')) = 0 then raise exception 'Choose what is coming back'; end if;
  if v_to_account then
    if s.customer_id is null then raise exception 'Choose how the money is paid back'; end if;
  else
    select * into pm from payment_methods where id = (p ->> 'refund_method_id')::uuid and shop_id = m.shop_id and active and kind <> 'credit';
    if not found then raise exception 'Choose how the money is paid back'; end if;
    v_currency := coalesce(pm.currency, 'USD');
  end if;

  select sum(qty * unit_price_minor) into v_subtotal from sale_items where sale_id = s.id;
  v_number := _next_number(m.shop_id, 'return', 'RT');
  select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id order by opened_at desc limit 1;
  insert into sale_returns (shop_id, number, sale_id, reason, refund_method, refund_currency, refund_minor, refund_usd_minor, rate, cost_minor, shift_id)
  values (m.shop_id, v_number, s.id, trim(p ->> 'reason'), case when v_to_account then 'Customer account' else pm.name end, v_currency, 0, 0, v_rate, 0, v_shift)
  returning id into v_id;

  for r in select (e ->> 'line')::int as line, (e ->> 'qty')::int as qty from jsonb_array_elements(p -> 'lines') e loop
    if coalesce(r.qty, 0) <= 0 then continue; end if;
    select * into item from sale_items where sale_id = s.id and line = r.line;
    if not found then raise exception 'That item is not on this sale'; end if;
    if r.qty > item.qty - coalesce((select sum(qty) from sale_return_lines where sale_item_id = item.id), 0) then
      raise exception 'Only % of % can still be returned', item.qty - coalesce((select sum(qty) from sale_return_lines where sale_item_id = item.id), 0), item.name;
    end if;
    -- The line's share of what was paid: its price, less its share of the sale's discount.
    v_line_value := round(r.qty * item.unit_price_minor * s.total_minor::numeric / greatest(v_subtotal, 1));
    v_value := v_value + v_line_value;
    v_cost := v_cost + r.qty * item.unit_cost_minor;
    insert into sale_return_lines (shop_id, return_id, sale_item_id, product_id, qty, unit_cost_minor, value_minor)
    values (m.shop_id, v_id, item.id, item.product_id, r.qty, item.unit_cost_minor, v_line_value);

    select * into prod from products where id = item.product_id for update;
    v_old := greatest(0, prod.stock);
    update products set
      avg_cost_minor = round(case when v_old + r.qty > 0 then (v_old * prod.avg_cost_minor + r.qty * item.unit_cost_minor) / (v_old + r.qty) else item.unit_cost_minor end, 2),
      stock = stock + r.qty
     where id = prod.id;
    insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
    values (m.shop_id, prod.id, 'return', r.qty, item.unit_cost_minor, v_number);
  end loop;
  if v_value = 0 then raise exception 'Choose what is coming back'; end if;

  v_refund := _convert(v_value, 'USD', v_currency, v_rate);
  update sale_returns set refund_minor = v_refund, refund_usd_minor = v_value, cost_minor = v_cost where id = v_id;

  if v_to_account then
    update customers set balance_minor = balance_minor - v_value where id = s.customer_id;
    insert into customer_ledger (shop_id, customer_id, kind, ref, amount_minor)
    values (m.shop_id, s.customer_id, 'return', v_number || ' · ' || s.number, -v_value);
  elsif pm.kind = 'cash' then
    insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, v_shift, v_currency, -v_refund, 'refund', v_number);
  end if;
  perform _touch(m.shop_id, 'sales', 'products', 'stock', 'customers', 'cash');
  return v_id;
end;
$$;

grant execute on function return_sale(jsonb) to authenticated;

create trigger audit_return after insert on sale_returns
  for each row execute function _audit('sale.return');
