-- Phase 2 back-fill. Shops recorded before Phase 2 (and shops imported from the browser-only app)
-- lack the history the Phase 2 fixes rely on. backfill_shop(shop) fills it in, and is safe to run
-- again: each step only adds what is missing.
--   1. expenses: the rate on their date and the USD value (BUG-01)
--   2. stock movements: a unit cost where none was kept (BUG-08)
--   3. sales: the shift they were taken in, and voided payments flagged (BUG-14)
--   4. an opening stock movement for any difference between stock and its movements (BUG-07)
--   5. supplier ledger: purchases and paid-at-receipt payments from goods received, then one
--      "balance brought forward" for whatever the ledger still doesn't explain (BUG-05)
--   6. customer ledger: the same balance brought forward (BUG-02)
--   7. cash movements for cash sales, change, voids and cash expenses (BUG-06)
-- The migration runs it for every shop, then makes the new columns required.

alter table customer_ledger drop constraint customer_ledger_kind_check;
alter table customer_ledger add constraint customer_ledger_kind_check check (kind in ('opening', 'sale', 'payment'));

create function backfill_shop(p_shop uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- 1. Expenses
  update expenses e set rate = _rate_on(e.shop_id, e.date)
   where e.shop_id = p_shop and e.rate is null;
  update expenses e set amount_usd_minor = greatest(1, _convert(e.amount_minor, e.currency, 'USD', e.rate))
   where e.shop_id = p_shop and e.amount_usd_minor is null;

  -- 2. Unit costs: a sale's movement takes the cost on its sale line, anything else the product's average cost
  update stock_movements sm set unit_cost_minor = si.unit_cost_minor
    from sales s join sale_items si on si.sale_id = s.id
   where sm.shop_id = p_shop and sm.unit_cost_minor is null and sm.type in ('sale', 'void')
     and s.shop_id = p_shop and s.number = sm.ref and si.product_id = sm.product_id;
  update stock_movements sm set unit_cost_minor = p.avg_cost_minor
    from products p where p.id = sm.product_id and sm.shop_id = p_shop and sm.unit_cost_minor is null;

  -- 3. Sales: the cashier's shift that was open at the time; payments of voided sales flagged
  update sales s set shift_id = sh.id
    from shifts sh
   where s.shop_id = p_shop and s.shift_id is null and sh.shop_id = p_shop and sh.cashier_id = s.cashier_id
     and s.at >= sh.opened_at and (sh.closed_at is null or s.at <= sh.closed_at);
  update sale_payments sp set voided = (s.status = 'voided')
    from sales s where s.id = sp.sale_id and sp.shop_id = p_shop and sp.voided is distinct from (s.status = 'voided');

  -- 4. Opening stock, dated before the product's first movement
  insert into stock_movements (shop_id, product_id, at, type, qty, unit_cost_minor, ref, created_at, created_by)
  select p.shop_id, p.id, least(p.created_at, coalesce(x.first_at, p.created_at)) - interval '1 second', 'opening',
         p.stock - coalesce(x.total, 0), p.avg_cost_minor, 'Opening stock', now(), null
    from products p
    left join lateral (select sum(qty) total, min(at) first_at from stock_movements where product_id = p.id) x on true
   where p.shop_id = p_shop and p.stock <> coalesce(x.total, 0);

  -- 5. Supplier ledger from goods received, then a balance brought forward
  insert into supplier_ledger (shop_id, supplier_id, at, kind, ref, amount_minor, currency, amount_original_minor, rate, goods_received_id, created_at, created_by)
  select g.shop_id, g.supplier_id, g.at, 'purchase', g.number || coalesce(' · ' || nullif(g.invoice_ref, ''), ''), g.total_minor,
         'USD', g.total_minor, 1, g.id, now(), null
    from goods_received g
   where g.shop_id = p_shop and not exists (select 1 from supplier_ledger l where l.goods_received_id = g.id and l.kind = 'purchase');
  insert into supplier_ledger (shop_id, supplier_id, at, kind, ref, amount_minor, currency, amount_original_minor, rate, method, goods_received_id, created_at, created_by)
  select g.shop_id, g.supplier_id, g.at, 'payment', 'Paid on receipt (' || g.number || ')', -g.total_minor,
         'USD', g.total_minor, 1, 'Not recorded', g.id, now(), null
    from goods_received g
   where g.shop_id = p_shop and g.paid and not exists (select 1 from supplier_ledger l where l.goods_received_id = g.id and l.kind = 'payment');
  insert into supplier_ledger (shop_id, supplier_id, at, kind, ref, amount_minor, created_at, created_by)
  select s.shop_id, s.id, least(s.created_at, coalesce(x.first_at, s.created_at)) - interval '1 second', 'opening',
         'Balance brought forward', s.balance_minor - coalesce(x.total, 0), now(), null
    from suppliers s
    left join lateral (select sum(amount_minor) total, min(at) first_at from supplier_ledger where supplier_id = s.id) x on true
   where s.shop_id = p_shop and s.balance_minor <> coalesce(x.total, 0);

  -- 6. Customer ledger balance brought forward
  insert into customer_ledger (shop_id, customer_id, at, kind, ref, amount_minor, created_at, created_by)
  select c.shop_id, c.id, least(c.created_at, coalesce(x.first_at, c.created_at)) - interval '1 second', 'opening',
         'Balance brought forward', c.balance_minor - coalesce(x.total, 0), now(), null
    from customers c
    left join lateral (select sum(amount_minor) total, min(at) first_at from customer_ledger where customer_id = c.id) x on true
   where c.shop_id = p_shop and c.balance_minor <> coalesce(x.total, 0);

  -- 7. Cash movements (only where the sale or expense has none of that kind yet)
  insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref, created_at, created_by)
  select s.shop_id, s.at, s.shift_id, sp.currency, sp.amount_minor, 'sale', s.number, now(), null
    from sales s join sale_payments sp on sp.sale_id = s.id
   where s.shop_id = p_shop and sp.kind = 'cash'
     and not exists (select 1 from cash_movements c where c.shop_id = p_shop and c.kind = 'sale' and c.ref = s.number);
  insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref, created_at, created_by)
  select s.shop_id, s.at, s.shift_id, s.change_currency, -s.change_minor, 'change', s.number, now(), null
    from sales s
   where s.shop_id = p_shop and s.change_minor > 0
     and not exists (select 1 from cash_movements c where c.shop_id = p_shop and c.kind = 'change' and c.ref = s.number);
  -- A voided sale gives back its cash and takes back its change, at the time it was voided
  insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref, created_at, created_by)
  select s.shop_id, coalesce(s.voided_at, s.at), s.shift_id, c.currency, -c.amount_minor, 'void', s.number, now(), null
    from sales s join cash_movements c on c.shop_id = p_shop and c.ref = s.number and c.kind in ('sale', 'change')
   where s.shop_id = p_shop and s.status = 'voided'
     and not exists (select 1 from cash_movements v where v.shop_id = p_shop and v.kind = 'void' and v.ref = s.number);
  insert into cash_movements (shop_id, at, currency, amount_minor, kind, ref, created_at, created_by)
  select e.shop_id, _at_on(e.date), e.currency, -e.amount_minor, 'expense', e.number, now(), null
    from expenses e join payment_methods pm on pm.shop_id = e.shop_id and pm.name = e.method and pm.kind = 'cash'
   where e.shop_id = p_shop and e.date <= _today()
     and not exists (select 1 from cash_movements c where c.shop_id = p_shop and c.kind = 'expense' and c.ref = e.number);
  insert into cash_movements (shop_id, at, currency, amount_minor, kind, ref, created_at, created_by)
  select e.shop_id, now(), c.currency, -c.amount_minor, 'expense', 'Cancelled ' || e.number, now(), null
    from expenses e join cash_movements c on c.shop_id = p_shop and c.kind = 'expense' and c.ref = e.number
   where e.shop_id = p_shop and e.status = 'voided'
     and not exists (select 1 from cash_movements v where v.shop_id = p_shop and v.kind = 'expense' and v.ref = 'Cancelled ' || e.number);

  perform _touch(p_shop, 'expenses', 'stock', 'products', 'sales', 'buying', 'customers', 'cash');
end;
$$;
grant execute on function backfill_shop(uuid) to service_role;

do $$
declare r record;
begin
  for r in select id from shops loop perform backfill_shop(r.id); end loop;
end;
$$;

alter table expenses alter column rate set not null, alter column amount_usd_minor set not null;
alter table stock_movements alter column unit_cost_minor set not null;
