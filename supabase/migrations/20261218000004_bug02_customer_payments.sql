-- BUG-02: a customer's debt payment in ZiG was taken off as if it were USD.
-- A payment now records the method's currency, the amount as paid, the rate, the USD value it takes
-- off the debt, the method, the reference, who took it and the shift. Cash also goes into the drawer.

alter table customer_ledger
  add column currency currency_t not null default 'USD',
  add column amount_original_minor bigint,      -- as paid, in `currency`
  add column rate numeric(12, 4),               -- ZiG per 1 USD used to convert
  add column method text,
  add column reference text,
  add column shift_id uuid references shifts (id);
comment on column customer_ledger.amount_minor is 'USD cents: + increases what they owe, - reduces it';

drop function receive_customer_payment(uuid, bigint, text);

-- p: { customer_id, method_id, amount_minor (in the method's currency), reference, record_as_credit }
create function receive_customer_payment(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_reference text := nullif(trim(coalesce(p ->> 'reference', '')), '');
  v_as_credit boolean := coalesce((p ->> 'record_as_credit')::boolean, false);
  v_rate numeric;
  v_usd bigint;
  v_shift uuid;
  c customers;
  pm payment_methods;
begin
  select * into c from customers where id = (p ->> 'customer_id')::uuid and shop_id = m.shop_id for update;
  if not found then raise exception 'Customer not found'; end if;
  select * into pm from payment_methods where id = (p ->> 'method_id')::uuid and shop_id = m.shop_id and active and kind <> 'credit';
  if not found then raise exception 'Choose how they paid'; end if;
  if coalesce(v_amount, 0) <= 0 then raise exception 'Amount must be more than zero'; end if;
  if pm.requires_reference and v_reference is null then raise exception 'Enter the % reference', pm.name; end if;

  v_rate := _current_rate(m.shop_id);
  v_usd := _convert(v_amount, coalesce(pm.currency, 'USD'), 'USD', v_rate);
  if v_usd <= 0 then raise exception 'Amount is too small'; end if;
  if v_usd > c.balance_minor and not v_as_credit then
    raise exception 'That is more than they owe (%). Tick "record the extra as credit" to keep it on their account.',
      to_char(c.balance_minor / 100.0, 'FM999999990.00');
  end if;

  select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id
   order by opened_at desc limit 1;

  update customers set balance_minor = balance_minor - v_usd, last_payment_at = now() where id = c.id;
  insert into customer_ledger (shop_id, customer_id, kind, ref, amount_minor, currency, amount_original_minor, rate, method, reference, shift_id)
  values (m.shop_id, c.id, 'payment', coalesce(v_reference, pm.name), -v_usd, coalesce(pm.currency, 'USD'), v_amount, v_rate, pm.name, v_reference, v_shift);
  if pm.kind = 'cash' then
    insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, v_shift, coalesce(pm.currency, 'USD'), v_amount, 'debt_payment', c.name);
  end if;
  perform _touch(m.shop_id, 'customers', 'cash');
end;
$$;

grant execute on function receive_customer_payment(jsonb) to authenticated;
