-- Missing workflows: returning goods to a supplier, and cash in or out of the drawer.
--
-- Supplier returns: stock goes back to the supplier at its average cost (a 'supplier_return'
-- movement), and that value comes off what the shop owes them (a supplier_ledger 'return' row,
-- shown on the supplier statement). The supplier's credit-note number is kept.
--
-- Cash drawer: money put into the drawer (a float or top-up), taken out (a drop to the safe or the
-- bank) or paid out as petty cash, each with a note. They go on the caller's open shift, so the
-- expected cash at cash-up includes them. They are transfers, not income or costs: petty cash spent
-- on the business is recorded as an expense paid from cash instead. Owners and managers may record
-- any of them; a cashier may record floats and drops on their own shift.

create table supplier_returns (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  supplier_id uuid not null references suppliers (id),
  at timestamptz not null default now(),
  credit_note text not null default '',
  note text not null default '',
  total_minor bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);

create table supplier_return_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  supplier_return_id uuid not null references supplier_returns (id) on delete cascade,
  product_id uuid not null references products (id),
  qty int not null check (qty > 0),
  unit_cost_minor numeric(14, 4) not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

alter table supplier_returns enable row level security;
alter table supplier_return_lines enable row level security;
grant select on supplier_returns, supplier_return_lines to authenticated;
create policy managers on supplier_returns for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on supplier_return_lines for select to authenticated using (shop_id = my_shop_id() and is_manager());

alter table cash_movements add column note text not null default '';

-- p: { supplier_id, credit_note, note, items: [{product_id, qty}] }
create function return_to_supplier(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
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
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::int as qty from jsonb_array_elements(p -> 'items') e loop
    if coalesce(r.qty, 0) <= 0 then raise exception 'Quantity must be at least 1'; end if;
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
$$;

-- p: { kind: float | drop | petty_cash, currency, amount_minor (> 0), note }
create function cash_drawer(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  v_kind text := p ->> 'kind';
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_note text := trim(coalesce(p ->> 'note', ''));
  v_shift uuid;
begin
  if v_kind not in ('float', 'drop', 'petty_cash') then raise exception 'Choose what the cash is for'; end if;
  if coalesce(v_amount, 0) <= 0 then raise exception 'Amount must be more than zero'; end if;
  if length(v_note) < 3 then raise exception 'Add a note saying what it was for'; end if;
  select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id order by opened_at desc limit 1;
  if m.role = 'cashier' and (v_kind = 'petty_cash' or v_shift is null) then
    raise exception 'Cashiers can add or drop cash on their own open shift only' using errcode = '42501';
  end if;
  insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref, note)
  values (m.shop_id, v_shift, (p ->> 'currency')::currency_t, case when v_kind = 'float' then v_amount else -v_amount end, v_kind,
          case v_kind when 'float' then 'Cash added' when 'drop' then 'Cash drop' else 'Petty cash' end, v_note);
  perform _touch(m.shop_id, 'cash', 'shifts');
end;
$$;

grant execute on function return_to_supplier(jsonb), cash_drawer(jsonb) to authenticated;

create trigger audit_supplier_return after insert on supplier_returns
  for each row execute function _audit('supplier.return');
create trigger audit_cash_drawer after insert on cash_movements
  for each row when (new.kind in ('float', 'drop', 'petty_cash')) execute function _audit('cash.drawer');
