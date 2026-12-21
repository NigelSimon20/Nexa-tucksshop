# Release notes: QA audit fixes

Every finding from the QA brief, the commit that fixes it, and how it was verified. Commits are on `main` after `d16a2ae` (the last pushed commit). Money is integer cents throughout.

## Where verification stands

| Check | Status |
|---|---|
| Typecheck, lint, production build, `check:bundle` (no demo artefacts) | Pass on the final commit. |
| Unit tests (`npm test`, 43 tests) | Pass on the final commit. |
| Migrations 1 to 23 on a clean Postgres 14 | All apply. Scripted checks of shifts, stock takes, returns, supplier returns, cash in/out, console decisions, void counts and stock alerts behave as specified. |
| Stock ledger check | 0 mismatches after a script that uses every stock route (opening, receipt, sale, void, return, supplier return, adjustment, count). |
| Backup and restore (`npm run check:backup`) | Tested once on Postgres 14: 35 tables matched, money/stock checksums equal, ledger clean on the restored copy. |
| DB tests (`npm run test:db`) and browser tests (`npm run test:e2e`) against local Supabase | **Last full run: end of Phase 2 (89 DB, 25/25 browser).** Tests for Phases 3 to 5 are written but not yet run, because Docker was off. CI runs both on push. |
| Worked example = 34.83 on Dashboard and P&L | `tests/db/worked-example.test.ts` (DB suite, see above). |
| Re-run the reproductions on two devices | Needs a person with two devices. The two-device live-update path is covered by `e2e/live.spec.ts`. |

## Phase 0: safety net

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| (none) | `6e75044`, `dc131e7`, `0def11a` | Architecture notes; money logic moved to `src/lib/domain`; Vitest, Playwright and CI added | Characterisation tests passed before and after the move |

## Phase 1: data, auth and roles

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| BUG-13 | `c2ac04f` | Shared Supabase data; one transaction per write; offline outbox with `client_tx_id` | `tests/db/sale.test.ts`; `e2e/live.spec.ts` (two devices, offline outbox) |
| BUG-12/21 | `264eba2` | Real sign-in, same message for every failure, 5-try lockout, temporary passwords, console TOTP | `e2e/auth.spec.ts`; console test in `e2e/flows.spec.ts` |
| BUG-11 | `79d9a38` | Proxy role guard with HTTP 403; role checks in every database function | `e2e/auth.spec.ts` (403 on every owner page for a cashier); `tests/db/security.test.ts` |
| SEC-12 | `dabaf71` | Demo sign-ins, password and reset only in demo builds; no placeholder merchant number | `npm run check:bundle` in CI |
| (none) | `391d2b2`, `29a6fc1` | Browser tests, CI with local Supabase; browser-side write actions removed | CI |

## Phase 2: money correctness

Each of these has a DB test that failed before the fix.

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| BUG-02 | `1459c01` | Customer payments in the method's currency, with rate and USD value | `tests/db/stock-money.test.ts` |
| BUG-01 | `83ea0a4` | ZiG expenses keep the USD value of their date | `tests/db/stock-money.test.ts` |
| BUG-05 | `51bc962` | Supplier payments with method, reference, date; supplier statement page | `tests/db/stock-money.test.ts`; `e2e/flows.spec.ts` |
| BUG-06 | `0b7dbb0` | Cash on hand = sum of cash movements | `tests/db/stock-money.test.ts` |
| BUG-07 | `d6a86b9` | Every stock change is a movement; `check:ledger` | `tests/db/stock-money.test.ts`; `npm run check:ledger` in CI |
| BUG-04/08 | `eb9f475` | Cost read-only; cost corrections; price history; losses at movement cost | `tests/db/stock-money.test.ts` |
| BUG-03/24 | `3f478ac` | One `profitForPeriod` for Dashboard and P&L; stock-take differences are losses | `tests/db/worked-example.test.ts` (34.83 on both); `tests/domain/one-profit.test.ts`; `e2e/flows.spec.ts` |
| BUG-14 | `ebb7c5c` | References normalised; each one allowed once per method | `tests/db/sale.test.ts` |
| BUG-10 | `ef65a17` | No future expense dates; cash leaves on the expense date | `tests/db/stock-money.test.ts` |
| SEC (found in testing) | `e4cc208` | Internal and server-only functions no longer callable with the anon key | `tests/db/security.test.ts` |
| (back-fill) | `0b1d5e6` | `backfill_shop` fills history for older and imported shops | `tests/db/backfill.test.ts` |

