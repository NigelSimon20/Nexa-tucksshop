-- BUG-27: the expense form had a photo field that did nothing.
--
-- Receipt photos now go to a private Storage bucket, one per expense, at
-- <shop_id>/<expense_id>.jpg. Only owners and managers of that shop can upload or read them (Storage
-- policies below). The app saves the expense first (record_expense now returns its id), uploads the
-- photo, then calls attach_expense_photo, which checks the file is really there.

alter table expenses add column attachment_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expense-photos', 'expense-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- <shop>/<expense>.jpg for an expense of the caller's shop, caller an owner or manager.
create function _expense_photo_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager()
     and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
     and split_part(p_name, '/', 1) = my_shop_id()::text
     and exists (select 1 from expenses e where e.shop_id = my_shop_id() and e.id::text = split_part(split_part(p_name, '/', 2), '.', 1))
$$;
grant execute on function _expense_photo_ok(text) to authenticated;

create policy expense_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'expense-photos' and split_part(name, '/', 1) = my_shop_id()::text and is_manager());
create policy expense_photos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'expense-photos' and _expense_photo_ok(name));
create policy expense_photos_replace on storage.objects for update to authenticated
  using (bucket_id = 'expense-photos' and _expense_photo_ok(name))
  with check (bucket_id = 'expense-photos' and _expense_photo_ok(name));

drop function record_expense(jsonb);

-- As in the BUG-10 migration, now returning the new expense's id.
create function record_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_date date := (p ->> 'date')::date;
  v_currency currency_t := (p ->> 'currency')::currency_t;
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_id uuid;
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
          v_rate, greatest(1, _convert(v_amount, v_currency, 'USD', v_rate)))
  returning id into v_id;
  if pm.kind = 'cash' then
    select id into v_shift from shifts where shop_id = m.shop_id and status = 'open' and cashier_id = m.user_id
     order by opened_at desc limit 1;
    insert into cash_movements (shop_id, at, shift_id, currency, amount_minor, kind, ref)
    values (m.shop_id, _at_on(v_date), v_shift, v_currency, -v_amount, 'expense', v_number);
  end if;
  perform _touch(m.shop_id, 'expenses', 'cash');
  return v_id;
end;
$$;

create function attach_expense_photo(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  v_path text := m.shop_id::text || '/' || p_id::text || '.jpg';
begin
  if not exists (select 1 from expenses where id = p_id and shop_id = m.shop_id) then raise exception 'Expense not found'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'expense-photos' and name = v_path) then
    raise exception 'The photo did not upload. Try again.';
  end if;
  update expenses set attachment_path = v_path where id = p_id;
  perform _touch(m.shop_id, 'expenses');
end;
$$;

grant execute on function record_expense(jsonb), attach_expense_photo(uuid) to authenticated;
