-- BUG-04 and BUG-08: cost and price edits rewrote history.
--   - Cost is read-only after a product is created. It changes only through goods received
--     (weighted average) or a cost correction, which revalues the stock on hand and posts the
--     difference to the P&L as "Stock revaluation".
--   - Every price or cost change is kept in product_price_history, with who made it.
--   - Stock losses are valued at each movement's own unit_cost_minor (done in the app's P&L).

create table cost_corrections (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  at timestamptz not null default now(),
  product_id uuid not null references products (id),
  qty int not null,                         -- stock on hand that was revalued
  old_cost_minor numeric(14, 4) not null,
  new_cost_minor numeric(14, 4) not null,
  value_minor bigint not null,              -- qty × (new − old): + stock worth more, − worth less
  note text not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);
alter table cost_corrections enable row level security;
create policy managers on cost_corrections for select to authenticated using (shop_id = my_shop_id() and is_manager());
grant select on cost_corrections to authenticated;

-- p: { id?, barcode, name, category, price_minor, avg_cost_minor (new products only), stock (new products only),
--      reorder_at, unit, favourite, active }
create or replace function save_product(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_barcode text := coalesce(trim(p ->> 'barcode'), '');
  v_stock int := coalesce((p ->> 'stock')::int, 0);
  v_cost numeric := coalesce((p ->> 'avg_cost_minor')::numeric, 0);
  v_price bigint := (p ->> 'price_minor')::bigint;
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
    select count(*) + 1 into v_n from products where shop_id = m.shop_id;
    insert into products (shop_id, sku, barcode, name, category, price_minor, avg_cost_minor, stock, reorder_at, unit, favourite, active)
    values (m.shop_id, 'P-' || lpad(v_n::text, 5, '0'), v_barcode, trim(p ->> 'name'), p ->> 'category',
            v_price, v_cost, v_stock,
            coalesce((p ->> 'reorder_at')::int, 0), coalesce(p ->> 'unit', 'pcs'),
            coalesce((p ->> 'favourite')::boolean, false), coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
    insert into product_price_history (shop_id, product_id, price_minor, avg_cost_minor)
    values (m.shop_id, v_id, v_price, v_cost);
    if v_stock <> 0 then
      insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
      values (m.shop_id, v_id, 'opening', v_stock, v_cost, 'Opening stock');
    end if;
  end if;
  perform _touch(m.shop_id, 'products', 'stock');
  return v_id;
end;
$$;

-- p: { product_id, new_cost_minor, note }
create function correct_cost(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_new numeric := (p ->> 'new_cost_minor')::numeric;
  v_note text := trim(coalesce(p ->> 'note', ''));
  v_qty int;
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
$$;

grant execute on function correct_cost(jsonb) to authenticated;
