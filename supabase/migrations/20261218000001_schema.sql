-- Nexa Tuck Shop: tables.
-- Money is integer minor units (bigint cents) plus a currency code. Average and unit costs are
-- numeric(14,4) cents, so 4 decimal places of a cent. Rates are ZiG per 1 USD, numeric(12,4).
-- Every shop table has shop_id, created_at and created_by. Clients never write to tables directly:
-- all writes go through the functions in the _rpc migration (see the _security migration for grants).

create type role_t as enum ('owner', 'manager', 'cashier');
create type currency_t as enum ('USD', 'ZWG');
create type payment_kind_t as enum ('cash', 'mobile_money', 'card', 'bank', 'credit');

create table shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique check (code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  phone text not null default '',
  address text not null default '',
  plan text not null default 'tuckshop',
  subscription_status text not null default 'trial' check (subscription_status in ('trial', 'active', 'past_due', 'expired')),
  trial_ends_at date not null default (current_date + 30),
  settings jsonb not null default '{"receiptWidth":"58","maxDiscountPct":0,"requireShift":false,"receiptFooter":"","vatRegistered":false,"tin":""}',
  expense_categories text[] not null default array['Rent', 'Electricity', 'Transport', 'Wages', 'Airtime and data', 'Repairs', 'Council and licences', 'Other'],
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- A user belongs to exactly one shop. Sign-in is shop code + login + password; the auth email is
-- synthetic: <login>@<shop code>.staff.invalid
create table memberships (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  full_name text not null,
  login text not null check (login ~ '^[a-z0-9._-]{2,40}$'),
  phone text,
  role role_t not null,
  status text not null default 'active' check (status in ('active', 'disabled')),
  must_change_password boolean not null default false,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, login)
);

create table platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- Failed sign-ins per "shop/login" key, for the 15-minute lock after 5 failures.
create table login_attempts (
  login_key text primary key,
  failures int not null default 0,
  locked_until timestamptz,
  last_failure_at timestamptz
);

create table counters (
  shop_id uuid not null references shops (id) on delete cascade,
  name text not null,
  value bigint not null default 0,
  primary key (shop_id, name)
);

create table payment_methods (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  code text not null,
  name text not null,
  kind payment_kind_t not null,
  currency currency_t,
  requires_reference boolean not null default false,
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, code)
);

create table products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  sku text not null,
  barcode text not null default '',
  name text not null,
  category text not null,
  price_minor bigint not null check (price_minor >= 0),
  avg_cost_minor numeric(14, 4) not null default 0 check (avg_cost_minor >= 0),
  stock int not null default 0,
  reorder_at int not null default 0,
  unit text not null default 'pcs',
  favourite boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, sku)
);
create unique index products_barcode_uq on products (shop_id, barcode) where barcode <> '';

