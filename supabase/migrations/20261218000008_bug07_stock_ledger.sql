-- BUG-07: products' stock did not equal the sum of their stock movements, because opening stock
-- was never recorded and the product form could overwrite stock. Now:
--   - a new product's opening stock is an 'opening' movement at its cost;
--   - editing a product cannot change its stock (adjustments and stock takes do that);
--   - stock_ledger_mismatches() lists any product whose stock differs from its movements. CI runs
--     it after every test file; scripts/check-ledger.mts runs it over all shops (nightly).
-- Existing products get an opening movement for the difference in backfill_shop() (later migration).

-- p: { id?, barcode, name, category, price_minor, avg_cost_minor, stock (new products only), reorder_at, unit, favourite, active }
create or replace function save_product(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_barcode text := coalesce(trim(p ->> 'barcode'), '');
  v_stock int := coalesce((p ->> 'stock')::int, 0);
  v_cost numeric := coalesce((p ->> 'avg_cost_minor')::numeric, 0);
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
    if p ? 'stock' and v_stock <> old.stock then
      raise exception 'Change stock with an adjustment or a stock take, so the stock ledger records why';
    end if;
    update products set
      barcode = v_barcode, name = trim(p ->> 'name'), category = p ->> 'category',
      price_minor = (p ->> 'price_minor')::bigint, avg_cost_minor = v_cost,
      reorder_at = (p ->> 'reorder_at')::int, unit = coalesce(p ->> 'unit', 'pcs'),
      favourite = coalesce((p ->> 'favourite')::boolean, false), active = coalesce((p ->> 'active')::boolean, true)
    where id = v_id;
    if old.price_minor <> (p ->> 'price_minor')::bigint or old.avg_cost_minor <> v_cost then
      insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
      values (m.shop_id, v_id, (p ->> 'price_minor')::bigint, v_cost);
    end if;
  else
    if v_stock < 0 then raise exception 'Opening stock cannot be negative'; end if;
    select count(*) + 1 into v_n from products where shop_id = m.shop_id;
    insert into products (shop_id, sku, barcode, name, category, price_minor, avg_cost_minor, stock, reorder_at, unit, favourite, active)
    values (m.shop_id, 'P-' || lpad(v_n::text, 5, '0'), v_barcode, trim(p ->> 'name'), p ->> 'category',
            (p ->> 'price_minor')::bigint, v_cost, v_stock,
            coalesce((p ->> 'reorder_at')::int, 0), coalesce(p ->> 'unit', 'pcs'),
            coalesce((p ->> 'favourite')::boolean, false), coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
    insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
    values (m.shop_id, v_id, (p ->> 'price_minor')::bigint, v_cost);
    if v_stock <> 0 then
      insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
      values (m.shop_id, v_id, 'opening', v_stock, v_cost, 'Opening stock');
    end if;
  end if;
  perform _touch(m.shop_id, 'products', 'stock');
  return v_id;
end;
$$;

-- Products whose stock differs from the sum of their movements. One shop, or every shop (service role only).
create function stock_ledger_mismatches(p_shop uuid default null)
returns table (shop_id uuid, product_id uuid, name text, stock int, ledger bigint)
language plpgsql stable security definer set search_path = public as $$
declare v_shop uuid := p_shop;
begin
  if auth.role() <> 'service_role' then
    v_shop := (_member('owner', 'manager')).shop_id;   -- members check their own shop only
  end if;
  return query
  select p.shop_id, p.id, p.name, p.stock, coalesce(sum(sm.qty), 0)::bigint
    from products p
    left join stock_movements sm on sm.product_id = p.id
   where v_shop is null or p.shop_id = v_shop
   group by p.id
  having p.stock <> coalesce(sum(sm.qty), 0);
end;
$$;

grant execute on function stock_ledger_mismatches(uuid) to authenticated, service_role;
