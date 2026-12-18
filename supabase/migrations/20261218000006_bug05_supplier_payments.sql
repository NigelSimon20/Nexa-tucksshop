-- BUG-05: paying a supplier only reduced the balance: no method, reference, date, history or cash.
-- Now every purchase and payment is a supplier_ledger row (the supplier statement is built from
-- it), a payment needs a method and, unless it is cash, a reference, and cash payments come out of
-- the drawer as a cash movement. Paying on delivery (goods received "paid") is a payment too.
-- Suppliers' existing balances get an opening ledger row in backfill_shop() (later migration).

alter table supplier_ledger drop constraint supplier_ledger_kind_check;
alter table supplier_ledger
  add constraint supplier_ledger_kind_check check (kind in ('opening', 'purchase', 'payment', 'return')),
  add column currency currency_t not null default 'USD',
  add column amount_original_minor bigint,      -- payments: as paid, in `currency`
  add column rate numeric(12, 4),
  add column method text,
  add column reference text,
  add column goods_received_id uuid references goods_received (id),
  add column shift_id uuid references shifts (id);
comment on column supplier_ledger.amount_minor is 'USD cents: + increases what you owe, - reduces it';

-- Today's date in Harare.
create function _today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Harare')::date $$;

-- When something dated p_date happened: now if it is today, else the last second of that day in
-- Harare, so it sorts after that day's other activity and before the next day's.
create function _at_on(p_date date) returns timestamptz
language sql stable as $$
  select case when p_date = _today() then now()
              else ((p_date + 1)::timestamp at time zone 'Africa/Harare') - interval '1 second' end
$$;

-- Pay `p_usd` of a supplier's account with a method; shared by pay_supplier and receive_stock.
create function _supplier_payment(m memberships, p_supplier uuid, pm payment_methods, p_original bigint, p_usd bigint, p_rate numeric,
                                  p_reference text, p_at timestamptz, p_grn uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_shift uuid;
begin
  if pm.kind not in ('cash', 'mobile_money', 'bank') then
    raise exception 'Pay a supplier by cash, EcoCash or bank transfer';
  end if;
  if pm.requires_reference and p_reference is null then raise exception 'Enter the % reference', pm.name; end if;
  if pm.kind = 'cash' then
    select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id
     order by opened_at desc limit 1;
  end if;
  update suppliers set balance_minor = balance_minor - p_usd where id = p_supplier;
  insert into supplier_ledger (shop_id, supplier_id, at, kind, ref, amount_minor, currency, amount_original_minor, rate, method, reference, goods_received_id, shift_id)
  values (m.shop_id, p_supplier, p_at, 'payment', coalesce(p_reference, pm.name), -p_usd, coalesce(pm.currency, 'USD'), p_original, p_rate,
          pm.name, p_reference, p_grn, v_shift);
  if pm.kind = 'cash' then
    insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref)
    select m.shop_id, p_at, v_shift, coalesce(pm.currency, 'USD'), -p_original, 'supplier_payment', s.name
      from suppliers s where s.id = p_supplier;
  end if;
  if (select balance_minor from suppliers where id = p_supplier) <= 0 then
    update goods_received set paid = true where supplier_id = p_supplier and not paid;
  end if;
end;
$$;

drop function pay_supplier(uuid, bigint);

-- p: { supplier_id, method_id, amount_minor (in the method's currency), reference, date }
create function pay_supplier(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_date date := coalesce((p ->> 'date')::date, _today());
  v_reference text := nullif(trim(coalesce(p ->> 'reference', '')), '');
  v_rate numeric;
  v_usd bigint;
  s suppliers;
  pm payment_methods;
begin
  select * into s from suppliers where id = (p ->> 'supplier_id')::uuid and shop_id = m.shop_id for update;
  if not found then raise exception 'Supplier not found'; end if;
  select * into pm from payment_methods where id = (p ->> 'method_id')::uuid and shop_id = m.shop_id and active;
  if not found then raise exception 'Choose how you paid'; end if;
  if coalesce(v_amount, 0) <= 0 then raise exception 'Amount must be more than zero'; end if;
  if v_date > _today() then raise exception 'The payment date cannot be in the future'; end if;
  v_rate := _rate_on(m.shop_id, v_date);
  v_usd := _convert(v_amount, coalesce(pm.currency, 'USD'), 'USD', v_rate);
  if v_usd > s.balance_minor then
    raise exception 'That is more than you owe % (%)', s.name, to_char(s.balance_minor / 100.0, 'FM999999990.00');
  end if;
  perform _supplier_payment(m, s.id, pm, v_amount, v_usd, v_rate, v_reference, _at_on(v_date), null);
  perform _touch(m.shop_id, 'buying', 'cash');
end;
$$;

-- p: { supplier_id, invoice_ref, items: [{product_id, qty, unit_cost_minor}], paid,
--      payment: { method_id, reference } (required when paid) }
create or replace function receive_stock(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_supplier uuid := (p ->> 'supplier_id')::uuid;
  v_paid boolean := coalesce((p ->> 'paid')::boolean, false);
  v_number text;
  v_grn uuid;
  v_total bigint := 0;
  v_old int;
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
$$;

grant execute on function pay_supplier(jsonb) to authenticated;
