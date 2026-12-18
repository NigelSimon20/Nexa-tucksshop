# Nexa Tuckshop (Next.js)

Retail management for Zimbabwean tuckshops: a till with USD / ZiG / EcoCash split payments, stock with weighted-average cost, buying from suppliers, customers on credit, shift cash-ups, expenses, reports, subscription billing and the Infinity Nexa admin console.

Built with **Next.js (App Router) + TypeScript + Tailwind CSS + Supabase** (Postgres, Auth, Realtime). Every shop's data is in Postgres behind Row Level Security; every write is one Postgres function call, so it happens in one transaction.

## Run it locally

Needs Node 24, Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development).

```bash
npm install
npm run db:start              # local Supabase (ports 553xx), applies supabase/migrations
supabase status -o env    # copy API_URL, ANON_KEY, SERVICE_ROLE_KEY into .env.local (see .env.example)
npm run seed:demo             # optional: the demo shop (needs DEMO_PASSWORD in .env.local)
npm run dev
```

Sign in at http://localhost:3000 with **shop code + sign-in name + password**. Shop owners get their shop code when they sign up; staff get theirs from the owner.

The Infinity Nexa console is at `/console`, with its own sign-in (email, password, then an authenticator code). Create an admin with `npm run create:admin -- --email you@example.com --name "Your name"`.

### Demo mode

For sales demos only. Set in the demo deployment's environment (never in production):

```
NEXT_PUBLIC_DEMO_MODE=true
NEXT_PUBLIC_DEMO_SHOP=demo
NEXT_PUBLIC_DEMO_ACCOUNTS=chipo:owner,tatenda:cashier
DEMO_PASSWORD=<at least 8 characters>
NEXT_PUBLIC_DEMO_PASSWORD=<the same>
```

Then the sign-in page shows one-tap demo accounts and the demo shop's Settings has **Reset demo data**. Without these settings none of that is in the build: `npm run check:bundle` (run in CI) fails the build if it is.

### Moving a shop off the old browser-only build

Pilot shops that used the old demo build kept everything in the browser (`nexa-demo-db` in localStorage). On that device, open the browser console and run `copy(localStorage.getItem("nexa-demo-db"))`, paste into a file, then:

```bash
npm run import:shop -- shop.json --code <new-shop-code> --name "Shop name"
```

It prints a temporary password for each person; they choose their own at first sign-in.

## Tests

| Command | What |
|---|---|
| `npm test` | Money and stock calculations (`tests/domain`), no database |
| `npm run test:db` | The Postgres functions and security rules against the local Supabase (`tests/db`) |
| `npm run test:e2e` | Browser tests (`e2e/`) against a production build and the local Supabase |
| `npm run check:bundle` | After `npm run build`: no demo artefacts in the build |
| `npm run check:ledger` | Every product's stock matches its stock movements, in every shop (CI; can run nightly) |

Tests named after a bug (`BUG-NN`) failed before its fix. See `docs/ARCHITECTURE-NOTES.md`.

## Hosted Supabase

1. Create the project and run `supabase link` then `supabase db push`.
2. In the dashboard: Authentication → Hooks → **Customize Access Token** → `public.custom_access_token_hook`; Authentication → Multi-factor → enable **TOTP**; minimum password length 8.
3. Put the URL, anon key and service-role key in the deployment's environment (the service-role key without `NEXT_PUBLIC_`).

## What is in it

| Route | Screen | Who |
|---|---|---|
| `/login`, `/signup`, `/change-password` | Sign in, start a 30-day trial, change password | everyone |
| `/till` | Product grid, barcode search, cart, hold/resume, split payments, receipt, shifts, upload status | all staff |
| `/sales`, `/customers`, `/cash`, `/notifications` | History, credit customers, cash-ups, alerts | all staff |
| `/dashboard`, `/products`, `/stock`, `/buying`, `/expenses`, `/reports` | Figures, stock, buying, costs | owner, manager |
| `/subscription`, `/staff`, `/settings` | Plan, users, shop settings | owner |
| `/console` | Confirm subscription payments, list shops | Infinity Nexa staff |

Anyone else who opens a page gets **Not allowed** (HTTP 403); the database enforces the same rules.

Money is always integer cents plus a currency code (USD or ZWG), never floats, and the two currencies are never added together.

## Project layout

```
src/app/                routes; (app)/ = signed-in pages with the sidebar; api/ = server routes (auth, staff)
src/proxy.ts            session refresh, idle sign-out, role guard for every page
src/components/         UI kit, shell, till dialogs, receipt, chart
src/lib/types.ts        domain types
src/lib/domain/         pure money and stock calculations (offline sales, reports)
src/lib/data/
  store.tsx             the ONLY place pages read/write data (useStore / useShop)
  remote.ts             loads a shop's rows from Supabase into the app's shape
  outbox.ts             sales made offline, kept in IndexedDB until uploaded
  selectors.ts          calculations for dashboard, reports and cash-ups
  seed.ts               the demo shop
src/lib/server/         server-only helpers (shop import, HTTP)
supabase/migrations/    schema, security rules, Postgres functions
scripts/                seed the demo, import a shop, create a console admin, bundle check
```

## Not done yet

- The app needs a connection to start; once open, the till keeps selling offline and uploads later.
- Not connected to ZIMRA FDMS. Receipts say they are not fiscal tax invoices. WhatsApp and EcoCash are manual (wa.me links and typed references).
