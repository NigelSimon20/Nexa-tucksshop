-- BUG-10: an expense could be dated in the future, and its cash came out of the drawer at once.
-- Dates after today (Africa/Harare) are refused. The cash movement is dated on the expense date
-- (_at_on, since BUG-06), so a back-dated expense reduces cash from that day only.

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
  if v_date > _today() then raise exception 'The date can''t be after today'; end if;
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
