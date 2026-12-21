-- BUG-19/31: sale counts exclude voided sales everywhere. The console's "Sales (30d)" counted voided
-- sales too; it now counts completed sales and reports voided ones separately ("34 · 1 voided").
-- "Last sale" is the last completed sale.

drop function platform_shops();

create function platform_shops() returns table (
  id uuid, name text, code text, phone text, subscription_status text, trial_ends_at date,
  users bigint, products bigint, sales_30d bigint, voided_30d bigint, last_sale_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select s.id, s.name, s.code, s.phone, s.subscription_status, s.trial_ends_at,
         (select count(*) from memberships x where x.shop_id = s.id and x.status = 'active'),
         (select count(*) from products x where x.shop_id = s.id and x.active),
         (select count(*) from sales x where x.shop_id = s.id and x.status = 'completed' and x.at > now() - interval '30 days'),
         (select count(*) from sales x where x.shop_id = s.id and x.status = 'voided' and x.at > now() - interval '30 days'),
         (select max(x.at) from sales x where x.shop_id = s.id and x.status = 'completed'),
         s.created_at
    from shops s
   order by s.created_at desc;
end;
$$;

revoke execute on function platform_shops() from public, anon;
grant execute on function platform_shops() to authenticated, service_role;
