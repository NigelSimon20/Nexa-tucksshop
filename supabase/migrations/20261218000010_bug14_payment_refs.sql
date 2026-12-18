-- BUG-14: a mobile money or card reference could be used for two sales by changing its case or
-- adding spaces ("abc123" after "ABC123"). References are now normalised (trimmed, upper case, no
-- spaces) and a unique index allows each one once per shop and method, among payments that are not
-- voided: voiding a sale frees its references.

create function _norm_ref(p text) returns text
language sql immutable as $$ select nullif(upper(regexp_replace(coalesce(p, ''), '\s+', '', 'g')), '') $$;

alter table sale_payments
  add column normalised_ref text generated always as (_norm_ref(reference)) stored,
  add column voided boolean not null default false;

update sale_payments sp set voided = true from sales s where s.id = sp.sale_id and s.status = 'voided';

-- Voiding a sale marks its payments voided, whichever function voids it.
create function _sale_payments_voided() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update sale_payments set voided = (new.status = 'voided') where sale_id = new.id;
  return new;
end;
$$;
create trigger sales_voided after update of status on sales
  for each row when (old.status is distinct from new.status) execute function _sale_payments_voided();

-- Existing duplicates would stop the index being built: say which, so they can be looked at.
do $$
declare d text;
begin
  select string_agg(format('%s (%s sales)', normalised_ref, n), ', ') into d from (
    select normalised_ref, count(*) n from sale_payments
     where normalised_ref is not null and not voided group by shop_id, method_id, normalised_ref having count(*) > 1) x;
  if d is not null then
    raise exception 'Payment references used more than once: %. Void the wrong sale or correct the reference, then run this migration again.', d;
  end if;
end;
$$;

drop index if exists sale_payments_ref;
create unique index sale_payments_ref_once on sale_payments (shop_id, method_id, normalised_ref)
  where normalised_ref is not null and not voided;

-- p: { client_tx_id, lines: [{product_id, qty}], customer_id, discount_minor,
--      payments: [{method_id, amount_minor, reference}], change_currency, allow_credit }
create or replace function complete_sale(p jsonb) returns jsonb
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
$$;
