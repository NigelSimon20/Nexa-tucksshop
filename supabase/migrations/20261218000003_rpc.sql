-- Nexa Tuck Shop: every write the app makes.
--
-- Each function checks the caller's membership and role, then does all its work in one
-- transaction (a Postgres function call is atomic): a sale's rows, stock, credit and cash movements
-- are written together or not at all.
--
-- Errors:  errcode 42501 = not allowed (PostgREST answers 403); P0001 = a message for the user.
--
-- Phase 1 ports the calculations of src/lib/domain/actions.ts unchanged, so the Phase 0
-- characterisation tests hold. The QA money bugs are fixed in Phase 2, each with a failing test first.

-- ---------- Internal helpers (not callable by clients) ----------

create function _member(variadic roles role_t[]) returns memberships
language plpgsql stable security definer set search_path = public as $$
declare m memberships;
begin
  m := my_membership();
  if m.id is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if not (m.role = any (roles)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return m;
end;
$$;

create function _next_number(p_shop uuid, p_name text, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  insert into counters (shop_id, name, value) values (p_shop, p_name, 1)
  on conflict (shop_id, name) do update set value = counters.value + 1
  returning value into v;
  return 'MAIN-' || p_prefix || '-' || lpad(v::text, 6, '0');
end;
$$;

create function _current_rate(p_shop uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select rate from rates where shop_id = p_shop order by at desc limit 1), 1)
$$;

create function _convert(p_minor numeric, p_from currency_t, p_to currency_t, p_rate numeric) returns bigint
language sql immutable as $$
  select case
    when p_from = p_to then round(p_minor)::bigint
    when p_from = 'USD' then round(p_minor * p_rate)::bigint
    else round(p_minor / p_rate)::bigint
  end
$$;

create function _touch(p_shop uuid, variadic topics text[]) returns void
language sql security definer set search_path = public as $$
  insert into shop_changes (shop_id, topic, at)
  select p_shop, t, clock_timestamp() from unnest(topics) t
  on conflict (shop_id, topic) do update set at = excluded.at
$$;

create function _stock_alert(p_shop uuid, p products, p_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p.stock <= p.reorder_at then
    insert into notifications (shop_id, at, kind, title, body, href)
    values (
      p_shop, p_at,
      case when p.stock <= 0 then 'out_of_stock' else 'low_stock' end,
      case when p.stock <= 0 then p.name || ' is out of stock' else p.name || ' is running low' end,
      greatest(0, p.stock) || ' left (reorder at ' || p.reorder_at || ').',
      '/stock'
    );
  end if;
end;
$$;

-- A sale as the app's Sale type. Item costs only for managers and owners.
create function _sale_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', s.id, 'number', s.number, 'at', s.at, 'cashierId', s.cashier_id, 'customerId', s.customer_id,
    'shiftId', s.shift_id, 'clientTxId', s.client_tx_id,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'productId', i.product_id, 'name', i.name, 'qty', i.qty, 'unitPriceMinor', i.unit_price_minor,
        'unitCostMinor', case when is_manager() then i.unit_cost_minor end) order by i.line)
      from sale_items i where i.sale_id = s.id), '[]'),
    'discountMinor', s.discount_minor, 'totalMinor', s.total_minor,
    'payments', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'methodId', p.method_id, 'methodName', p.method_name, 'kind', p.kind, 'currency', p.currency,
        'amountMinor', p.amount_minor, 'reference', p.reference)) order by p.line)
      from sale_payments p where p.sale_id = s.id), '[]'),
    'changeMinor', s.change_minor, 'changeCurrency', s.change_currency, 'creditMinor', s.credit_minor,
    'rate', s.rate, 'status', s.status, 'voidReason', s.void_reason,
    'voidedBy', s.voided_by, 'voidedAt', s.voided_at
  )
  from sales s where s.id = p_id
$$;

-- ---------- Till ----------

