-- Round 2, Phase 6.5: debt collection.
--
-- How old a debt is: payments and returns clear the oldest charges first, so what is still unpaid
-- is the newest charges. _customer_debt(customer, days) gives the oldest unpaid charge and how
-- much of the balance is older than that many days. overdue_debts(days) lists the customers with
-- such debt (owners and managers). weekly_debt_notice() leaves owners and managers one
-- "Debts over 30 days" notification a week, made the first time an owner or manager opens the
-- app that week. settings.creditBlockDays (0 = off): no new credit for a customer with debt older
-- than that, except by the owner. save_settings also learns the settings of Phase 6.6 and 6.8.

create function _customer_debt(p_customer uuid, p_days int)
returns table (oldest_unpaid_at timestamptz, overdue_minor bigint)
language sql stable security definer set search_path = public as $$
  with credits as (
    select coalesce(-sum(amount_minor) filter (where amount_minor < 0), 0) as total from customer_ledger where customer_id = p_customer
  ), charges as (
    select at, amount_minor, sum(amount_minor) over (order by at, id) as cum
      from customer_ledger where customer_id = p_customer and amount_minor > 0
  ), unpaid as (
    select at, least(amount_minor, greatest(0, cum - (select total from credits))) as left_minor from charges
  )
  select min(at) filter (where left_minor > 0),
         coalesce(sum(left_minor) filter (where left_minor > 0 and at < now() - make_interval(days => greatest(0, p_days))), 0)::bigint
    from unpaid
$$;

