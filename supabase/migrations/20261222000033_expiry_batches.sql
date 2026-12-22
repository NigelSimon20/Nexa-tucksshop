-- Round 2, Phase 6.4: expiry dates per batch.
--
-- Each goods received line can carry an expiry date. The shop doesn't record which batch each
-- sale took, so what is still on the shelf is worked out the usual way: the oldest stock goes
-- first, so the stock on hand is the most recent deliveries (newest first, until the stock is
-- used up). expiring_soon(days) lists the batches still on the shelf that expire within that many
-- days (or already have), soonest first. Any member may read it: the till shows "sell first".

alter table goods_received_lines add column expiry_date date;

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
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::numeric as qty, (e ->> 'unit_cost_minor')::numeric as cost,
                  nullif(e ->> 'expiry_date', '')::date as expiry
             from jsonb_array_elements(p -> 'items') e loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'Product not found'; end if;
    if r.expiry is not null and r.expiry < _today() then raise exception '%: that expiry date has already passed', prod.name; end if;
    -- Weighted-average cost: (old qty × old cost + new qty × new cost) / total qty, to hundredths of a cent
    v_old := greatest(0, prod.stock);
    update products set
      avg_cost_minor = round(case when v_old + r.qty > 0 then (v_old * prod.avg_cost_minor + r.qty * r.cost) / (v_old + r.qty) else r.cost end, 2),
      stock = stock + r.qty
    where id = prod.id;
    insert into goods_received_lines (shop_id, goods_received_id, product_id, qty, unit_cost_minor, expiry_date)
    values (m.shop_id, v_grn, prod.id, r.qty, r.cost, r.expiry);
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

create function _batches_on_shelf(p_shop uuid)
returns table (product_id uuid, goods_received_id uuid, expiry_date date, qty numeric)
language sql stable security definer set search_path = public as $$
  with lines as (
    select l.product_id, l.goods_received_id, l.expiry_date, l.qty,
           sum(l.qty) over (partition by l.product_id order by g.at desc, l.id desc) as newer_and_this
      from goods_received_lines l join goods_received g on g.id = l.goods_received_id
     where l.shop_id = p_shop and l.qty > 0
  )
  select x.product_id, x.goods_received_id, x.expiry_date,
         least(x.qty, greatest(0, p.stock - (x.newer_and_this - x.qty))) as qty
    from lines x join products p on p.id = x.product_id
   where least(x.qty, greatest(0, p.stock - (x.newer_and_this - x.qty))) > 0
$$;

create function expiring_soon(p_days int default 7)
returns table (product_id uuid, name text, expiry_date date, qty numeric, days_left int, grn text)
language plpgsql stable security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
begin
  return query
    select b.product_id, p.name, b.expiry_date, trim_scale(b.qty), (b.expiry_date - _today())::int, g.number
      from _batches_on_shelf(m.shop_id) b
      join products p on p.id = b.product_id
      join goods_received g on g.id = b.goods_received_id
     where b.expiry_date is not null and b.expiry_date <= _today() + greatest(0, coalesce(p_days, 7)) and p.active
     order by b.expiry_date, p.name;
end;
$$;

revoke execute on function _batches_on_shelf(uuid) from public, anon, authenticated;
revoke execute on function expiring_soon(int) from public, anon;
grant execute on function expiring_soon(int) to authenticated;