## Phase 3: controls

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| BUG-09 | `878c31d` | One open shift per cashier; blind cash-up; a difference needs a reason and manager approval; over/short posts to cash and the P&L | `tests/db/controls.test.ts`; `tests/domain/profit.test.ts`; Postgres 14 script |
| BUG-25 | `d48fd43` | Stock takes are submitted, then approved or rejected (with a note) before stock changes | `tests/db/controls.test.ts`; Postgres 14 script |
| BUG-26 | `a9581c7` | Receipts and sale pages show who voided and when; cashiers may void their own sale for 5 minutes | `tests/db/sale.test.ts`; `tests/domain/sale.test.ts` (`canVoid`) |
| BUG-27 | `819f2e8` | Expense photos go to private storage (JPEG, 5 MB); only the shop can read them | `tests/db/controls.test.ts` (storage policies) |
| BUG-29, BUG-30 | `97d10c0` | Console Confirm/Reject asks first; a rejection needs a reason; decisions are audited and can be reversed with a reason; pending first, newest first | `tests/db/controls.test.ts`; `e2e/flows.spec.ts` |
| SEC-8 | `504fc94` | Append-only audit log of voids, prices, costs, rate, staff, payments, stock and settings; `/audit` page | `tests/db/controls.test.ts`; `tests/domain/audit.test.ts` |
| Returns | `26311ab` | Partial returns with refund in cash or to the account; stock back at the sale's cost | `tests/db/controls.test.ts`; `tests/domain/profit.test.ts`; Postgres 14 script |
| Supplier returns, cash in/out | `e2bac3b` | Return to supplier at average cost against the balance; float, drop and petty cash with a note | `tests/db/controls.test.ts`; Postgres 14 script |

## Phase 4: till usability

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| BUG-15 | `e22a4ef` | Each payment line is checked as it is typed; Complete is disabled until all are valid | `tests/domain/payments.test.ts` |
| BUG-16 | `511bf93` | Error messages clear when what caused them changes (`useErrorAbout`) | Code review: one shared hook, used by every form |
| BUG-17 | `7abb9c2` | Scan box clears and selects after Enter; a miss shows "Barcode 99999999 not found" for 3 s | `tests/domain/sale.test.ts` (`scanLookup`) |
| BUG-18 | `92a2f7e` | The receipt closes only with New sale or Esc, and ignores taps for 400 ms after opening | Code review; `Modal` options `dismissable` and `ignoreClicksMs` |
| BUG-20 | `fdfcf4d` | "Price is below cost (−33% margin)" and a required tick to save | `tests/domain/pricing.test.ts` |
| Over-limit customers | `e559a28` | Customer picker marks Over limit, Near limit (80%) and No credit | Code review |
| Honest sync status | `e559a28` | "All saved" only when nothing is waiting or refused; shown on phones too; "Demo" when there is no server | `tests/domain/sync.test.ts` |
| Phone layout | `bc360a4` | Tables become label/value cards under 640 px; compact 3-column till grid | Code review; `e2e/a11y.spec.ts` runs every page at 390 px |
| Accessibility | `ff6da0c` | Accessible names on every input and icon button | `e2e/a11y.spec.ts` (every page, owner and cashier, 1280 px and 390 px) |

## Phase 5: reports and polish

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| BUG-22 | `4daa756` | CSV amounts are plain numbers (268.00); currency in the header ("Revenue (USD)") | `tests/domain/csv.test.ts` |
| BUG-23 | `4daa756` | Text cells starting with = + - @ tab or CR get a leading `'`; UTF-8 BOM; the import reverses both | `tests/domain/csv.test.ts` |
| BUG-19/31 | `47524c1` | Counts exclude voided sales everywhere ("34 sales · 1 voided"), including the console's Sales (30d) | `tests/db/controls.test.ts`; `tests/domain/sale.test.ts`; Postgres 14 script |
| BUG-28 | `014854f` | One stock alert per product, recalculated on every stock change, resolved above the reorder level | `tests/db/controls.test.ts`; `tests/domain/sale.test.ts`; Postgres 14 script |
| Navigation | `fd798f0` | Owner sidebar in five groups; cashier bottom bar; status strip (shop, rate and who set it, shift, sync) | `e2e/nav.spec.ts` |

## Phase 6: release checks

| Item | Commit | Verified by |
|---|---|---|
| Backup and restore | `e12391f` | `scripts/backup-restore-check.sh`, run once (see top) |
| These notes | this commit | (none) |

## Not done, or needing a decision

- **Payment methods:** the Settings page lists them, but adding or switching one off is not built.
- **Expense photo files:** these live in Supabase Storage. The backup script copies their records, not the files; copy the `expense-photos` bucket separately.
- **Two-device re-run:** the brief's re-run of every reproduction on two physical devices needs a person.
