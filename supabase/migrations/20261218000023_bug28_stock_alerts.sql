-- BUG-28: stock alerts follow the stock. Before, an alert was added only by a sale or a stock take,
-- once per sale, and never went away: receiving goods, a return, an adjustment or a raised reorder level
-- left stale "running low" alerts, and every sale below the level added another copy.
--
-- Now a trigger on products keeps at most one open alert per product:
--   stock <= reorder level  -> the open alert is created, or updated to the current figures
--                              (marked unread again if it turns from low to out of stock)
--   stock >  reorder level  -> the open alert is resolved (resolved_at set, marked read)
-- It runs on every change to stock or reorder_at, whichever function or screen made it.

alter table notifications
  add column product_id uuid references products (id) on delete cascade,
  add column resolved_at timestamptz;

create unique index notifications_one_open_stock_alert on notifications (product_id)
  where product_id is not null and resolved_at is null;

create function _stock_alert_sync(p products) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_kind text := case when p.stock <= 0 then 'out_of_stock' else 'low_stock' end;
  v_title text := case when p.stock <= 0 then p.name || ' is out of stock' else p.name || ' is running low' end;
  v_body text := greatest(0, p.stock) || ' left (reorder at ' || p.reorder_at || ').';
  v_open notifications;
begin
  select * into v_open from notifications where product_id = p.id and resolved_at is null;
  if p.active and p.stock <= p.reorder_at then
    if v_open.id is null then
      insert into notifications (shop_id, kind, title, body, href, product_id)
      values (p.shop_id, v_kind, v_title, v_body, '/stock', p.id);
    elsif v_open.kind <> v_kind or v_open.body <> v_body or v_open.title <> v_title then
      update notifications
         set kind = v_kind, title = v_title, body = v_body,
             -- Getting worse (low -> out) needs to be seen again; a figure changing does not.
             read = case when v_open.kind = 'low_stock' and v_kind = 'out_of_stock' then false else read end,
             at = case when v_open.kind = 'low_stock' and v_kind = 'out_of_stock' then now() else at end
       where id = v_open.id;
    else
      return;
    end if;
  elsif v_open.id is not null then
    update notifications set resolved_at = now(), read = true where id = v_open.id;
  else
    return;
  end if;
  perform _touch(p.shop_id, 'notifications');
end;
$$;

create function _products_stock_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _stock_alert_sync(new);
  return null;
end;
$$;

create trigger products_stock_alert
  after insert or update of stock, reorder_at, active, name on products
  for each row execute function _products_stock_alert();

-- The old per-call alert now does nothing: the trigger has already run for the same change.
create or replace function _stock_alert(p_shop uuid, p products, p_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  null;
end;
$$;

-- Existing alerts: tie them to their product, keep only the newest open one per product that is still
-- at or below its level (with current figures), and resolve the rest.
update notifications n set product_id = p.id
  from products p
 where n.shop_id = p.shop_id and n.kind in ('low_stock', 'out_of_stock')
   and n.title in (p.name || ' is out of stock', p.name || ' is running low');

with keep as (
  select distinct on (n.product_id) n.id
    from notifications n join products p on p.id = n.product_id
   where p.active and p.stock <= p.reorder_at
   order by n.product_id, n.at desc
)
update notifications set resolved_at = now(), read = true
 where kind in ('low_stock', 'out_of_stock') and resolved_at is null and id not in (select id from keep);

-- Every product at or below its level gets its alert brought up to date (or created).
select _stock_alert_sync(p) from products p where p.stock <= p.reorder_at;

revoke execute on function _stock_alert_sync(products), _products_stock_alert() from public, anon, authenticated;
