-- Nexa Tuck Shop: who may read what.
--
-- Rules:
-- * Clients (anon, authenticated) never insert, update or delete a table. Every write is a
--   security-definer function in the _rpc migration that checks the caller's role and runs in one
--   transaction.
-- * Reads are limited by Row Level Security to the caller's own shop, and by role:
--     cashier: till data, own sales and shifts, customers, notifications
--     manager: everything in the shop except owner settings and the subscription
--     owner:   everything in the shop
--     platform admin (Infinity Nexa, signed in with a second factor): shops and subscription payments
-- * Costs are hidden from cashiers: products and sale_items are read through views that blank the
--   cost columns for them; the base tables are not readable by clients at all.

-- ---------- Membership helpers (used by policies, views and functions) ----------

create function my_membership() returns memberships
language sql stable security definer set search_path = public as $$
  select * from memberships where user_id = auth.uid() and status = 'active'
$$;

create function my_shop_id() returns uuid
language sql stable security definer set search_path = public as $$
  select shop_id from memberships where user_id = auth.uid() and status = 'active'
$$;

create function my_role() returns role_t
language sql stable security definer set search_path = public as $$
  select role from memberships where user_id = auth.uid() and status = 'active'
$$;

create function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('owner', 'manager'), false)
$$;

create function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'owner', false)
$$;

-- Platform admins must have signed in with their second factor (AAL2).
create function is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;

-- ---------- Grants ----------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;
revoke execute on all functions in schema public from anon, authenticated, public;

grant execute on function my_membership(), my_shop_id(), my_role(), is_manager(), is_owner(), is_platform_admin() to authenticated;

grant select on
  shops, memberships, platform_admins, payment_methods, product_price_history, customers, customer_ledger,
  suppliers, supplier_ledger, goods_received, goods_received_lines, shifts, sales, sale_payments,
  stock_movements, cash_movements, expenses, rates, adjustments, stock_takes, stock_take_lines,
  held_carts, notifications, subscription_payments, audit_log, shop_changes
to authenticated;
-- Not granted: products, sale_items (read through the views below), counters, login_attempts.

-- ---------- Row Level Security ----------

alter table shops enable row level security;
alter table memberships enable row level security;
alter table platform_admins enable row level security;
alter table login_attempts enable row level security;
alter table counters enable row level security;
alter table payment_methods enable row level security;
alter table products enable row level security;
alter table product_price_history enable row level security;
alter table customers enable row level security;
alter table customer_ledger enable row level security;
alter table suppliers enable row level security;
alter table supplier_ledger enable row level security;
alter table goods_received enable row level security;
alter table goods_received_lines enable row level security;
alter table shifts enable row level security;
alter table sales enable row level security;
alter table sale_items enable row level security;
alter table sale_payments enable row level security;
alter table stock_movements enable row level security;
alter table cash_movements enable row level security;
alter table expenses enable row level security;
alter table rates enable row level security;
alter table adjustments enable row level security;
alter table stock_takes enable row level security;
alter table stock_take_lines enable row level security;
alter table held_carts enable row level security;
alter table notifications enable row level security;
alter table subscription_payments enable row level security;
alter table audit_log enable row level security;
alter table shop_changes enable row level security;

create policy read_own_shop on shops for select to authenticated using (id = my_shop_id() or is_platform_admin());
create policy read_shop_members on memberships for select to authenticated using (shop_id = my_shop_id() or is_platform_admin());
create policy read_self on platform_admins for select to authenticated using (user_id = auth.uid());

-- Everyone in the shop
create policy shop_members on payment_methods for select to authenticated using (shop_id = my_shop_id());
create policy shop_members on customers for select to authenticated using (shop_id = my_shop_id());
create policy shop_members on customer_ledger for select to authenticated using (shop_id = my_shop_id());
create policy shop_members on rates for select to authenticated using (shop_id = my_shop_id());
create policy shop_members on held_carts for select to authenticated using (shop_id = my_shop_id());
create policy shop_members on notifications for select to authenticated using (shop_id = my_shop_id());
create policy shop_members on shop_changes for select to authenticated using (shop_id = my_shop_id());

-- Managers and owners
create policy managers on products for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on sale_items for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on product_price_history for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on suppliers for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on supplier_ledger for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on goods_received for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on goods_received_lines for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on stock_movements for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on cash_movements for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on expenses for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on adjustments for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on stock_takes for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on stock_take_lines for select to authenticated using (shop_id = my_shop_id() and is_manager());
create policy managers on audit_log for select to authenticated using (shop_id = my_shop_id() and is_manager());

-- Cashiers see their own sales and shifts
create policy own_or_manager on sales for select to authenticated
  using (shop_id = my_shop_id() and (is_manager() or cashier_id = auth.uid()));
create policy own_or_manager on sale_payments for select to authenticated
  using (shop_id = my_shop_id() and (is_manager() or exists (select 1 from sales s where s.id = sale_id and s.cashier_id = auth.uid())));
create policy own_or_manager on shifts for select to authenticated
  using (shop_id = my_shop_id() and (is_manager() or cashier_id = auth.uid()));

-- Subscription: the shop owner, and the platform admins
create policy owner_or_platform on subscription_payments for select to authenticated
  using ((shop_id = my_shop_id() and is_owner()) or is_platform_admin());

-- ---------- Views that hide costs from cashiers ----------
-- These run with the view owner's rights (they are not security_invoker), so each one filters to
-- the caller's shop itself.

create view products_v with (security_barrier) as
select id, shop_id, sku, barcode, name, category, price_minor,
       case when is_manager() then avg_cost_minor end as avg_cost_minor,
       stock, reorder_at, unit, favourite, active, created_at
from products
where shop_id = my_shop_id();

create view sale_items_v with (security_barrier) as
select i.id, i.shop_id, i.sale_id, i.line, i.product_id, i.name, i.qty, i.unit_price_minor,
       case when is_manager() then i.unit_cost_minor end as unit_cost_minor
from sale_items i
where i.shop_id = my_shop_id()
  and (is_manager() or exists (select 1 from sales s where s.id = i.sale_id and s.cashier_id = auth.uid()));

revoke all on products_v, sale_items_v from anon, public;
grant select on products_v, sale_items_v to authenticated;

-- ---------- Realtime ----------

alter publication supabase_realtime add table shop_changes;

-- ---------- Access-token hook ----------
-- Adds the caller's shop, role and platform-admin flag to the JWT. The Next.js proxy uses these
-- claims only to decide which pages to show; the database always checks memberships itself.
-- Enable it in config.toml (local) or Dashboard → Authentication → Hooks (hosted).

create function custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := (event ->> 'user_id')::uuid;
  m memberships;
  claims jsonb := event -> 'claims';
begin
  select * into m from memberships where user_id = uid and status = 'active';
  claims := claims
    || jsonb_build_object(
      'app_role', m.role,
      'shop_id', m.shop_id,
      'must_change_password', coalesce(m.must_change_password, false),
      'platform_admin', exists (select 1 from platform_admins where user_id = uid)
    );
  return jsonb_set(event, '{claims}', claims);
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function custom_access_token_hook(jsonb) from authenticated, anon, public;