-- p: { client_tx_id, lines: [{product_id, qty}], customer_id, discount_minor,
--      payments: [{method_id, amount_minor, reference}], change_currency, allow_credit }
create function complete_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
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
  create temp table if not exists _lines (line int, product_id uuid, name text, qty int, price bigint, cost numeric) on commit drop;
  truncate _lines;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::int as qty, ord
             from jsonb_array_elements(p -> 'lines') with ordinality as a(e, ord) loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be at least 1'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'A product in the cart no longer exists'; end if;
    insert into _lines values (r.ord, prod.id, prod.name, r.qty, prod.price_minor, prod.avg_cost_minor);
    v_subtotal := v_subtotal + r.qty * prod.price_minor;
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
                  nullif(e ->> 'reference', '') as reference, ord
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
    if r.reference is not null and exists (select 1 from sale_payments sp where sp.shop_id = m.shop_id and sp.reference = r.reference) then
      raise exception 'Reference % has already been used for another sale', r.reference;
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
$$;

create function void_sale(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  s sales;
  r record;
begin
  select * into s from sales where id = p_id and shop_id = m.shop_id for update;
  if not found or s.status = 'voided' then raise exception 'Sale not found'; end if;
  update sales set status = 'voided', void_reason = p_reason, voided_by = m.user_id, voided_at = now() where id = s.id;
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

create function hold_cart(p_lines jsonb, p_label text) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager', 'cashier');
begin
  insert into held_carts (shop_id, label, lines) values (m.shop_id, coalesce(p_label, ''), p_lines);
  perform _touch(m.shop_id, 'held');
end;
$$;

create function take_held(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  v jsonb;
begin
  delete from held_carts where id = p_id and shop_id = m.shop_id returning lines into v;
  perform _touch(m.shop_id, 'held');
  return coalesce(v, '[]');
end;
$$;

-- ---------- Products & stock ----------

-- p: { id?, barcode, name, category, price_minor, avg_cost_minor, stock, reorder_at, unit, favourite, active }
create function save_product(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_barcode text := coalesce(trim(p ->> 'barcode'), '');
  old products;
  v_n int;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter a name'; end if;
  if v_barcode <> '' and exists (select 1 from products where shop_id = m.shop_id and barcode = v_barcode and id is distinct from v_id) then
    raise exception 'Another product already has this barcode';
  end if;
  if v_id is not null then
    select * into old from products where id = v_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
    update products set
      barcode = v_barcode, name = trim(p ->> 'name'), category = p ->> 'category',
      price_minor = (p ->> 'price_minor')::bigint, avg_cost_minor = (p ->> 'avg_cost_minor')::numeric,
      stock = (p ->> 'stock')::int, reorder_at = (p ->> 'reorder_at')::int, unit = coalesce(p ->> 'unit', 'pcs'),
      favourite = coalesce((p ->> 'favourite')::boolean, false), active = coalesce((p ->> 'active')::boolean, true)
    where id = v_id;
    if old.price_minor <> (p ->> 'price_minor')::bigint or old.avg_cost_minor <> (p ->> 'avg_cost_minor')::numeric then
      insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
      values (m.shop_id, v_id, (p ->> 'price_minor')::bigint, (p ->> 'avg_cost_minor')::numeric);
    end if;
  else
    select count(*) + 1 into v_n from products where shop_id = m.shop_id;
    insert into products (shop_id, sku, barcode, name, category, price_minor, avg_cost_minor, stock, reorder_at, unit, favourite, active)
    values (m.shop_id, 'P-' || lpad(v_n::text, 5, '0'), v_barcode, trim(p ->> 'name'), p ->> 'category',
            (p ->> 'price_minor')::bigint, coalesce((p ->> 'avg_cost_minor')::numeric, 0), coalesce((p ->> 'stock')::int, 0),
            coalesce((p ->> 'reorder_at')::int, 0), coalesce(p ->> 'unit', 'pcs'),
            coalesce((p ->> 'favourite')::boolean, false), coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
    insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
    values (m.shop_id, v_id, (p ->> 'price_minor')::bigint, coalesce((p ->> 'avg_cost_minor')::numeric, 0));
  end if;
  perform _touch(m.shop_id, 'products');
  return v_id;
end;
$$;

create function toggle_favourite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager');
begin
  update products set favourite = not favourite where id = p_id and shop_id = m.shop_id;
  perform _touch(m.shop_id, 'products');
end;
$$;

-- p: { product_id, qty, reason, note }
create function adjust_stock(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_qty int := (p ->> 'qty')::int;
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
$$;

-- p_lines: [{product_id, counted}]
create function record_stock_take(p_lines jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_number text := _next_number(m.shop_id, 'stockTake', 'ST');
  v_take uuid;
  r record;
  prod products;
begin
  insert into stock_takes (shop_id, number) values (m.shop_id, v_number) returning id into v_take;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'counted')::int as counted
             from jsonb_array_elements(p_lines) e loop
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
    if r.counted <> prod.stock then
      insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
      values (m.shop_id, prod.id, 'count', r.counted - prod.stock, prod.avg_cost_minor, v_number);
      update products set stock = r.counted where id = prod.id;
    end if;
    insert into stock_take_lines (shop_id, stock_take_id, product_id, expected, counted)
    values (m.shop_id, v_take, prod.id, prod.stock, r.counted);
  end loop;
  perform _touch(m.shop_id, 'products', 'stock');
end;
$$;

-- ---------- Buying ----------

-- p: { supplier_id, invoice_ref, items: [{product_id, qty, unit_cost_minor}], paid }
create function receive_stock(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_supplier uuid := (p ->> 'supplier_id')::uuid;
  v_paid boolean := coalesce((p ->> 'paid')::boolean, false);
  v_number text;
  v_grn uuid;
  v_total bigint := 0;
  v_old int;
  r record;
  prod products;
begin
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Add at least one item'; end if;
  if not exists (select 1 from suppliers where id = v_supplier and shop_id = m.shop_id) then raise exception 'Choose a supplier'; end if;
  v_number := _next_number(m.shop_id, 'grn', 'GRN');
  select coalesce(sum(round((e ->> 'qty')::int * (e ->> 'unit_cost_minor')::numeric)), 0)::bigint into v_total
    from jsonb_array_elements(p -> 'items') e;
  insert into goods_received (shop_id, number, supplier_id, invoice_ref, total_minor, paid)
  values (m.shop_id, v_number, v_supplier, coalesce(p ->> 'invoice_ref', ''), v_total, v_paid)
  returning id into v_grn;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::int as qty, (e ->> 'unit_cost_minor')::numeric as cost
             from jsonb_array_elements(p -> 'items') e loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be at least 1'; end if;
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
  if not v_paid then
    update suppliers set balance_minor = balance_minor + v_total where id = v_supplier;
  end if;
  perform _touch(m.shop_id, 'products', 'stock', 'buying');
end;
$$;

-- p: { id?, name, phone }
create function save_supplier(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter a name'; end if;
  if v_id is not null then
    update suppliers set name = trim(p ->> 'name'), phone = coalesce(p ->> 'phone', '') where id = v_id and shop_id = m.shop_id;
  else
    insert into suppliers (shop_id, name, phone) values (m.shop_id, trim(p ->> 'name'), coalesce(p ->> 'phone', '')) returning id into v_id;
  end if;
  perform _touch(m.shop_id, 'buying');
  return v_id;
end;
$$;

create function pay_supplier(p_id uuid, p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  s suppliers;
begin
  select * into s from suppliers where id = p_id and shop_id = m.shop_id for update;
  if not found then raise exception 'Supplier not found'; end if;
  if p_amount <= 0 or p_amount > s.balance_minor then
    raise exception 'Amount must be more than zero and not more than you owe';
  end if;
  update suppliers set balance_minor = balance_minor - p_amount where id = s.id;
  if s.balance_minor - p_amount = 0 then
    update goods_received set paid = true where supplier_id = s.id;
  end if;
  perform _touch(m.shop_id, 'buying');
end;
$$;

-- ---------- Customers ----------

-- p: { id?, name, phone, credit_limit_minor }
create function save_customer(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter a name'; end if;
  if v_id is not null then
    update customers set name = trim(p ->> 'name'), phone = coalesce(p ->> 'phone', ''),
           credit_limit_minor = coalesce((p ->> 'credit_limit_minor')::bigint, 0)
     where id = v_id and shop_id = m.shop_id;
  else
    insert into customers (shop_id, name, phone, credit_limit_minor)
    values (m.shop_id, trim(p ->> 'name'), coalesce(p ->> 'phone', ''), coalesce((p ->> 'credit_limit_minor')::bigint, 0))
    returning id into v_id;
  end if;
  perform _touch(m.shop_id, 'customers');
  return v_id;
end;
$$;

create function receive_customer_payment(p_id uuid, p_amount bigint, p_method text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  c customers;
begin
  select * into c from customers where id = p_id and shop_id = m.shop_id for update;
  if not found then raise exception 'Customer not found'; end if;
  if p_amount <= 0 or p_amount > c.balance_minor then
    raise exception 'Amount must be more than zero and not more than they owe';
  end if;
  update customers set balance_minor = balance_minor - p_amount, last_payment_at = now() where id = c.id;
  insert into customer_ledger (shop_id, customer_id, kind, ref, amount_minor)
  values (m.shop_id, c.id, 'payment', coalesce(p_method, ''), -p_amount);
  perform _touch(m.shop_id, 'customers');
end;
$$;

-- ---------- Money ----------

-- p: { date, category, description, currency, amount_minor, method, reference }
create function record_expense(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager');
begin
  if coalesce((p ->> 'amount_minor')::bigint, 0) <= 0 then raise exception 'Amount must be more than zero'; end if;
  insert into expenses (shop_id, number, date, category, description, currency, amount_minor, method, reference)
  values (m.shop_id, _next_number(m.shop_id, 'expense', 'EX'), (p ->> 'date')::date, p ->> 'category',
          coalesce(p ->> 'description', ''), (p ->> 'currency')::currency_t, (p ->> 'amount_minor')::bigint,
          p ->> 'method', nullif(p ->> 'reference', ''));
  perform _touch(m.shop_id, 'expenses');
end;
$$;

create function void_expense(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager');
begin
  update expenses set status = 'voided', void_reason = p_reason where id = p_id and shop_id = m.shop_id;
  perform _touch(m.shop_id, 'expenses');
end;
$$;

create function open_shift(p_float_usd bigint, p_float_zwg bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager', 'cashier');
begin
  if exists (select 1 from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id) then
    raise exception 'You already have an open shift';
  end if;
  insert into shifts (shop_id, number, cashier_id, float_usd_minor, float_zwg_minor)
  values (m.shop_id, _next_number(m.shop_id, 'shift', 'SH'), m.user_id, coalesce(p_float_usd, 0), coalesce(p_float_zwg, 0));
  perform _touch(m.shop_id, 'shifts');
end;
$$;

create function close_shift(p_id uuid, p_counted_usd bigint, p_counted_zwg bigint, p_expected_usd bigint, p_expected_zwg bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  s shifts;
begin
  select * into s from shifts where id = p_id and shop_id = m.shop_id for update;
  if not found or s.status <> 'open' then raise exception 'Shift not found'; end if;
  if s.cashier_id <> m.user_id and m.role = 'cashier' then raise exception 'Not allowed' using errcode = '42501'; end if;
  update shifts set status = 'closed', closed_at = now(),
         counted_usd_minor = p_counted_usd, counted_zwg_minor = p_counted_zwg,
         expected_usd_minor = p_expected_usd, expected_zwg_minor = p_expected_zwg
   where id = s.id;
  perform _touch(m.shop_id, 'shifts');
end;
$$;

-- ---------- Settings ----------

create function set_rate(p_rate numeric) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager');
begin
  if p_rate is null or p_rate <= 0 then raise exception 'Enter a rate above zero'; end if;
  insert into rates (shop_id, rate, set_by_name) values (m.shop_id, p_rate, m.full_name);
  perform _touch(m.shop_id, 'rates');
end;
$$;

-- p: { name, phone, address }
create function save_shop(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner');
begin
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter the shop name'; end if;
  update shops set name = trim(p ->> 'name'), phone = coalesce(p ->> 'phone', ''), address = coalesce(p ->> 'address', '')
   where id = m.shop_id;
  perform _touch(m.shop_id, 'shop');
end;
$$;

create function save_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner');
begin
  update shops set settings = jsonb_build_object(
      'receiptWidth', coalesce(p ->> 'receiptWidth', '58'),
      'maxDiscountPct', coalesce((p ->> 'maxDiscountPct')::numeric, 0),
      'requireShift', coalesce((p ->> 'requireShift')::boolean, false),
      'receiptFooter', coalesce(p ->> 'receiptFooter', ''),
      'vatRegistered', coalesce((p ->> 'vatRegistered')::boolean, false),
      'tin', coalesce(p ->> 'tin', ''))
   where id = m.shop_id;
  perform _touch(m.shop_id, 'shop');
end;
$$;

create function mark_read(p_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner', 'manager', 'cashier');
begin
  update notifications set read = true where shop_id = m.shop_id and (p_id is null or id = p_id);
  perform _touch(m.shop_id, 'notifications');
end;
$$;

-- ---------- Subscription ----------

-- p: { method, reference, months, currency, amount_minor }
create function submit_subscription_payment(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships := _member('owner');
begin
  if coalesce(trim(p ->> 'reference'), '') = '' then raise exception 'Enter the payment reference'; end if;
  if exists (select 1 from subscription_payments where shop_id = m.shop_id and reference = trim(p ->> 'reference')) then
    raise exception 'That reference has already been sent';
  end if;
  insert into subscription_payments (shop_id, method, reference, months, currency, amount_minor)
  values (m.shop_id, p ->> 'method', trim(p ->> 'reference'), (p ->> 'months')::int, (p ->> 'currency')::currency_t, (p ->> 'amount_minor')::bigint);
  perform _touch(m.shop_id, 'subscription');
end;
$$;

create function review_subscription_payment(p_id uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp subscription_payments;
  sh shops;
  v_base date;
begin
  if not is_platform_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into sp from subscription_payments where id = p_id for update;
  if not found then raise exception 'Payment not found'; end if;
  update subscription_payments set status = case when p_ok then 'confirmed' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now()
   where id = sp.id;
  if p_ok then
    select * into sh from shops where id = sp.shop_id for update;
    v_base := greatest(sh.trial_ends_at, (now() at time zone 'Africa/Harare')::date);
    update shops set trial_ends_at = (v_base + make_interval(months => sp.months))::date, subscription_status = 'active'
     where id = sh.id;
  end if;
  perform _touch(sp.shop_id, 'subscription', 'shop');
end;
$$;

-- Shops for the Infinity Nexa console
create function platform_shops() returns table (
  id uuid, name text, code text, phone text, subscription_status text, trial_ends_at date,
  users bigint, products bigint, sales_30d bigint, last_sale_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select s.id, s.name, s.code, s.phone, s.subscription_status, s.trial_ends_at,
         (select count(*) from memberships x where x.shop_id = s.id and x.status = 'active'),
         (select count(*) from products x where x.shop_id = s.id and x.active),
         (select count(*) from sales x where x.shop_id = s.id and x.at > now() - interval '30 days'),
         (select max(x.at) from sales x where x.shop_id = s.id),
         s.created_at
    from shops s
   order by s.created_at desc;
end;
$$;

-- ---------- Shop creation (server only: called by the sign-up route with the service role) ----------

-- p: { name, code, phone, owner_name, login, rate }
create function create_shop(p_owner uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_shop uuid;
begin
  insert into shops (name, code, phone, created_by)
  values (trim(p ->> 'name'), p ->> 'code', coalesce(p ->> 'phone', ''), p_owner)
  returning id into v_shop;
  insert into memberships (shop_id, user_id, full_name, login, phone, role, created_by)
  values (v_shop, p_owner, trim(p ->> 'owner_name'), p ->> 'login', nullif(p ->> 'phone', ''), 'owner', p_owner);
  insert into payment_methods (shop_id, code, name, kind, currency, requires_reference, sort, created_by) values
    (v_shop, 'cash-usd', 'Cash (USD)', 'cash', 'USD', false, 1, p_owner),
    (v_shop, 'cash-zwg', 'Cash (ZiG)', 'cash', 'ZWG', false, 2, p_owner),
    (v_shop, 'eco-usd', 'EcoCash (USD)', 'mobile_money', 'USD', true, 3, p_owner),
    (v_shop, 'eco-zwg', 'EcoCash (ZiG)', 'mobile_money', 'ZWG', true, 4, p_owner),
    (v_shop, 'card', 'Card / Swipe', 'card', 'USD', false, 5, p_owner),
    (v_shop, 'bank', 'Bank transfer', 'bank', 'USD', true, 6, p_owner);
  if (p ->> 'rate') is not null then
    insert into rates (shop_id, rate, set_by_name, created_by) values (v_shop, (p ->> 'rate')::numeric, trim(p ->> 'owner_name'), p_owner);
  end if;
  return v_shop;
end;
$$;

-- ---------- Who may call what ----------

grant execute on function
  complete_sale(jsonb), void_sale(uuid, text), hold_cart(jsonb, text), take_held(uuid),
  save_product(jsonb), toggle_favourite(uuid), adjust_stock(jsonb), record_stock_take(jsonb),
  receive_stock(jsonb), save_supplier(jsonb), pay_supplier(uuid, bigint),
  save_customer(jsonb), receive_customer_payment(uuid, bigint, text),
  record_expense(jsonb), void_expense(uuid, text), open_shift(bigint, bigint),
  close_shift(uuid, bigint, bigint, bigint, bigint), set_rate(numeric), save_shop(jsonb), save_settings(jsonb),
  mark_read(uuid), submit_subscription_payment(jsonb), review_subscription_payment(uuid, boolean), platform_shops()
to authenticated;
-- create_shop and the _helpers are for the service role only.

-- ---------- Sign-in lockout (server only) ----------
-- Counts a failed sign-in for a key ("shop/login", "platform/email" or "user/<id>") in one statement,
-- so two attempts at the same moment cannot both slip under the limit. Five failures within
-- 15 minutes lock the key for 15 minutes. Returns the time the lock ends, or null.
create function record_login_failure(p_key text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare a login_attempts;
begin
  insert into login_attempts as la (login_key, failures, last_failure_at)
  values (p_key, 1, now())
  on conflict (login_key) do update set
    failures = case when la.last_failure_at < now() - interval '15 minutes' or la.locked_until < now() then 1 else la.failures + 1 end,
    locked_until = case when la.locked_until < now() then null else la.locked_until end,
    last_failure_at = now()
  returning * into a;
  if a.failures >= 5 and a.locked_until is null then
    update login_attempts set locked_until = now() + interval '15 minutes' where login_key = p_key returning * into a;
  end if;
  return a.locked_until;
end;
$$;

create function login_locked_until(p_key text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select locked_until from login_attempts where login_key = p_key and locked_until > now()
$$;
-- record_login_failure and login_locked_until: service role only (no grant to clients).
