-- BUG-25: a stock take changed stock the moment it was saved, and whoever counted saw the system
-- quantities (so a count could be "adjusted" to match).
--
-- Now a stock take is submitted, then approved:
-- * Anyone in the shop may count. What they send is only the counted quantities; the database
--   records the system quantity at that moment as `expected`, and cashiers cannot read it.
-- * Nothing moves until an owner or manager approves. Approval posts each difference
--   (counted − expected at the time of the count) as a 'count' movement at the product's cost then,
--   so sales between the count and the approval are not undone.
-- * A rejected stock take changes nothing and keeps the reason.

alter table stock_takes
  add column status text not null default 'approved' check (status in ('submitted', 'approved', 'rejected')),
  add column decided_by uuid references auth.users (id),
  add column decided_at timestamptz,
  add column decision_note text;
alter table stock_takes alter column status set default 'submitted';
alter table notifications drop constraint notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('low_stock', 'out_of_stock', 'credit', 'subscription', 'shift', 'approval'));
comment on column stock_takes.status is 'submitted: counted, nothing posted yet; approved: differences posted; rejected';

-- Cashiers see the stock takes they submitted (not the lines: those hold the system quantities).
create policy own_submissions on stock_takes for select to authenticated
  using (shop_id = my_shop_id() and created_by = auth.uid());

drop function record_stock_take(jsonb);

-- p_lines: [{product_id, counted}]. Returns the stock take's id.
create function submit_stock_take(p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager', 'cashier');
  v_take uuid;
  v_number text;
  r record;
  prod products;
begin
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Count at least one product'; end if;
  v_number := _next_number(m.shop_id, 'stockTake', 'ST');
  insert into stock_takes (shop_id, number) values (m.shop_id, v_number) returning id into v_take;
  for r in select (e ->> 'product_id')::uuid as product_id, (e ->> 'counted')::int as counted from jsonb_array_elements(p_lines) e loop
    if r.counted is null or r.counted < 0 then raise exception 'Counts must be 0 or more'; end if;
    select * into prod from products where id = r.product_id and shop_id = m.shop_id;
    if not found then raise exception 'Product not found'; end if;
    if exists (select 1 from stock_take_lines where stock_take_id = v_take and product_id = prod.id) then
      raise exception '% is counted twice', prod.name;
    end if;
    insert into stock_take_lines (shop_id, stock_take_id, product_id, expected, counted)
    values (m.shop_id, v_take, prod.id, prod.stock, r.counted);
  end loop;
  insert into notifications (shop_id, kind, title, body, href)
  values (m.shop_id, 'approval', 'Stock take ' || v_number || ' to approve', m.full_name || ' submitted a stock count.', '/stock');
  perform _touch(m.shop_id, 'stock', 'notifications');
  return v_take;
end;
$$;

create function approve_stock_take(p_id uuid, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  m memberships := _member('owner', 'manager');
  t stock_takes;
  r record;
  prod products;
begin
  select * into t from stock_takes where id = p_id and shop_id = m.shop_id for update;
  if not found or t.status <> 'submitted' then raise exception 'Stock take not found'; end if;
  if not p_ok and coalesce(trim(p_note), '') = '' then raise exception 'Say why the count is rejected'; end if;
  if p_ok then
    for r in select * from stock_take_lines where stock_take_id = t.id and counted <> expected loop
      update products set stock = stock + (r.counted - r.expected) where id = r.product_id returning * into prod;
      insert into stock_movements (shop_id, product_id, type, qty, unit_cost_minor, ref)
      values (m.shop_id, r.product_id, 'count', r.counted - r.expected, prod.avg_cost_minor, t.number);
      perform _stock_alert(m.shop_id, prod, now());
    end loop;
  end if;
  update stock_takes set status = case when p_ok then 'approved' else 'rejected' end,
         decided_by = m.user_id, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = t.id;
  perform _touch(m.shop_id, 'products', 'stock', 'notifications');
end;
$$;

grant execute on function submit_stock_take(jsonb), approve_stock_take(uuid, boolean, text) to authenticated;
