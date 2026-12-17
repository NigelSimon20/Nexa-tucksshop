# Nexa Tuckshop (Next.js)

Retail management for Zimbabwean tuckshops: a till with USD / ZiG / EcoCash split payments, stock with weighted-average cost, buying from suppliers, customers on credit, shift cash-ups, expenses, reports, subscription billing and the Infinity Nexa admin console.

Built with **Next.js (App Router) + TypeScript + Tailwind CSS**, ready for **Supabase**. Until Supabase is connected, the app runs on **dummy data** kept in your browser.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000 and sign in (password for all demo accounts: `demo1234`):

| Sign-in | Role | Lands on |
|---|---|---|
| `chipo` | Owner | Dashboard |
| `tatenda` | Cashier | Till |
| `admin` | Infinity Nexa staff | `/console` |

Settings → **Reset demo data** puts everything back to the start.

## What is in it

| Route | Screen |
|---|---|
| `/login`, `/signup` | Sign in, start a 30-day trial |
| `/dashboard` | Sales, profit, cash on hand per currency, restock list, top sellers, recent sales |
| `/till` | Product grid, barcode search, cart, hold/resume, split payments with change in USD or ZiG, receipt, shifts |
| `/sales`, `/sales/[id]` | Sales history, receipt, WhatsApp share, void |
| `/products` | Products, favourites, CSV import/export |
| `/stock` | Levels, stock takes, adjustments, movement ledger |
| `/buying` | Goods received (updates average cost), suppliers, reorder list |
| `/customers`, `/customers/[id]` | Credit customers, payments, statements |
| `/cash` | Shifts and cash-ups per currency |
| `/expenses` | Expenses in USD or ZiG |
| `/reports` | 12 reports incl. profit and loss, CSV export, print |
| `/subscription` | Plan status, send payment reference |
| `/staff` | Users and roles (plan limit: 2) |
| `/settings` | Exchange rate history, shop details, tax, till rules |
| `/notifications` | Low stock and other alerts |
| `/console` | Admin console: confirm subscription payments, list shops |

Money is always integer cents plus a currency code (USD or ZWG), never floats, and the two currencies are never added together.

## Project layout

```
src/app/            routes (app router); (app)/ = signed-in pages with the sidebar
src/components/     UI kit, shell, till dialogs, receipt, chart
src/lib/types.ts    domain types
src/lib/data/
  seed.ts           dummy data generator (relative to today, deterministic)
  store.tsx         the ONLY place pages read/write data (useStore / useShop)
  selectors.ts      calculations for dashboard, reports and cash-ups
src/lib/supabase/   browser and server Supabase clients
supabase/migrations/0001_init.sql   database schema with row-level security
```

## Connecting Supabase

1. Create a Supabase project, then run `supabase/migrations/0001_init.sql` (SQL editor, or `supabase db push`).
2. `cp .env.example .env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Settings → Connections will show "Supabase connected".
3. Swap the data layer. Every page goes through `src/lib/data/store.tsx`, so this is the only file that changes:
   - **Load:** replace `load()` with queries via `getSupabase()` (from `src/lib/supabase/client.ts`), mapping snake_case columns to the camelCase types.
   - **Auth:** replace `signIn` / `signOut` / `signUp` with `supabase.auth.signInWithPassword`, `signOut` and `signUp`, then insert the `shops` and `profiles` rows.
   - **Writes:** replace each action body (`completeSale`, `receiveStock`, …) with an insert/update. Multi-table writes (a sale with its items, payments, stock movements and credit) should go in a Postgres function called with `supabase.rpc(...)`, so they happen in one transaction. Use `next_number('sale','MAIN-S-')` for document numbers.
   - **Realtime (optional):** subscribe to `sales` and `notifications` to refresh the dashboard live.
4. Expense receipt photos: create a private Storage bucket and save the object path in `expenses.receipt_path`.

## Not done yet

- The data layer is browser-only until step 3 above is done. Data does not sync between devices.
- No offline queue yet. The original Vite app synced offline sales to the server; that returns once a server exists. The till only shows whether the device is online.
- Password reset and invites wait for Supabase Auth.
- Not connected to ZIMRA FDMS. Receipts say they are not fiscal tax invoices. WhatsApp and EcoCash are manual (wa.me links and typed references).
