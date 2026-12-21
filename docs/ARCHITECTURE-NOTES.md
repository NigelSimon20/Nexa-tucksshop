# Architecture notes (before the QA fixes)

Written 2026-12-18, at commit `d16a2ae`. That commit is also what `origin/main` points to, so it is the code the audit tested.

## What the app is today

- **Stack:** Next.js 16.5 (App Router, Turbopack, Cache Components), React 19.3, Tailwind 4, TypeScript. `@supabase/ssr` and `@supabase/supabase-js` are installed, but nothing calls them except a status check on the Settings page.
- **No tests**, no test runner, and no CI.
- **Every page is a client component.** There are no server actions, route handlers or middleware/proxy. The only server-side code is the redirect logic in `src/app/page.tsx`, and that runs in the browser too.

## Data layer

| Thing | Where |
|---|---|
| The only read/write point | `src/lib/data/store.tsx` holds the module-level store and is read through `useSyncExternalStore`. Every page calls `useStore()` or `useShop()`. |
| Persistence | The `nexa-demo-db` localStorage key, read in `loadOnce()` (line 67) and written in `setState()` (line 82). `DB_VERSION` (seed.ts) forces a reseed when the stored shape is old. |
| Session | The `nexa-demo-session` localStorage key: an unsigned `{kind, userId}`. Anyone can edit it. |
| Seed | `src/lib/data/seed.ts`: a deterministic random generator. It makes about 14 days of sales relative to *today*, 18 products, 3 customers, 3 suppliers and 4 expenses. |
| Writes | Each action calls `commit(fn)`, which runs `structuredClone(db)`, then `fn(draft)`, then persists. There is no audit trail and no server. |
| Read-side calculations | `src/lib/data/selectors.ts` holds `summary`, `cashOnHand`, `byMethod`, `stockValue` and others. |
| Types | `src/lib/types.ts` |
| Money helpers | `src/lib/format.ts` holds `money`, `parseMoney` and `convert`. Rates are stored as ZiG per 1 USD. |
| CSV | `src/lib/csv.ts` holds `toCsv`, `downloadCsv` and `parseCsv`. Values are only quoted when they contain `",\n`. |
| Unused schema | `supabase/migrations/0001_init.sql` was never applied anywhere. Its table names differ from the brief (`profiles` instead of `memberships`, `goods_receipts` instead of `goods_received`, `exchange_rates` instead of `rates`). I'll replace it rather than migrate from it. |

Money is already stored in integer minor units. Floats come in through two calculations: dividing by the rate, and the weighted-average cost (`avgCostMinor` is a float with no defined precision).

## Auth, roles and routing

- **Sign-in** is `signIn()` in store.tsx, lines 120–135. The password is checked against the bundled `DEMO_PASSWORD`, and the error message prints it (BUG-12/21). The names `admin` and `rudo` return `{kind:"platform"}`.
- **Roles** are checked by `can(role, "manage"|"sell"|"owner")`. The check is only used to *hide* things: menu items in `Shell.tsx` `visibleNav()`, plus a few buttons. No route checks the role, so every `(app)` page opens for any signed-in user (BUG-11). Store actions check `me` only for shifts. `setRate` doesn't check the role at all.
- **The login page** (`src/app/(auth)/login/page.tsx`) shows demo-account buttons and the password (SEC-12).
- **Subscription page:** `subscription/page.tsx:65` shows the placeholder "EcoCash merchant 000000" (SEC-12).

## The findings in the code

| Bug | Cause |
|---|---|
| BUG-01 | `selectors.ts:23` and `reports/page.tsx:142` convert ZiG expenses with `db.rates[0]`, which is *today's* rate. `Expense` has no `rate` or `amountUsdMinor` field. |
| BUG-02 | `receiveCustomerPayment(id, amountMinor, method)` takes no currency. The amount is always subtracted as USD. |
| BUG-03 | The Dashboard uses `summary().net`, which has no stock-loss line. The P&L adds `lossValue` on top. These are two formulas. |
| BUG-04 | `reports/page.tsx:144` values losses at `product.avgCostMinor` *now*. Movements don't store a unit cost. |
| BUG-24 | That loss line reads only `db.adjustments`. Stock-take differences are written as `count` movements (`store.tsx:319`) and never counted. |
| BUG-05 | `paySupplier(id, amount)` only decrements `balanceMinor`. It records no method, reference, ledger entry or cash entry. |
| BUG-06 | `cashOnHand()` (`selectors.ts:74`) is derived from sales and expenses only. Customer collections and supplier payments are missing from it. |
| BUG-07 | Seeded opening stock and new products never write an opening movement. `StockMovement` has no `unitCostMinor`. |
| BUG-08 | The product form lets anyone edit `avgCostMinor` and `priceMinor` freely, with no history. |
| BUG-10 | `recordExpense` doesn't validate the date. `cashOnHand` ignores dates altogether, so a future-dated expense reduces cash today. |
| BUG-14 | `store.tsx:191` compares `x.reference === p.reference` exactly. |
| BUG-09/25 | `openShift` blocks two open shifts *per cashier*, not per till. `closeShift` stores whatever expected figure the page passes in. Stock takes post immediately. |
| BUG-26 | `voidSale` sets `status`, `voidReason` and the movements, but not `voidedBy` or `voidedAt`. |
| BUG-22/23 | `toCsv` writes money as formatted strings and doesn't neutralise formulas or add a BOM. |

