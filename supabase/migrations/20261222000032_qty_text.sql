-- Round 2, Phase 6.3 follow-up: quantities in messages read "2", not "2.000", now that
-- quantity columns are numeric(12,3). trim_scale drops the trailing zeros.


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
  if prod.stock + v_qty < 0 then raise exception 'Only % in stock', trim_scale(prod.stock); end if;
  v_number := _next_number(m.shop_id, 'adjustment', 'ADJ');
  update products set stock = stock + v_qty where id = prod.id;
  insert into adjustments (shop_id, number, product_id, qty, reason, note)
  values (m.shop_id, v_number, prod.id, v_qty, p ->> 'reason', coalesce(p ->> 'note', ''));
  insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
  values (m.shop_id, prod.id, 'adjustment', v_qty, prod.avg_cost_minor, v_number);
  perform _touch(m.shop_id, 'products', 'stock');
end;
$function$;

CREATE OR REPLACE FUNCTION public._stock_alert_sync(p products)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_kind text := case when p.stock <= 0 then 'out_of_stock' else 'low_stock' end;
  v_title text := case when p.stock <= 0 then p.name || ' is out of stock' else p.name || ' is running low' end;
  v_body text := trim_scale(greatest(0, p.stock)) || ' left (reorder at ' || trim_scale(p.reorder_at) || ').';
  v_open notifications;
begin
  select * into v_open from notifications where product_id = p.id and resolved_at is null;
  if p.active and p.stock <= p.reorder_at then
    if v_open.id is null then
      insert into notifications (shop_id, kind, title, body, href, product_id)
      values (p.shop_id, v_kind, v_title, v_body, '/stock', p.id);
    elsif v_open.kind <> v_kind or v_open.body <> v_body or v_open.title <> v_title then
      update notifications
         set kind = v_kind, title = v_title, body = v_body,
             -- Getting worse (low -> out) needs to be seen again; a figure changing does not.
             read = case when v_open.kind = 'low_stock' and v_kind = 'out_of_stock' then false else read end,
             at = case when v_open.kind = 'low_stock' and v_kind = 'out_of_stock' then now() else at end
       where id = v_open.id;
    else
      return;
    end if;
  elsif v_open.id is not null then
    update notifications set resolved_at = now(), read = true where id = v_open.id;
  else
    return;
  end if;
  perform _touch(p.shop_id, 'notifications');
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
      raise exception 'Only % of % can still be returned', trim_scale(item.qty - coalesce((select sum(qty) from sale_return_lines where sale_item_id = item.id), 0)), item.name;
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
    if prod.stock < r.qty then raise exception 'Only % % in stock', trim_scale(prod.stock), prod.name; end if;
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
      raise exception '% has % in stock: count it to a whole number before selling it in whole units', old.name, trim_scale(old.stock);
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
