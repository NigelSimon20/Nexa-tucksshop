-- Round 2, Phase 6.3: units and packs.
--
-- Decimal quantities: a product marked "sold by weight or length" (decimal_qty) can be sold,
-- received, counted and adjusted in thousandths (e.g. 0.75 kg). Every other product stays in
-- whole units; one check on the stock ledger refuses a fraction of a whole-unit product.
-- Quantity columns become numeric(12,3). Each sale line is rounded to whole cents, so money
-- stays in integer minor units.
--
-- Packs and bulk price: pack_size (e.g. 24 in a case) and bulk_price_minor, the price of one
-- unit when at least pack_size are bought ("24 or more: US$0.45 each"). The database prices
-- every line itself; the till shows the same rule.

drop view products_v;
drop view sale_items_v;
drop trigger products_stock_alert on products;

alter table products
  alter column stock type numeric(12,3),
  alter column reorder_at type numeric(12,3),
  add column decimal_qty boolean not null default false,
  add column pack_size integer check (pack_size is null or pack_size >= 2),
  add column bulk_price_minor bigint check (bulk_price_minor is null or bulk_price_minor >= 0);
alter table sale_items alter column qty type numeric(12,3);
alter table sale_return_lines alter column qty type numeric(12,3);
alter table stock_movements alter column qty type numeric(12,3);
alter table goods_received_lines alter column qty type numeric(12,3);
alter table adjustments alter column qty type numeric(12,3);
alter table cost_corrections alter column qty type numeric(12,3);
alter table supplier_return_lines alter column qty type numeric(12,3);
alter table stock_take_lines alter column counted type numeric(12,3), alter column expected type numeric(12,3);
create trigger products_stock_alert after insert or update of stock, reorder_at, active, name on products
  for each row execute function _products_stock_alert();

create view products_v with (security_barrier = true) as
  select id, shop_id, sku, barcode, name, category, price_minor,
         case when is_manager() then avg_cost_minor else null::numeric end as avg_cost_minor,
         stock, reorder_at, unit, favourite, active, created_at, decimal_qty, pack_size, bulk_price_minor
    from products
   where shop_id = my_shop_id();

create view sale_items_v with (security_barrier = true) as
  select id, shop_id, sale_id, line, product_id, name, qty, unit_price_minor,
         case when is_manager() then unit_cost_minor else null::numeric end as unit_cost_minor
    from sale_items i
   where shop_id = my_shop_id()
     and (is_manager() or exists (select 1 from sales s where s.id = i.sale_id and s.cashier_id = auth.uid()));

-- The price of one unit for a line of this many.
create function _unit_price(prod products, p_qty numeric) returns bigint
language sql immutable as $$
  select case when prod.pack_size is not null and prod.bulk_price_minor is not null and p_qty >= prod.pack_size
              then prod.bulk_price_minor else prod.price_minor end
$$;

create function _check_qty(prod products, p_qty numeric) returns void
language plpgsql immutable as $$
begin
  if p_qty is not null and not prod.decimal_qty and p_qty <> trunc(p_qty) then
    raise exception '% is sold in whole units, not %', prod.name, p_qty using hint = 'whole_units';
  end if;
end;
$$;

-- Every stock change goes through the ledger: one place to refuse a fraction of a whole-unit product.
create function _stock_movement_qty_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  prod products;
begin
  select * into prod from products where id = new.product_id;
  perform _check_qty(prod, new.qty);
  return new;
end;
$$;
create trigger stock_movement_qty_check before insert on stock_movements
  for each row execute function _stock_movement_qty_check();

