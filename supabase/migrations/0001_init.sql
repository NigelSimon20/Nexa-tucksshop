-- Nexa Tuckshop — Supabase schema (Postgres 15+).
-- Mirrors src/lib/types.ts. Money is bigint minor units + a currency code; rates are numeric(20,8).
-- Every shop-owned table has shop_id and row-level security limited to members of that shop.
-- Apply with:  supabase db push   (or paste into the SQL editor)

create extension if not exists "pgcrypto";

-- ---------- Tenancy ----------
create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  phone text not null default '',
  address text not null default '',
  plan text not null default 'tuckshop',
  subscription_status text not null default 'trial' check (subscription_status in ('trial','active','past_due','expired')),
  trial_ends_at date not null default (current_date + 30),
  receipt_width text not null default '58' check (receipt_width in ('58','80')),
  max_discount_pct int not null default 0,
  require_shift boolean not null default false,
  receipt_footer text not null default '',
  vat_registered boolean not null default false,
  tin text not null default '',
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  shop_id uuid not null references public.shops(id),
  full_name text not null,
  login text not null,
  phone text,
  role text not null check (role in ('owner','manager','cashier')),
  status text not null default 'active' check (status in ('active','disabled')),
  last_login_at timestamptz,
  unique (shop_id, login)
);

-- Infinity Nexa staff who use the /console.
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null
);

create or replace function public.my_shop_id() returns uuid
language sql stable security definer set search_path = public as $$
  select shop_id from public.profiles where id = auth.uid() and status = 'active'
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and status = 'active'
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid())
$$;

-- ---------- Catalogue & stock ----------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  unique (shop_id, name)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  sku text not null,
  barcode text not null default '',
  name text not null,
  category text not null,
  price_minor bigint not null check (price_minor >= 0),
  avg_cost_minor numeric(20,6) not null default 0,
  stock numeric(14,3) not null default 0,
  reorder_at numeric(14,3) not null default 0,
  unit text not null default 'pcs',
  favourite boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (shop_id, sku)
);
create unique index products_barcode_uq on public.products (shop_id, barcode) where barcode <> '' and active;
create index products_name_idx on public.products (shop_id, lower(name) text_pattern_ops);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id),
  product_id uuid not null references public.products(id),
  at timestamptz not null default now(),
  type text not null check (type in ('sale','receipt','adjustment','count','void')),
  qty numeric(14,3) not null,
  ref text not null,
  user_id uuid references auth.users(id)
);
create index stock_movements_product_idx on public.stock_movements (shop_id, product_id, at desc);

create table public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  number text not null,
  at timestamptz not null default now(),
  product_id uuid not null references public.products(id),
  qty numeric(14,3) not null,
  reason text not null check (reason in ('damaged','expired','theft','own_use','found','correction')),
  note text not null default '',
  user_id uuid references auth.users(id),
  unique (shop_id, number)
);

create table public.stock_takes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  number text not null,
  at timestamptz not null default now(),
  user_id uuid references auth.users(id),
  lines jsonb not null, -- [{productId, expected, counted}]
  unique (shop_id, number)
);

-- ---------- Money ----------
create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  at timestamptz not null default now(),
  rate numeric(20,8) not null check (rate > 0), -- ZiG per 1 USD
  set_by text not null
);

create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  kind text not null check (kind in ('cash','mobile_money','card','bank','credit')),
  currency char(3) check (currency in ('USD','ZWG')),
  requires_reference boolean not null default false
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  phone text not null default '',
  credit_limit_minor bigint not null default 0,
  balance_minor bigint not null default 0,
  last_payment_at timestamptz
);

create table public.customer_ledger (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id),
  customer_id uuid not null references public.customers(id),
  at timestamptz not null default now(),
  kind text not null check (kind in ('sale','payment')),
  ref text not null,
  amount_minor bigint not null
);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  number text not null,
  cashier_id uuid not null references auth.users(id),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  float jsonb not null,     -- {"USD": 1000, "ZWG": 20000}
  counted jsonb,
  expected jsonb,
  status text not null default 'open' check (status in ('open','closed')),
  unique (shop_id, number)
);
create unique index shifts_one_open_per_cashier on public.shifts (shop_id, cashier_id) where status = 'open';

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  client_txn_id uuid not null, -- idempotency key from the till (offline sync)
  number text not null,
  at timestamptz not null default now(),
  cashier_id uuid not null references auth.users(id),
  customer_id uuid references public.customers(id),
  shift_id uuid references public.shifts(id),
  discount_minor bigint not null default 0,
  total_minor bigint not null,
  change_minor bigint not null default 0,
  change_currency char(3) not null default 'USD',
  credit_minor bigint not null default 0,
  rate numeric(20,8) not null,
  status text not null default 'completed' check (status in ('completed','voided')),
  void_reason text,
  unique (shop_id, number),
  unique (shop_id, client_txn_id)
);
create index sales_at_idx on public.sales (shop_id, at desc);