create function overdue_debts(p_days int default 30)
returns table (customer_id uuid, name text, phone text, balance_minor bigint, overdue_minor bigint, oldest_unpaid_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
begin
  return query
    select c.id, c.name, c.phone, c.balance_minor, d.overdue_minor, d.oldest_unpaid_at
      from customers c cross join lateral _customer_debt(c.id, p_days) d
     where c.shop_id = m.shop_id and c.balance_minor > 0 and d.overdue_minor > 0
     order by d.overdue_minor desc, c.name;
end;
$$;

create function weekly_debt_notice() returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_week timestamptz := (date_trunc('week', now() at time zone 'Africa/Harare')) at time zone 'Africa/Harare';
  v_n int;
  v_total bigint;
  v_names text;
begin
  if exists (select 1 from notifications where shop_id = m.shop_id and kind = 'credit' and title = 'Debts over 30 days' and at >= v_week) then
    return;
  end if;
  select count(*), coalesce(sum(overdue_minor), 0),
         string_agg(name || ' ' || _money_text('USD', overdue_minor), ', ' order by overdue_minor desc)
    into v_n, v_total, v_names
    from (select c.name, d.overdue_minor from customers c cross join lateral _customer_debt(c.id, 30) d
           where c.shop_id = m.shop_id and c.balance_minor > 0 and d.overdue_minor > 0
           order by d.overdue_minor desc limit 5) x;
  if v_n = 0 then return; end if;
  select count(*), coalesce(sum(d.overdue_minor), 0) into v_n, v_total
    from customers c cross join lateral _customer_debt(c.id, 30) d
   where c.shop_id = m.shop_id and c.balance_minor > 0 and d.overdue_minor > 0;
  insert into notifications (shop_id, kind, title, body, href)
  values (m.shop_id, 'credit', 'Debts over 30 days',
          v_n || ' customer(s) owe ' || _money_text('USD', v_total) || ' from more than 30 days ago: ' || v_names || '. Send reminders from Customers.',
          '/customers?overdue=1');
  perform _touch(m.shop_id, 'notifications');
end;
$$;

revoke execute on function _customer_debt(uuid, int) from public, anon, authenticated;
revoke execute on function overdue_debts(int), weekly_debt_notice() from public, anon;
grant execute on function overdue_debts(int), weekly_debt_notice() to authenticated;

create or replace function save_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner');
  v jsonb := '{}';
begin
  if p ? 'receiptWidth' then v := v || jsonb_build_object('receiptWidth', case when p ->> 'receiptWidth' = '80' then '80' else '58' end); end if;
  if p ? 'maxDiscountPct' then v := v || jsonb_build_object('maxDiscountPct', greatest(0, least(100, coalesce((p ->> 'maxDiscountPct')::numeric, 0)))); end if;
  if p ? 'requireShift' then v := v || jsonb_build_object('requireShift', coalesce((p ->> 'requireShift')::boolean, false)); end if;
  if p ? 'receiptFooter' then v := v || jsonb_build_object('receiptFooter', coalesce(p ->> 'receiptFooter', '')); end if;
  if p ? 'vatRegistered' then v := v || jsonb_build_object('vatRegistered', coalesce((p ->> 'vatRegistered')::boolean, false)); end if;
  if p ? 'tin' then v := v || jsonb_build_object('tin', coalesce(p ->> 'tin', '')); end if;
  if p ? 'countsNeedOtherApprover' then
    v := v || jsonb_build_object('countsNeedOtherApprover', (p ->> 'countsNeedOtherApprover')::boolean);
  end if;
  if p ? 'trainingMode' then v := v || jsonb_build_object('trainingMode', coalesce((p ->> 'trainingMode')::boolean, false)); end if;
  if p ? 'drawerLimitUsd' then v := v || jsonb_build_object('drawerLimitUsd', greatest(0, coalesce((p ->> 'drawerLimitUsd')::bigint, 0))); end if;
  if p ? 'drawerLimitZwg' then v := v || jsonb_build_object('drawerLimitZwg', greatest(0, coalesce((p ->> 'drawerLimitZwg')::bigint, 0))); end if;
  if p ? 'ownerWhatsApp' then
    if coalesce(p ->> 'ownerWhatsApp', '') !~ '^[0-9+ ()-]{0,20}$' then
      raise exception 'Enter the WhatsApp number like 0772 123 456';
    end if;
    v := v || jsonb_build_object('ownerWhatsApp', trim(coalesce(p ->> 'ownerWhatsApp', '')));
  end if;
  if p ? 'shiftDifferenceWhatsApp' then v := v || jsonb_build_object('shiftDifferenceWhatsApp', coalesce((p ->> 'shiftDifferenceWhatsApp')::boolean, false)); end if;
  -- Phase 6.5, 6.6, 6.8
  if p ? 'creditBlockDays' then v := v || jsonb_build_object('creditBlockDays', greatest(0, least(365, coalesce((p ->> 'creditBlockDays')::int, 0)))); end if;
  if p ? 'receiptDelivery' then
    v := v || jsonb_build_object('receiptDelivery', case when p ->> 'receiptDelivery' in ('print', 'whatsapp', 'both') then p ->> 'receiptDelivery' else 'print' end);
  end if;
  if p ? 'alertOnVoid' then v := v || jsonb_build_object('alertOnVoid', coalesce((p ->> 'alertOnVoid')::boolean, false)); end if;
  if p ? 'alertOnBigDiscount' then v := v || jsonb_build_object('alertOnBigDiscount', coalesce((p ->> 'alertOnBigDiscount')::boolean, false)); end if;
  update shops set settings = settings || v where id = m.shop_id;
  perform _touch(m.shop_id, 'shop');
end;
$$;

CREATE OR REPLACE FUNCTION public.complete_sale(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  create temp table if not exists _lines (line int, product_id uuid, name text, qty numeric, price bigint, cost numeric) on commit drop;
  truncate _lines;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'qty')::numeric as qty, ord
             from jsonb_array_elements(p -> 'lines') with ordinality as a(e, ord) loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id for update;
    if not found then raise exception 'A product in the cart no longer exists'; end if;
    perform _check_qty(prod, r.qty);
    insert into _lines values (r.ord, prod.id, prod.name, r.qty, _unit_price(prod, r.qty), prod.avg_cost_minor);
    v_subtotal := v_subtotal + round(r.qty * _unit_price(prod, r.qty));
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
    -- Phase 6.5: optional credit block for old debts. The owner may still decide to give credit.
    if coalesce((v_settings ->> 'creditBlockDays')::int, 0) > 0 and m.role <> 'owner' then
      select overdue_minor into v_v from _customer_debt(cust.id, (v_settings ->> 'creditBlockDays')::int);
      if coalesce(v_v, 0) > 0 then
        raise exception '% has % unpaid for more than % days. Take a payment before giving more credit.',
          cust.name, _money_text('USD', v_v), (v_settings ->> 'creditBlockDays')::int using hint = 'credit_blocked';
      end if;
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
$function$;