## The worked example against this code

The audit's figures come from its own test session on the live site (rate 30, a ZiG 267.50 expense, a stock take). The seed doesn't contain them: seeded sales are random and dated relative to today. The Phase 0 test therefore builds a small fixture with the same totals. Revenue is 268.00 and cost of goods 189.47. The USD expenses come to 29.00, plus ZiG 267.50 entered at rate 26.75 before the rate changes to 30. One damaged unit was recorded while its cost was 1.50 and has since risen to 2.38. A stock-take shortage of 4 units at a cost of 0.80 completes it.

The P&L formula in this code gives:

```
78.53 − 29.00 − 8.92 (ZiG expense at today's rate) − 2.38 (loss at today's cost)
= 38.23   (the stock-take shortage of 3.20 is missing)
```

Corrected, it gives `78.53 − 29.00 − 10.00 − 1.50 − 3.20 = 34.83`. Both figures match the brief.

**One figure doesn't reproduce: the Dashboard's 39.53.** On the same data at the same moment, this code's Dashboard shows `78.53 − 29.00 − 8.92 = 40.61`, because it has no loss line. 39.53 is what the Dashboard showed *before* the rate change (`78.53 − 39.00`). So the audit probably read the Dashboard and the P&L at different times. The underlying finding still stands: the two screens use different formulas.

## Plan per phase

Each phase ends with tests passing, one commit per bug, and a stop for your review.

**Phase 0: Safety net**
- Add Vitest for logic and Playwright for flows. The Playwright script I used earlier becomes `e2e/`.
- Pull the money calculations out of `store.tsx` and `reports/page.tsx` into pure functions in `src/lib/domain/`, without changing what they compute. This makes them testable.
- Write characterisation tests: totals, split payments, change in each currency, credit, void, weighted-average cost, and P&L. Add the worked-example test asserting **38.23** today, plus a `test.fails` case for 34.83.
- Add a GitHub Actions workflow that runs lint, typecheck, Vitest and build.

**Phase 1: Foundation (BUG-13, 12, 21, 11, SEC-12)**
- Write a new migration set with the brief's tables. Every table gets `shop_id`, `created_at`, `created_by` and RLS through `memberships`. Role checks live in SQL helpers.
- All writes go through `security definer` RPCs, one transaction each: `complete_sale`, `void_sale`, `receive_goods`, `adjust_stock`, `set_rate` and the rest. `sales.client_tx_id` gets a unique index.
- Replace `store.tsx` with a Supabase-backed data layer. Reads use RPCs/views plus Realtime, so a sale on one device shows on the others. Sales go through an IndexedDB outbox.
- Use Supabase Auth with server-side sessions in cookies. Add `src/proxy.ts`, which is Next 16's name for middleware, as the route guard, plus a "Not allowed" page. Lockout uses a `login_attempts` table checked in a sign-in route handler. Idle timeout is 12 hours.
- Add an import script that loads a `nexa-demo-db` JSON export into a shop.
- Demo mode: see decision 2 below.
- RPC tests run in Vitest against a local Supabase, using the Supabase CLI and Docker. Playwright tests cover each owner route as a cashier.

**Phase 2: Money correctness** (BUG-02, 01, 05, 06, 07, 04/08, 03/24, 14, 10). Each bug gets a failing test first, then the fix in SQL and in the matching TS helper.
- `profit_for_period()` becomes one function that both the Dashboard and the P&L call.
- `cash_movements` becomes the only source for cash on hand.
- Each stock movement carries its unit cost.
- The stock-ledger check is a SQL query that runs in CI.

