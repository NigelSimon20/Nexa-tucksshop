-- BUG-06: cash on hand was worked out from sales and expenses only, so debt collected in cash (and
-- supplier payments) never reached it. Cash on hand is now the sum of cash_movements per currency;
-- every write that moves cash adds one (sales, change, voids, debt payments, supplier payments, and
-- from here cash expenses and their cancellation). Existing cash expenses and sales get their
-- movements in backfill_shop() (later migration).

-- p: { date, category, description, currency, amount_minor, method, reference }
create or replace function record_expense(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_date date := (p ->> 'date')::date;
  v_currency currency_t := (p ->> 'currency')::currency_t;
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_number text;
  v_rate numeric;
  v_shift uuid;
  pm payment_methods;
begin
  if coalesce(v_amount, 0) <= 0 then raise exception 'Amount must be more than zero'; end if;
  if v_date is null then raise exception 'Enter the date'; end if;
  select * into pm from payment_methods where shop_id = m.shop_id and name = p ->> 'method';
  v_rate := _rate_on(m.shop_id, v_date);
  v_number := _next_number(m.shop_id, 'expense', 'EX');
  insert into expenses (shop_id, number, date, category, description, currency, amount_minor, method, reference, rate, amount_usd_minor)
  values (m.shop_id, v_number, v_date, p ->> 'category',
          coalesce(p ->> 'description', ''), v_currency, v_amount, p ->> 'method', nullif(p ->> 'reference', ''),
          v_rate, greatest(1, _convert(v_amount, v_currency, 'USD', v_rate)));
  if pm.kind = 'cash' then
    select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id
     order by opened_at desc limit 1;
    insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, _at_on(v_date), v_shift, v_currency, -v_amount, 'expense', v_number);
  end if;
  perform _touch(m.shop_id, 'expenses', 'cash');
end;
$$;

create or replace function void_expense(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  e expenses;
begin
  select * into e from expenses where id = p_id and shop_id = m.shop_id for update;
  if not found or e.status <> 'recorded' then raise exception 'Expense not found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why it is being cancelled'; end if;
  update expenses set status = 'voided', void_reason = trim(p_reason) where id = e.id;
  -- Put back whatever cash it took out of the drawer.
  insert into cash_movements (shop_id, shift_id, currency, amount_minor, kind, ref)
  select m.shop_id, shift_id, currency, -amount_minor, 'expense', 'Cancelled ' || e.number
    from cash_movements where shop_id = m.shop_id and kind = 'expense' and ref = e.number;
  perform _touch(m.shop_id, 'expenses', 'cash');
end;
$$;

-- A cashier may read the cash movements of their own shifts, so the till can show what the drawer
-- should hold. Managers already read all of them.
create policy own_shift on cash_movements for select to authenticated
  using (shop_id = my_shop_id() and shift_id in (select id from shifts where cashier_id = auth.uid()));
