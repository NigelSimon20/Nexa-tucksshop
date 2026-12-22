-- RT-10 / RT-13: a new product may come with its own SKU (from an import), and its opening stock
-- movement may say where it came from ("Opening (import)"). Existing products are unchanged:
-- stock and cost still can't be edited on the product.
--
-- RT-14: the audit log said "refunded US$0.00" for every return. return_sale inserts the return
-- first and sets its amounts after its lines are worked out, and the audit trigger fired on the
-- insert. It now fires when the amounts are set.

create or replace function save_product(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_barcode text := coalesce(trim(p ->> 'barcode'), '');
  v_stock int := coalesce((p ->> 'stock')::int, 0);
  v_cost numeric := coalesce((p ->> 'avg_cost_minor')::numeric, 0);
  v_price bigint := (p ->> 'price_minor')::bigint;
  v_sku text := nullif(trim(p ->> 'sku'), '');
  v_opening text := coalesce(nullif(trim(p ->> 'opening_ref'), ''), 'Opening stock');
  old products;
  v_n int;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter a name'; end if;
  if v_price is null or v_price < 0 then raise exception 'Enter the selling price'; end if;
  if v_barcode <> '' and exists (select 1 from products where shop_id = m.shop_id and barcode = v_barcode and id is distinct from v_id) then
    raise exception 'Another product already has this barcode';
  end if;
  if v_id is not null then
    select * into old from products where id = v_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
    if p ? 'stock' and v_stock <> old.stock then
      raise exception 'Change stock with an adjustment or a stock take, so the stock ledger records why';
    end if;
    if p ? 'avg_cost_minor' and v_cost <> old.avg_cost_minor then
      raise exception 'Cost changes through goods received or a cost correction, not on the product';
    end if;
    update products set
      barcode = v_barcode, name = trim(p ->> 'name'), category = p ->> 'category', price_minor = v_price,
      reorder_at = (p ->> 'reorder_at')::int, unit = coalesce(p ->> 'unit', 'pcs'),
      favourite = coalesce((p ->> 'favourite')::boolean, false), active = coalesce((p ->> 'active')::boolean, true)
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
    insert into products (shop_id, sku, barcode, name, category, price_minor, avg_cost_minor, stock, reorder_at, unit, favourite, active)
    values (m.shop_id, coalesce(v_sku, 'P-' || lpad(v_n::text, 5, '0')), v_barcode, trim(p ->> 'name'), p ->> 'category',
            v_price, v_cost, v_stock,
            coalesce((p ->> 'reorder_at')::int, 0), coalesce(p ->> 'unit', 'pcs'),
            coalesce((p ->> 'favourite')::boolean, false), coalesce((p ->> 'active')::boolean, true))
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


drop trigger audit_return on sale_returns;
create trigger audit_return after update of refund_usd_minor on sale_returns
  for each row when (old.refund_usd_minor = 0 and new.refund_usd_minor <> 0) execute function _audit('sale.return');