**Phase 3: Controls and audit.** Blind cash-up with manager approval, stock-take approval, who and when on voids, expense photos in Storage, console confirm/reject/reverse with reasons, `audit_log` triggers, and returns, supplier returns and cash in/out.

**Phase 4: Till usability.** BUG-15–18 and BUG-20, the over-limit flag, an honest sync status, phone layouts, and accessibility.

**Phase 5: Reports and polish.** BUG-22, 23, 19/31 and 28, plus the five-group navigation and the status strip.

**Phase 6: Release checks.** Two-device rerun, CI green, backup and restore, and `docs/RELEASE-NOTES.md`.

## Decisions (agreed 2026-12-18)

1. **Supabase:** build and test against a local Supabase (Supabase CLI + Docker). The hosted project is connected at the end; its keys go only in `.env.local`.
2. **Demo mode:** a demo shop seeded in Supabase. Demo sign-in names appear on the login page only when `NEXT_PUBLIC_DEMO_MODE=true`. The localStorage store is removed, so there is one code path and no password in the bundle.
3. **Staff sign-in:** shop code + sign-in name + password. Each staff member gets a hidden email behind the scenes (`<name>@<shop-code>.staff.invalid`), so nobody needs a real email and there are no SMS costs.
4. **Platform console:** `/console` gets its own login with TOTP two-factor codes. It moves to the `admin.` subdomain once the domain is set up.

## Phase 0 notes

- The money actions moved from `store.tsx` to `src/lib/domain/actions.ts`, and the P&L maths moved from the reports page to `src/lib/domain/profit.ts`. Nothing they compute changed. The store calls them inside `commit()`.
- `tests/domain/*`: Vitest characterisation tests. A test named "today (BUG-NN)" pins the current, wrong behaviour and must flip when that bug is fixed. `it.fails` marks the Phase 2 targets of the worked example.
- `e2e/flows.spec.ts`: Playwright walk through the main flows on the demo seed.
- `.github/workflows/ci.yml` runs lint, typecheck, Vitest, build and Playwright on every push and PR.

## Phase 1 notes

**Data (BUG-13).** Three migrations in `supabase/migrations/`:
- `…01_schema.sql`: tables. Money is `bigint` cents; average cost is `numeric(14,4)`; the rate is `numeric(12,4)`.
- `…02_security.sql`: Row Level Security per shop and role, and revokes all direct writes from browsers. Cashiers read products and sale lines only through `products_v` and `sale_items_v`, which blank the cost columns.
- `…03_rpc.sql`: every write is a `security definer` function, one transaction each, with the role checked inside it. A refused role gets errcode `42501` (HTTP 403).

The functions port the TypeScript calculations unchanged, **bugs included**, so the worked example still gives 38.23 / 40.61 through Postgres (`tests/db/worked-example.test.ts`). Phase 2 fixes them test-first.

**Other pieces:**
- **Pages and live updates:** pages read through `src/lib/data/store.tsx`. Each write touches `shop_changes`, and Realtime tells every open device to reload that part. One reload runs at a time, so an older load cannot overwrite a newer one.
- **Offline sales:** a sale made offline goes to an IndexedDB outbox with its `client_tx_id`, and the till shows it as "Not uploaded yet". `complete_sale` returns the existing sale for a repeated `client_tx_id`; an advisory lock covers two copies arriving at once.
- **Moving a shop:** `npm run import:shop` imports an old `nexa-demo-db` export into Supabase.

**Auth (BUG-12/21):**
- Sign-in goes through `/api/auth/sign-in`. Every failure gives the same message, and 5 failures in 15 minutes lock that sign-in name for 15 minutes (`login_attempts`, server only).
- Staff with a temporary password must change it on first sign-in.
- The proxy signs people out after 12 hours idle.
- There is no admin/rudo shortcut. Infinity Nexa staff are rows in `platform_admins` and sign in at `/console/login` with a password and then a TOTP code. Console functions check `aal2`.

**Roles (BUG-11):**
- `src/proxy.ts` checks the role in the signed access token (added by `custom_access_token_hook`) and answers a disallowed page with a real HTTP 403 "Not allowed" page.
- The database checks the role again on every read and write. Changing a role or disabling a user takes effect in the database at once.
- The page guard follows when the access token refreshes (at most 1 hour). Disabling also bans the user in Auth.

**Demo artefacts (SEC-12):**
- Demo sign-ins, the demo password and "Reset demo data" exist only when `NEXT_PUBLIC_DEMO_MODE=true`. `next.config.ts` inlines the flag as a constant, so production builds drop that code.
- `npm run check:bundle` fails CI if any of it is in the build.
- The EcoCash merchant number comes from `NEXT_PUBLIC_ECOCASH_MERCHANT`. When it isn't set, the page asks the owner to contact Infinity Nexa.