CREATE OR REPLACE FUNCTION public.complete_sale(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  v_tx uuid := (p ->> 'client_tx_id')::uuid;
  v_existing uuid;
  v_settings jsonb;
  v_shift uuid;
  v_rate numeric;
  v_discount bigint := coalesce((p ->> 'discount_minor')::bigint, 0);
  v_change_cur currency_t := coalesce((p ->> 'change_currency')::currency_t, 'USD');
  v_customer_id uuid := nullif(p ->> 'customer_id', '')::uuid;
  v_allow_credit boolean := coalesce((p ->> 'allow_credit')::boolean, false);
  v_subtotal bigint := 0;
  v_total bigint;
  v_remaining bigint;
  v_cash_value bigint := 0;
  v_credit bigint := 0;
  v_change_usd bigint;
  v_change bigint := 0;
  v_tendered bigint;
  v_v bigint;
  v_sale_id uuid;
  v_number text;
  v_at timestamptz := now();
  r record;
  prod products;
  cust customers;
begin
  if v_tx is null then raise exception 'Missing client_tx_id'; end if;

  -- The same outbox item sent twice returns the first sale. The lock makes a second copy arriving at
  -- the same moment wait for the first to commit, then find it.
  perform pg_advisory_xact_lock(hashtextextended(v_tx::text, 0));
  select id into v_existing from sales where shop_id = m.shop_id and client_tx_id = v_tx;
  if found then return _sale_json(v_existing); end if;

  if jsonb_array_length(coalesce(p -> 'lines', '[]')) = 0 then raise exception 'The sale is empty'; end if;
  if v_discount < 0 then raise exception 'Discount cannot be negative'; end if;

  select settings into v_settings from shops where id = m.shop_id;
  select id into v_shift from shifts
   where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id
   order by opened_at desc limit 1;
  if coalesce((v_settings ->> 'requireShift')::boolean, false) and v_shift is null then
    raise exception 'Open a shift before taking cash.';
  end if;
  v_rate := _current_rate(m.shop_id);

  -- Lines, priced from the database (never from the client)
  create temp table if not exists _lines (line int, product_id uuid, name text, qty numeric, price bigint, cost numeric) on commit drop;
  truncate _lines;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::numeric as qty, ord
             from jsonb_array_elements(p -> 'lines') with ordinality as a(e, ord) loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'A product in the cart no longer exists'; end if;
    perform _check_qty(prod, r.qty);
    insert into _lines values (r.ord, prod.id, prod.name, r.qty, _unit_price(prod, r.qty), prod.avg_cost_minor);
    v_subtotal := v_subtotal + round(r.qty * _unit_price(prod, r.qty));
  end loop;

  v_total := v_subtotal - v_discount;
  if v_total < 0 then raise exception 'Discount is larger than the sale'; end if;
  if m.role = 'cashier' and v_discount > 0
     and v_discount * 100 > v_subtotal * coalesce((v_settings ->> 'maxDiscountPct')::numeric, 0) then
    raise exception 'Discount is above the most a cashier may give';
  end if;

  -- Payments, with each method's kind, currency and reference rule taken from the database
  create temp table if not exists _pays (line int, method_id uuid, method_name text, kind payment_kind_t, currency currency_t,
    requires_reference boolean, amount bigint, reference text) on commit drop;
  truncate _pays;
  for r in select (e ->> 'method_id')::uuid as method_id, (e ->> 'amount_minor')::bigint as amount,
                  nullif(_norm_ref(e ->> 'reference'), '') as reference, ord
             from jsonb_array_elements(coalesce(p -> 'payments', '[]')) with ordinality as a(e, ord) loop
    if r.amount is null or r.amount <= 0 then raise exception 'Payment amounts must be more than zero'; end if;
    insert into _pays
    select r.ord, pm.id, pm.name, pm.kind, coalesce(pm.currency, 'USD'), pm.requires_reference, r.amount, r.reference
      from payment_methods pm where pm.id = r.method_id and pm.shop_id = m.shop_id and pm.active;
    if not found then raise exception 'Unknown payment method'; end if;
  end loop;

  -- Electronic payments first: they may not exceed what is still due (change only comes from cash)
  v_remaining := v_total;
  for r in select * from _pays where kind <> 'cash' order by line loop
    if r.requires_reference and coalesce(trim(r.reference), '') = '' then
      raise exception 'Enter the % reference', r.method_name;
    end if;
    v_v := case when r.currency = 'USD' then r.amount else round(r.amount / v_rate)::bigint end;
    if v_v > v_remaining + 1 then
      raise exception '% is more than the amount still due. Change can only come from cash.', r.method_name;
    end if;
    v_remaining := v_remaining - least(v_v, v_remaining);
    -- BUG-14: the same reference may not be used twice with the same method, however it is typed,
    -- unless the earlier sale was voided. The unique index below backs this up.
    if r.reference is not null and exists (
         select 1 from sale_payments sp
          where sp.shop_id = m.shop_id and sp.method_id = r.method_id and sp.normalised_ref = r.reference and not sp.voided) then
      raise exception '% reference % has already been used for another sale', r.method_name, r.reference;
    end if;
    if r.reference is not null and exists (select 1 from _pays x where x.method_id = r.method_id and x.reference = r.reference and x.line < r.line) then
      raise exception '% reference % is entered twice', r.method_name, r.reference;
    end if;
  end loop;
  for r in select * from _pays where kind = 'cash' order by line loop
    v_v := case when r.currency = 'USD' then r.amount else round(r.amount / v_rate)::bigint end;
    v_cash_value := v_cash_value + v_v;
    v_remaining := v_remaining - v_v;
  end loop;

  if v_remaining > 1 then
    if not v_allow_credit or v_customer_id is null then
      raise exception 'Payment is short. Add a payment or choose a customer to put the balance on credit.';
    end if;
    select * into cust from customers where id = v_customer_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Customer not found'; end if;
    if cust.balance_minor + v_remaining > cust.credit_limit_minor then
      raise exception '%''s credit limit would be exceeded', cust.name;
    end if;
    v_credit := v_remaining;
  end if;

  v_change_usd := greatest(0, -v_remaining);
  if v_change_usd > v_cash_value then raise exception 'Change exceeds the cash received'; end if;
  -- Change is worked out in the change currency itself
  if v_change_usd > 0 then
    select coalesce(sum(_convert(amount, currency, v_change_cur, v_rate)), 0) into v_tendered from _pays;
    v_change := greatest(0, v_tendered - _convert(v_total, 'USD', v_change_cur, v_rate));
  end if;

  v_number := _next_number(m.shop_id, 'sale', 'S');
  insert into sales (shop_id, number, client_tx_id, at, cashier_id, customer_id, shift_id, discount_minor, total_minor,
                     change_minor, change_currency, credit_minor, rate)
  values (m.shop_id, v_number, v_tx, v_at, m.user_id, v_customer_id, v_shift, v_discount, v_total,
          v_change, v_change_cur, v_credit, v_rate)
  returning id into v_sale_id;

  insert into sale_items (shop_id, sale_id, line, product_id, name, qty, unit_price_minor, unit_cost_minor)
  select m.shop_id, v_sale_id, line, product_id, name, qty, price, cost from _lines;

  insert into sale_payments (shop_id, sale_id, line, method_id, method_name, kind, currency, amount_minor, reference)
  select m.shop_id, v_sale_id, line, method_id, method_name, kind, currency, amount, reference from _pays;

  for r in select * from _lines order by line loop
    update products set stock = stock - r.qty where id = r.product_id returning * into prod;
    insert into stock_movements (shop_id, product_id, at, type, qty, unit_cost_minor, ref)
    values (m.shop_id, r.product_id, v_at, 'sale', -r.qty, r.cost, v_number);
    perform _stock_alert(m.shop_id, prod, v_at);
  end loop;

  if v_credit > 0 then
    update customers set balance_minor = balance_minor + v_credit where id = v_customer_id;
    insert into customer_ledger (shop_id, customer_id, at, kind, ref, amount_minor)
    values (m.shop_id, v_customer_id, v_at, 'sale', v_number, v_credit);
  end if;

  insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref)
  select m.shop_id, v_at, v_shift, currency, amount, 'sale', v_number from _pays where kind = 'cash';
  if v_change > 0 then
    insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, v_at, v_shift, v_change_cur, -v_change, 'change', v_number);
  end if;

  perform _touch(m.shop_id, 'sales', 'products', 'customers', 'notifications', 'cash');
  return _sale_json(v_sale_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_stock(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager');
  v_qty numeric := (p ->> 'qty')::numeric;
  prod products;
  v_number text;
begin
  select * into prod from products where id = (p ->> 'product_id')::uuid and shop_id = m.shop_id for update;
  if not found then raise exception 'Choose a product'; end if;
  if coalesce(v_qty, 0) = 0 then raise exception 'Quantity cannot be zero'; end if;
  if prod.stock + v_qty < 0 then raise exception 'Only % in stock', prod.stock; end if;
  v_number := _next_number(m.shop_id, 'adjustment', 'ADJ');
  update products set stock = stock + v_qty where id = prod.id;
  insert into adjustments (shop_id, number, product_id, qty, reason, note)
  values (m.shop_id, v_number, prod.id, v_qty, p ->> 'reason', coalesce(p ->> 'note', ''));
  insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
  values (m.shop_id, prod.id, 'adjustment', v_qty, prod.avg_cost_minor, v_number);
  perform _touch(m.shop_id, 'products', 'stock');
end;
$function$;

CREATE OR REPLACE FUNCTION public.receive_stock(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager');
  v_supplier uuid := (p ->> 'supplier_id')::uuid;
  v_paid boolean := coalesce((p ->> 'paid')::boolean, false);
  v_number text;
  v_grn uuid;
  v_total bigint := 0;
  v_old numeric;
  v_rate numeric;
  r record;
  prod products;
  pm payment_methods;
begin
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Add at least one item'; end if;
  if not exists (select 1 from suppliers where id = v_supplier and shop_id = m.shop_id) then raise exception 'Choose a supplier'; end if;
  if v_paid then
    select * into pm from payment_methods where id = (p -> 'payment' ->> 'method_id')::uuid and shop_id = m.shop_id and active;
    if not found then raise exception 'Choose how it was paid'; end if;
  end if;
  perform 1 from suppliers where id = v_supplier for update;
  v_number := _next_number(m.shop_id, 'grn', 'GRN');
  select coalesce(sum(round((e ->> 'qty')::numeric * (e ->> 'unit_cost_minor')::numeric)), 0)::bigint into v_total
    from jsonb_array_elements(p -> 'items') e;
  insert into goods_received (shop_id, number, supplier_id, invoice_ref, total_minor, paid)
  values (m.shop_id, v_number, v_supplier, coalesce(p ->> 'invoice_ref', ''), v_total, v_paid)
  returning id into v_grn;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::numeric as qty, (e ->> 'unit_cost_minor')::numeric as cost
             from jsonb_array_elements(p -> 'items') e loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
    -- Weighted-average cost: (old qty × old cost + new qty × new cost) / total qty, to hundredths of a cent
    v_old := greatest(0, prod.stock);
    update products set
      avg_cost_minor = round(case when v_old + r.qty > 0 then (v_old * prod.avg_cost_minor + r.qty * r.cost) / (v_old + r.qty) else r.cost end, 2),
      stock = stock + r.qty
    where id = prod.id;
    insert into goods_received_lines (shop_id, goods_received_id, product_id, qty, unit_cost_minor)
    values (m.shop_id, v_grn, prod.id, r.qty, r.cost);
    insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
    values (m.shop_id, prod.id, 'receipt', r.qty, r.cost, v_number);
  end loop;

  -- The purchase goes on the supplier's account; paying on delivery pays it straight off.
  update suppliers set balance_minor = balance_minor + v_total where id = v_supplier;
  insert into supplier_ledger (shop_id, supplier_id, kind, ref, amount_minor, goods_received_id)
  values (m.shop_id, v_supplier, 'purchase', v_number || coalesce(' · Inv ' || nullif(p ->> 'invoice_ref', ''), ''), v_total, v_grn);
  if v_paid and v_total > 0 then
    v_rate := _current_rate(m.shop_id);
    perform _supplier_payment(m, v_supplier, pm, _convert(v_total, 'USD', coalesce(pm.currency, 'USD'), v_rate), v_total, v_rate,
                              nullif(trim(coalesce(p -> 'payment' ->> 'reference', '')), ''), now(), v_grn);
  end if;
  perform _touch(m.shop_id, 'products', 'stock', 'buying', 'cash');
end;
$function$;

CREATE OR REPLACE FUNCTION public.correct_cost(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager');
  v_new numeric := (p ->> 'new_cost_minor')::numeric;
  v_note text := trim(coalesce(p ->> 'note', ''));
  v_qty numeric;
  prod products;
begin
  select * into prod from products where id = (p ->> 'product_id')::uuid and shop_id = m.shop_id for update;
  if not found then raise exception 'Product not found'; end if;
  if v_new is null or v_new < 0 then raise exception 'Enter the correct cost'; end if;
  if v_note = '' then raise exception 'Say why the cost is being corrected'; end if;
  if v_new = prod.avg_cost_minor then raise exception 'That is already the cost'; end if;
  v_qty := greatest(0, prod.stock);
  insert into cost_corrections (shop_id, number, product_id, qty, old_cost_minor, new_cost_minor, value_minor, note)
  values (m.shop_id, _next_number(m.shop_id, 'costCorrection', 'CC'), prod.id, v_qty, prod.avg_cost_minor, v_new,
          round(v_qty * (v_new - prod.avg_cost_minor))::bigint, v_note);
  update products set avg_cost_minor = v_new where id = prod.id;
  insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
  values (m.shop_id, prod.id, prod.price_minor, v_new);
  perform _touch(m.shop_id, 'products', 'stock');
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_stock_take(p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  v_take uuid;
  v_number text;
  r record;
  prod products;
begin
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Count at least one product'; end if;
  v_number := _next_number(m.shop_id, 'stockTake', 'ST');
  insert into stock_takes (shop_id, number) values (m.shop_id, v_number) returning id into v_take;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'counted')::numeric as counted from jsonb_array_elements(p_lines) e loop
    if r.counted is null or r.counted < 0 then raise exception 'Counts must be 0 or more'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id;
    if not found then raise exception 'Product not found'; end if;
    perform _check_qty(prod, r.counted);
    if exists (select 1 from stock_take_lines where stock_take_id = v_take and product_id = prod.id) then
      raise exception '% is counted twice', prod.name;
    end if;
    insert into stock_take_lines (shop_id, stock_take_id, product_id, expected, counted)
    values (m.shop_id, v_take, prod.id, prod.stock, r.counted);
  end loop;
  insert into notifications (shop_id, kind, title, body, href)
  values (m.shop_id, 'approval', 'Stock take ' || v_number || ' to approve', m.full_name || ' submitted a stock count.', '/stock');
  perform _touch(m.shop_id, 'stock', 'notifications');
  return v_take;
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_sale(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_old numeric;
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

  select sum(round(qty * unit_price_minor)) into v_subtotal from sale_items where sale_id = s.id;
  v_number := _next_number(m.shop_id, 'return', 'RT');
  select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id order by opened_at desc limit 1;
  insert into sale_returns (shop_id, number, sale_id, reason, refund_method, refund_currency, refund_minor, refund_usd_minor, rate, cost_minor, shift_id)
  values (m.shop_id, v_number, s.id, trim(p ->> 'reason'), case when v_to_account then 'Customer account' else pm.name end, v_currency, 0, 0, v_rate, 0, v_shift)
  returning id into v_id;

  for r in select (e ->> 'line')::int as line, (e ->> 'qty')::numeric as qty from jsonb_array_elements(p -> 'lines') e loop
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
$function$;

CREATE OR REPLACE FUNCTION public.return_to_supplier(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager');
  v_supplier uuid := (p ->> 'supplier_id')::uuid;
  v_id uuid;
  v_number text;
  v_total numeric := 0;
  r record;
  prod products;
begin
  if not exists (select 1 from suppliers where id = v_supplier and shop_id = m.shop_id) then raise exception 'Choose a supplier'; end if;
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Add at least one item'; end if;
  perform 1 from suppliers where id = v_supplier for update;
  v_number := _next_number(m.shop_id, 'supplierReturn', 'SR');
  insert into supplier_returns (shop_id, number, supplier_id, credit_note, note, total_minor)
  values (m.shop_id, v_number, v_supplier, coalesce(trim(p ->> 'credit_note'), ''), coalesce(trim(p ->> 'note'), ''), 0)
  returning id into v_id;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::numeric as qty from jsonb_array_elements(p -> 'items') e loop
    if coalesce(r.qty, 0) <= 0 then raise exception 'Quantity must be more than zero'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
    if prod.stock < r.qty then raise exception 'Only % % in stock', prod.stock, prod.name; end if;
    update products set stock = stock - r.qty where id = prod.id;
    insert into supplier_return_lines (shop_id, supplier_return_id, product_id, qty, unit_cost_minor)
    values (m.shop_id, v_id, prod.id, r.qty, prod.avg_cost_minor);
    insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
    values (m.shop_id, prod.id, 'supplier_return', -r.qty, prod.avg_cost_minor, v_number);
    v_total := v_total + r.qty * prod.avg_cost_minor;
  end loop;
  update supplier_returns set total_minor = round(v_total) where id = v_id;
  update suppliers set balance_minor = balance_minor - round(v_total)::bigint where id = v_supplier;
  insert into supplier_ledger (shop_id, supplier_id, kind, ref, amount_minor)
  values (m.shop_id, v_supplier, 'return', v_number || coalesce(' · Credit note ' || nullif(trim(p ->> 'credit_note'), ''), ''), -round(v_total)::bigint);
  perform _touch(m.shop_id, 'products', 'stock', 'buying');
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_product(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_barcode text := coalesce(trim(p ->> 'barcode'), '');
  v_stock numeric := coalesce((p ->> 'stock')::numeric, 0);
  v_cost numeric := coalesce((p ->> 'avg_cost_minor')::numeric, 0);
  v_price bigint := (p ->> 'price_minor')::bigint;
  v_sku text := nullif(trim(p ->> 'sku'), '');
  v_opening text := coalesce(nullif(trim(p ->> 'opening_ref'), ''), 'Opening stock');
  old products;
  v_n int;
  v_decimal boolean;
  v_pack int;
  v_bulk bigint;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter a name'; end if;
  if v_price is null or v_price < 0 then raise exception 'Enter the selling price'; end if;
  if v_barcode <> '' and exists (select 1 from products where shop_id = m.shop_id and barcode = v_barcode and id is distinct from v_id) then
    raise exception 'Another product already has this barcode';
  end if;
  if v_id is not null then
    select * into old from products where id = v_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
  end if;
  v_decimal := case when p ? 'decimal_qty' then coalesce((p ->> 'decimal_qty')::boolean, false) else coalesce(old.decimal_qty, false) end;
  v_pack := case when p ? 'pack_size' then nullif((p ->> 'pack_size')::int, 0) else old.pack_size end;
  v_bulk := case when p ? 'bulk_price_minor' then (p ->> 'bulk_price_minor')::bigint else old.bulk_price_minor end;
  if v_pack is not null and v_pack < 2 then raise exception 'A pack holds at least 2'; end if;
  if v_bulk is not null and v_pack is null then raise exception 'Enter the pack size the bulk price starts from'; end if;
  if v_bulk is not null and (v_bulk < 0 or v_bulk > v_price) then raise exception 'The bulk price must be between 0 and the single price'; end if;
  if not v_decimal and v_stock <> trunc(v_stock) then raise exception 'Stock must be a whole number unless the product is sold by weight or length'; end if;
  if v_id is not null then
    if not v_decimal and old.stock <> trunc(old.stock) then
      raise exception '% has % in stock: count it to a whole number before selling it in whole units', old.name, old.stock;
    end if;
    if p ? 'stock' and v_stock <> old.stock then
      raise exception 'Change stock with an adjustment or a stock take, so the stock ledger records why';
    end if;
    if p ? 'avg_cost_minor' and v_cost <> old.avg_cost_minor then
      raise exception 'Cost changes through goods received or a cost correction, not on the product';
    end if;
    update products set
      barcode = v_barcode, name = trim(p ->> 'name'), category = p ->> 'category', price_minor = v_price,
      reorder_at = (p ->> 'reorder_at')::numeric, unit = coalesce(p ->> 'unit', 'pcs'),
      favourite = coalesce((p ->> 'favourite')::boolean, false), active = coalesce((p ->> 'active')::boolean, true),
      decimal_qty = v_decimal, pack_size = v_pack, bulk_price_minor = v_bulk
    where id = v_id;
    if old.price_minor <> v_price then
      insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
      values (m.shop_id, v_id, v_price, old.avg_cost_minor);
    end if;
  else
    if v_stock < 0 then raise exception 'Opening stock cannot be negative'; end if;
    if v_cost < 0 then raise exception 'Cost cannot be negative'; end if;
    if v_sku is not null and exists (select 1 from products where shop_id = m.shop_id and lower(sku) = lower(v_sku)) then
      raise exception 'Another product already has SKU %', v_sku;
    end if;
    select count(*) + 1 into v_n from products where shop_id = m.shop_id;
    insert into products (shop_id, sku, barcode, name, category, price_minor, avg_cost_minor, stock, reorder_at, unit, favourite, active, decimal_qty, pack_size, bulk_price_minor)
    values (m.shop_id, coalesce(v_sku, 'P-' || lpad(v_n::text, 5, '0')), v_barcode, trim(p ->> 'name'), p ->> 'category',
            v_price, v_cost, v_stock,
            coalesce((p ->> 'reorder_at')::numeric, 0), coalesce(p ->> 'unit', 'pcs'),
            coalesce((p ->> 'favourite')::boolean, false), coalesce((p ->> 'active')::boolean, true), v_decimal, v_pack, v_bulk)
    returning id into v_id;
    insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
    values (m.shop_id, v_id, v_price, v_cost);
    if v_stock <> 0 then
      insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
      values (m.shop_id, v_id, 'opening', v_stock, v_cost, v_opening);
    end if;
  end if;
  perform _touch(m.shop_id, 'products', 'stock');
  return v_id;
end;
$function$;

drop function stock_ledger_mismatches(uuid);
CREATE OR REPLACE FUNCTION public.stock_ledger_mismatches(p_shop uuid DEFAULT NULL::uuid)
 RETURNS TABLE(shop_id uuid, product_id uuid, name text, stock numeric, ledger numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_shop uuid := p_shop;
begin
  if auth.role() <> 'service_role' then
    v_shop := (_member('owner', 'manager')).shop_id;   -- members check their own shop only
  end if;
  return query
  select p.shop_id, p.id, p.name, p.stock, coalesce(sum(sm.qty), 0)::numeric
    from products p
    left join stock_movements sm on sm.product_id = p.id
   where v_shop is null or p.shop_id = v_shop
   group by p.id
  having p.stock <> coalesce(sum(sm.qty), 0);
end;
$function$;

revoke all on products_v, sale_items_v from public, anon;
grant select on products_v, sale_items_v to authenticated;

revoke execute on function stock_ledger_mismatches(uuid) from public, anon;
grant execute on function stock_ledger_mismatches(uuid) to authenticated, service_role;
revoke execute on function _unit_price(products, numeric), _check_qty(products, numeric), _stock_movement_qty_check() from public, anon, authenticated;