create table product_price_history (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  product_id uuid not null references products (id) on delete cascade,
  at timestamptz not null default now(),
  price_minor bigint not null,
  avg_cost_minor numeric(14, 4) not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  name text not null,
  phone text not null default '',
  credit_limit_minor bigint not null default 0 check (credit_limit_minor >= 0),
  balance_minor bigint not null default 0,
  last_payment_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table customer_ledger (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  customer_id uuid not null references customers (id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('sale', 'payment')),
  ref text not null default '',
  amount_minor bigint not null, -- + increases what they owe, - reduces it (USD)
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  name text not null,
  phone text not null default '',
  balance_minor bigint not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table supplier_ledger (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  supplier_id uuid not null references suppliers (id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('purchase', 'payment', 'return')),
  ref text not null default '',
  amount_minor bigint not null, -- + increases what you owe, - reduces it (USD)
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table goods_received (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  at timestamptz not null default now(),
  supplier_id uuid not null references suppliers (id),
  invoice_ref text not null default '',
  total_minor bigint not null,
  paid boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);

create table goods_received_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  goods_received_id uuid not null references goods_received (id) on delete cascade,
  product_id uuid not null references products (id),
  qty int not null check (qty > 0),
  unit_cost_minor numeric(14, 4) not null check (unit_cost_minor >= 0),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table shifts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  cashier_id uuid not null references auth.users (id),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  float_usd_minor bigint not null default 0,
  float_zwg_minor bigint not null default 0,
  counted_usd_minor bigint,
  counted_zwg_minor bigint,
  expected_usd_minor bigint,
  expected_zwg_minor bigint,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);

create table sales (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  client_tx_id uuid not null,
  at timestamptz not null default now(),
  cashier_id uuid not null references auth.users (id),
  customer_id uuid references customers (id),
  shift_id uuid references shifts (id),
  discount_minor bigint not null default 0,
  total_minor bigint not null,
  change_minor bigint not null default 0,
  change_currency currency_t not null default 'USD',
  credit_minor bigint not null default 0,
  rate numeric(12, 4) not null,
  status text not null default 'completed' check (status in ('completed', 'voided')),
  void_reason text,
  voided_by uuid references auth.users (id),
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number),
  unique (shop_id, client_tx_id) -- retries of the same outbox item never make a second sale
);
create index sales_shop_at on sales (shop_id, at desc);

create table sale_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  sale_id uuid not null references sales (id) on delete cascade,
  line int not null,
  product_id uuid not null references products (id),
  name text not null,
  qty int not null check (qty > 0),
  unit_price_minor bigint not null,
  unit_cost_minor numeric(14, 4) not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index sale_items_sale on sale_items (sale_id);

create table sale_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  sale_id uuid not null references sales (id) on delete cascade,
  line int not null,
  method_id uuid not null references payment_methods (id),
  method_name text not null,
  kind payment_kind_t not null,
  currency currency_t not null,
  amount_minor bigint not null check (amount_minor > 0),
  reference text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index sale_payments_sale on sale_payments (sale_id);
create index sale_payments_ref on sale_payments (shop_id, reference) where reference is not null;

create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  product_id uuid not null references products (id) on delete cascade,
  at timestamptz not null default now(),
  type text not null check (type in ('opening', 'sale', 'receipt', 'adjustment', 'count', 'void')),
  qty int not null,
  unit_cost_minor numeric(14, 4),
  ref text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index stock_movements_product on stock_movements (shop_id, product_id, at);

create table cash_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  at timestamptz not null default now(),
  shift_id uuid references shifts (id),
  currency currency_t not null,
  amount_minor bigint not null, -- + into the drawer, - out of it
  kind text not null check (kind in ('sale', 'change', 'void', 'debt_payment', 'expense', 'supplier_payment', 'float', 'drop', 'petty_cash', 'over_short')),
  ref text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index cash_movements_shop on cash_movements (shop_id, at);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  date date not null,
  category text not null,
  description text not null default '',
  currency currency_t not null,
  amount_minor bigint not null check (amount_minor > 0),
  method text not null,
  reference text,
  status text not null default 'recorded' check (status in ('recorded', 'voided')),
  void_reason text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);

create table rates (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  at timestamptz not null default now(),
  rate numeric(12, 4) not null check (rate > 0),
  set_by_name text not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index rates_shop_at on rates (shop_id, at desc);

create table adjustments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  at timestamptz not null default now(),
  product_id uuid not null references products (id),
  qty int not null check (qty <> 0),
  reason text not null check (reason in ('damaged', 'expired', 'theft', 'own_use', 'found', 'correction')),
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);

create table stock_takes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  number text not null,
  at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shop_id, number)
);

create table stock_take_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  stock_take_id uuid not null references stock_takes (id) on delete cascade,
  product_id uuid not null references products (id),
  expected int not null,
  counted int not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table held_carts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  at timestamptz not null default now(),
  label text not null default '',
  lines jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('low_stock', 'out_of_stock', 'credit', 'subscription', 'shift')),
  title text not null,
  body text not null default '',
  read boolean not null default false,
  href text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table subscription_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops (id) on delete cascade,
  at timestamptz not null default now(),
  method text not null,
  reference text not null,
  months int not null check (months between 1 and 24),
  currency currency_t not null,
  amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create unique index subscription_payments_ref on subscription_payments (shop_id, reference);

create table audit_log (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references shops (id) on delete cascade,
  user_id uuid default auth.uid(),
  action text not null,
  entity text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- One row per shop and topic; every write bumps it, and clients subscribe to this table through
-- Realtime to know what to reload. It carries no data, so every member of the shop may read it.
create table shop_changes (
  shop_id uuid not null references shops (id) on delete cascade,
  topic text not null,
  at timestamptz not null default now(),
  primary key (shop_id, topic)
);