**Tests:**
- `tests/db/*`: 49 tests against the local Supabase, covering sales, stock, money, security and the worked example.
- `e2e/*`: 25 browser tests. They cover the main walk, a generic sign-in error, the lockout, 403 on every owner page for a cashier, tampered storage and cookies, two-device live updates, the offline outbox, and the console with TOTP.
- `e2e/global-setup.ts` loads a fresh "e2e" shop with random passwords for each run.

**Local setup:** the local stack runs Postgres 15 (`supabase/config.toml`) because the Postgres 17 image was too slow to download here. The SQL uses nothing version-specific. Set `major_version = 17` to match a new hosted project once that image is pulled.

**Known limits:**
- The app needs a connection to start. Once open, the till sells offline.
- Sign-up has no rate limit yet.
- The console isn't on the `admin.` subdomain yet.
- On the hosted project, the access-token hook and TOTP must be switched on in the dashboard (see README).

## Phase 2 notes

Each fix has a database test (`tests/db`) that failed before the fix and passes after it. The worked example (`tests/db/worked-example.test.ts`) now gives **34.83** on both screens. The browser-only worked-example unit test was removed with the browser write actions: the database version is the one that counts.

| Bug | Fix |
|---|---|
| BUG-02 | `receive_customer_payment`: the amount is in the method's currency. The ledger keeps currency, amount as paid, rate, USD value, method, reference, user and shift. More than the balance is refused unless "record as credit" is ticked. Cash goes into the drawer. ZiG 15 at 30 on 19.30 leaves 18.80. |
| BUG-01 | Expenses store `rate` and `amount_usd_minor` at the rate in force on their date (`_rate_on`). Reports add up the stored USD and never convert again. |
| BUG-05 | `pay_supplier` needs a method (cash, EcoCash, bank), a reference unless it is cash, and a date (not in the future). Each payment is a `supplier_ledger` row; cash payments are also cash movements. Goods received write a purchase row. The new page `/buying/suppliers/[id]` is a statement: opening, purchases, payments, returns, closing. |
| BUG-06 | Cash on hand is the sum of `cash_movements` per currency. Sales, change, voids, debt payments, cash expenses and supplier payments each write one. The old formula is gone. |
| BUG-07 | Every stock change writes a movement with its unit cost, including a new product's opening stock. Editing a product can't change stock. `stock_ledger_mismatches()` and `npm run check:ledger` (CI, and fine to run nightly) list any product whose stock differs from its movements. |
| BUG-04/08 | Cost is read-only after creation. It changes through goods received or **Correct cost**, which writes `cost_corrections` with value = stock on hand × (new − old), shown on the P&L as "Stock revaluation". Price and cost changes go to `product_price_history`. Losses are valued at each movement's own unit cost. |
| BUG-03/24 | `profitForPeriod(db, range, cashier?)` in `src/lib/domain/profit.ts` is used by both screens (`db` is one shop's data, so it stands for `shopId`). Losses are damaged, expired, theft and own-use adjustments plus stock-take differences, shown per reason. With a cashier filter, the shop-wide items (expenses, losses, corrections) are left out. |
| BUG-14 | References are normalised (trim, upper case, no spaces). A unique index on `(shop_id, method_id, normalised_ref)` covers payments that aren't voided; voiding a sale frees its references. |
| BUG-10 | `record_expense` refuses dates after today (Africa/Harare). Cash leaves on the expense date. |

**Security fix (found while testing).** Every database function, including internal helpers and server-only functions, could be executed with the public anon key. Migration 2's per-schema revoke can't remove PostgreSQL's built-in PUBLIC grant. `…13_sec_function_privileges.sql` revokes it role-wide. `tests/db/security.test.ts` now checks that the helpers are refused.

**Back-fill.** `backfill_shop(shop)` fills in the history older shops lack:
- expense rates;
- movement costs;
- sale shifts;
- voided-payment flags;
- opening stock;
- supplier ledgers from goods received, with paid-on-receipt payments recorded as method "Not recorded";
- a "Balance brought forward" row for supplier and customer balances their ledgers don't explain;
- cash movements for past cash sales, change, voids and cash expenses.

It can be run again without adding anything. The migration runs it for every shop, then makes the new columns NOT NULL. The import calls it after inserting.

**Limits:**
- Debt payments imported from the browser-only app have no method, so they add no cash movement.
- Cash on hand counts movements only, not shift floats.

## Phase 3 notes (controls)

Migrations `…14` to `…21`. Every rule is enforced in Postgres; the screens only show it.

- **Shifts (BUG-09).**
  - Each cashier can have one open shift (`shifts_one_open`).
  - The cash-up is blind: `close_shift` returns the expected amounts only after the count is in.
  - A matching count closes the shift. A difference leaves it `counted` until the cashier gives a reason (`explain_shift`) and an owner or manager approves it (`approve_shift`).
  - Approval posts `over_short` cash movements, which appear on the P&L as "Cash over/short".
  - New shops require a shift (`requireShift: true`); the demo seed keeps it off.
  - A cashier can't approve their own shift. The exception is an owner with no other owner or manager.
- **Stock takes (BUG-25).**
  - Anyone can `submit_stock_take`; "expected" is the stock at submission.
  - `approve_stock_take` posts counted − expected as `count` movements at average cost.
  - Rejecting needs a note. Cashiers see their own takes at `/count`.
- **Voids (BUG-26).** Owners and managers can void any sale. Cashiers can void only their own, within 5 minutes. A reason of at least 3 characters is required. Who and when are shown on the receipt.
- **Expense photos (BUG-27).** Photos go to the private bucket `expense-photos` as `<shop>/<expense>.jpg`, shrunk to JPEG in the browser. Storage policies limit them to the shop's own members.
- **Console (BUG-29/30).**
  - `decide_subscription_payment` takes a reason (reference not found, amount wrong, duplicate, other + note) and tells the shop why.
  - `reverse_subscription_payment` takes the months off again.
  - Both write `audit_log`.
- **Audit log (SEC-8).** Triggers write the log, so no route can skip it. The log is append-only; a trigger refuses UPDATE.
- **Returns.**
  - `return_sale` refunds part of a sale, valued after the sale's discount, in cash or to the customer's account.
  - Stock goes back at the sale's cost.
  - `return_to_supplier` sends stock back at average cost against the supplier's balance.
  - `cash_drawer` records floats, drops and petty cash with a note. These are transfers, not P&L.

## Phase 4 notes (till usability)

- `src/lib/domain/payments.ts` (`checkPayments`) validates each payment line as it is typed.
- `useErrorAbout(deps)` in `ui.tsx` clears a form's error when its inputs change.
- `scanLookup` in `actions.ts` drives the scan box.
- `Modal` has `dismissable` and `ignoreClicksMs` (receipt: Esc or New sale only, taps ignored for 400 ms).
- `src/lib/domain/pricing.ts` gives the below-cost warning.
- `src/lib/domain/sync.ts` gives the one sync wording used by the till and the status strip.
- `<Table>` labels each cell with its column name. Under 640 px, the CSS in `globals.css` (`.rtable`) shows rows as cards.
- `e2e/a11y.spec.ts` fails on any visible control without an accessible name.

## Phase 5 notes (reports and polish)

- **CSV (BUG-22/23).** Reports keep amounts as `{ minor, currency }` cells until shown. `toCsv` writes them as plain numbers with the currency in the header, guards text that looks like a formula, and `downloadCsv` adds a BOM.
- **Void counts (BUG-19/31).** `saleCount()` gives the "34 sales · 1 voided" wording. `platform_shops()` counts completed sales and returns `voided_30d` (migration `…22`).
- **Stock alerts (BUG-28).** The trigger `products_stock_alert` (migration `…23`) keeps one open alert per product, linked by `notifications.product_id`. It is updated while stock is at or below the reorder level and resolved (`resolved_at`) above it. The old `_stock_alert` calls are now no-ops. The offline sale mirrors this with `syncStockAlert`.
- **Navigation.**
  - The sidebar groups are `NAV_GROUPS` in `Shell.tsx`.
  - Section links use the URL (`?r=`, `?tab=`, `?receive=1`, `?held=1`, `#rate`, `#methods`). `SearchKeyed` restarts a page when its query changes.
  - Cashiers get `CASHIER_BAR` and no sidebar.
  - `StatusStrip` sits above every page.

## Phase 6 notes (release)

- `docs/RELEASE-NOTES.md` lists every finding with its commit and how it was verified.
- `npm run check:backup -- <source-url> <empty-target-url>` (`scripts/backup-restore-check.sh`) does three things:
  - takes a backup: the public schema and data, plus auth and storage rows;
  - restores it into an empty database;
  - compares row counts and money/stock checksums, then runs the ledger check on the copy.
- Expense photo files are not in Postgres: copy the storage bucket separately.
