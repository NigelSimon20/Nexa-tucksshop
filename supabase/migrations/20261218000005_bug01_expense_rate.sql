-- BUG-01: past ZiG expenses changed value whenever the rate changed, because reports converted
-- them at today's rate. An expense now stores the rate in force on its date and its USD value,
-- worked out once when it is saved. Reports add up the stored USD and never convert again.
-- Existing rows are back-filled by backfill_shop() (the _backfill migration).

alter table expenses
  add column rate numeric(12, 4) check (rate > 0),
  add column amount_usd_minor bigint check (amount_usd_minor > 0);

-- The rate in force on a Harare calendar date: the last one set before that day ended. A date
-- before the shop's first rate uses the first rate.
create function _rate_on(p_shop uuid, p_date date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select rate from rates where shop_id = p_shop and at < ((p_date + 1)::timestamp at time zone 'Africa/Harare') order by at desc limit 1),
    (select rate from rates where shop_id = p_shop order by at limit 1),
    1)
$$;

-- p: { date, category, description, currency, amount_minor, method, reference }
create or replace function record_expense(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_date date := (p ->> 'date')::date;
  v_currency currency_t := (p ->> 'currency')::currency_t;
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_rate numeric;
begin
  if coalesce(v_amount, 0) <= 0 then raise exception 'Amount must be more than zero'; end if;
  if v_date is null then raise exception 'Enter the date'; end if;
  v_rate := _rate_on(m.shop_id, v_date);
  insert into expenses (shop_id, number, date, category, description, currency, amount_minor, method, reference, rate, amount_usd_minor)
  values (m.shop_id, _next_number(m.shop_id, 'expense', 'EX'), v_date, p ->> 'category',
          coalesce(p ->> 'description', ''), v_currency, v_amount, p ->> 'method', nullif(p ->> 'reference', ''),
          v_rate, greatest(1, _convert(v_amount, v_currency, 'USD', v_rate)));
  perform _touch(m.shop_id, 'expenses');
end;
$$;