create table public.sale_items (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id),
  sale_id uuid not null references public.sales(id),
  product_id uuid not null references public.products(id),
  name text not null,
  qty numeric(14,3) not null,
  unit_price_minor bigint not null,
  unit_cost_minor numeric(20,6) not null
);

create table public.sale_payments (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id),
  sale_id uuid not null references public.sales(id),
  method_id uuid references public.payment_methods(id),
  method_name text not null,
  kind text not null,
  currency char(3) not null,
  amount_minor bigint not null,
  reference text
);
create unique index sale_payments_reference_uq on public.sale_payments (shop_id, reference) where reference is not null;

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  phone text not null default '',
  balance_minor bigint not null default 0
);

create table public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  number text not null,
  at timestamptz not null default now(),
  supplier_id uuid not null references public.suppliers(id),
  invoice_ref text not null default '',
  items jsonb not null, -- [{productId, qty, unitCostMinor}]
  total_minor bigint not null,
  paid boolean not null default false,
  unique (shop_id, number)
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  number text not null,
  date date not null,
  category text not null,
  description text not null,
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor > 0),
  method text not null,
  reference text,
  receipt_path text, -- Supabase Storage object path
  status text not null default 'recorded' check (status in ('recorded','voided')),
  void_reason text,
  unique (shop_id, number)
);

create table public.held_carts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  at timestamptz not null default now(),
  label text not null,
  lines jsonb not null
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  at timestamptz not null default now(),
  kind text not null,
  title text not null,
  body text not null,
  href text,
  read boolean not null default false
);

create table public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  at timestamptz not null default now(),
  method text not null,
  reference text not null unique,
  months int not null check (months in (1,3,12)),
  currency char(3) not null,
  amount_minor bigint not null,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected'))
);

-- Per-shop document counters (MAIN-S-000001 etc.)
create table public.counters (
  shop_id uuid not null references public.shops(id),
  name text not null,
  value bigint not null default 0,
  primary key (shop_id, name)
);

create or replace function public.next_number(p_name text, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  insert into public.counters (shop_id, name, value) values (public.my_shop_id(), p_name, 1)
  on conflict (shop_id, name) do update set value = counters.value + 1
  returning value into v;
  return p_prefix || lpad(v::text, 6, '0');
end $$;

-- ---------- Row-level security ----------
do $$
declare t text;
begin
  foreach t in array array[
    'categories','products','stock_movements','stock_adjustments','stock_takes','exchange_rates','payment_methods',
    'customers','customer_ledger','shifts','sales','sale_items','sale_payments','suppliers','goods_receipts',
    'expenses','held_carts','notifications','counters'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "shop members read" on public.%I for select using (shop_id = public.my_shop_id())', t);
    execute format('create policy "shop members write" on public.%I for insert with check (shop_id = public.my_shop_id())', t);
    execute format('create policy "shop members update" on public.%I for update using (shop_id = public.my_shop_id())', t);
  end loop;
end $$;

-- Ledgers are append-only: no update policy.
drop policy "shop members update" on public.stock_movements;
drop policy "shop members update" on public.customer_ledger;
drop policy "shop members update" on public.exchange_rates;

alter table public.shops enable row level security;
create policy "members read own shop" on public.shops for select using (id = public.my_shop_id() or public.is_platform_admin());
create policy "owner updates own shop" on public.shops for update using (id = public.my_shop_id() and public.my_role() = 'owner');

alter table public.profiles enable row level security;
create policy "members read shop profiles" on public.profiles for select using (shop_id = public.my_shop_id() or public.is_platform_admin());
create policy "owner manages profiles" on public.profiles for all using (shop_id = public.my_shop_id() and public.my_role() = 'owner');

alter table public.subscription_payments enable row level security;
create policy "shop reads own payments" on public.subscription_payments for select using (shop_id = public.my_shop_id() or public.is_platform_admin());
create policy "owner sends payment" on public.subscription_payments for insert with check (shop_id = public.my_shop_id() and public.my_role() = 'owner' and status = 'pending');
create policy "admin reviews payment" on public.subscription_payments for update using (public.is_platform_admin());

alter table public.platform_admins enable row level security;
create policy "admins read admins" on public.platform_admins for select using (public.is_platform_admin());
