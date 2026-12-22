# Release notes

## Round 2: retest fixes and product improvements

Every RT finding and Phase 6 feature, its commit and how it was verified. Money stays in integer cents; average cost keeps 4 decimals. Migrations 024 to 035 are applied to the hosted Supabase. DB and browser tests ran against the hosted project: each run creates a temporary shop and removes it afterwards.

### Release checks (Phase 7)

| Check | Result |
|---|---|
| Typecheck, lint | Clean on the final commit |
| Unit tests (`npm test`) | 74 passed |
| DB tests (`npm run test:db`, hosted Supabase) | 147 passed, 9 files. Includes the Phase 0 P&L test: net **−2.35** (`tests/db/retest-day.test.ts`) |
| Browser tests (`npm run test:e2e`, production build) | 53 passed. The first full run had 3 failures, fixed in the release commit: two theme saves could reach the server out of order (now sent one at a time); two dashboard links prefetched in the background (now on intent only); the checklist test depended on earlier tests |
| Cashier permissions | `e2e/auth.spec.ts`: 403 on every owner page, including `/today`. `tests/db/security.test.ts`: cashiers are refused every owner/manager function, including correct_cost, receive_stock and approve_stock_take |
| Dark mode | `e2e/theme.spec.ts`: automated contrast check (4.5:1) on ten main pages and the payment dialog in both themes. **Still to do by hand:** look at the main screens on a phone and a laptop |
| RT-01 to RT-14 re-run by hand | **Still to do by hand**, on the live site, after the push. Each has an automated test (below) |
| CI | Runs on push to `main` (local Supabase in GitHub Actions, build, bundle check, browser tests, ledger check) |

### Phase 0: safety net

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| (none) | `8c5c014` | The retest day replayed through the real database functions: P&L net −2.35; a shift's Expected = float + every cash movement | `tests/db/retest-day.test.ts` |
| (none) | `888e993` | A shop can be deleted again (the audit trigger skips shops being deleted) | DB tests clean up their shops |

### Phases 1 to 3: RT fixes

| ID | Commit | What changed | Verified by |
|---|---|---|---|
| RT-01 | `03fe647` | Cash on hand comes from `cash_on_hand()`: each till's last count or float plus every movement since, plus cash outside shifts. Every shift is its own drawer; the cards add them up | `tests/db/retest-day.test.ts` (failed first, marked `it.fails` in Phase 0) |
| RT-02 | `03fe647` | Cash can't be paid out that the drawer doesn't have; owner/manager override with a reason, written to the audit log | `tests/db/retest-day.test.ts` "RT-02" |
| RT-03 | `d6e9886` | Cost correction starts blank; the effect shows 0.00 until a cost is typed | `tests/domain/pricing.test.ts` |
| RT-04 | `d6e9886` | Deciding a stock take or approving a counted shift resolves its notification | `tests/db/round2.test.ts` |
| RT-05 | `d6e9886` | Last sign-in follows every sign-in | `tests/db/round2.test.ts` |
| RT-06 | `d6e9886` | Saving a shift count no longer opens an "Open shift" dialog | `e2e/round2.spec.ts` |
| RT-07 | `d6e9886` | Setting "Counts must be approved by someone else"; settings now merge | `tests/db/round2.test.ts` |
| RT-08 | `d6e9886` | No blank till filter chip; every chip has a label and aria-pressed | `e2e/round2.spec.ts` |
| RT-09 | `d6e9886` | On a phone, Close shift and Held sales are in a till menu | `e2e/round2.spec.ts` |
| RT-10 | `59d1245` | Import: a new product's stock becomes opening stock at the imported cost | `tests/domain/productImport.test.ts`, `tests/db/round2.test.ts` |
| RT-11 | `59d1245` | Every rejected import row says why; download with a reason column | `tests/domain/productImport.test.ts` |
| RT-12 | `59d1245` | Import preview ("2 new · 1 update · 2 errors") with Confirm/Cancel; nothing written first | `tests/domain/productImport.test.ts` |
| RT-13 | `59d1245` | Match by SKU, then barcode, then name; empty columns keep existing values | `tests/domain/productImport.test.ts`, `tests/db/round2.test.ts` |
| RT-14 | `59d1245` | The audit log shows the real refund amount | `tests/db/round2.test.ts` |

### Phase 4: dark mode

| Commit | What changed | Verified by |
|---|---|---|
| `9d99965` | Light / Dark / Match my phone, saved with the account; receipts stay black on white | `e2e/theme.spec.ts` (contrast in both themes), `tests/domain/theme.test.ts` |

### Phase 5: areas the retest didn't cover

| Commit | What changed | Verified by |
|---|---|---|
| `217d016` | An owner's password reset clears the lockout; the first password change no longer loops; the receipt tap guard no longer restarts on re-render; console order and phone layout | `e2e/password.spec.ts`, `e2e/flows.spec.ts`, `tests/db/security.test.ts` |

### Phase 6: product improvements

| # | Commit | What changed | Verified by |
|---|---|---|---|
| 6.1 | `20c8c65` | Training mode (banner, "TRAINING – NOT A RECEIPT") and Start fresh, confirmed by typing the shop code | `tests/db/phase6.test.ts`, `e2e/phase6.spec.ts` |
| 6.2 | `ec61df0` | Drawer limit per currency with a "Make a cash drop" alert; WhatsApp message to the owner when a shift closes with a difference | `tests/db/phase6.test.ts`, `tests/domain/owner.test.ts`, `e2e/phase6.spec.ts` |
| 6.3 | `498a49d` | Decimal quantities (kg, m), pack size, bulk price; line total = round(qty × price) | `tests/db/phase6.test.ts`, `tests/domain/units.test.ts`, `e2e/phase6.spec.ts` |
| 6.4 | `10e6dfa` | Expiry dates per received batch; "Expiring in 7 days"; "Sell first" on the till | `tests/db/phase6.test.ts`, `tests/domain/expiry.test.ts`, `e2e/phase6.spec.ts` |
| 6.5 | `e1fb726` | WhatsApp reminder per customer; weekly "Debts over 30 days" notice; optional credit block after N days | `tests/db/phase6.test.ts`, `tests/domain/debt.test.ts`, `e2e/phase6.spec.ts` |
| 6.6 | `ae19f94` | Offline banner; links prefetch on hover/focus/touch only; 58 mm Bluetooth (ESC/POS) or WhatsApp receipts | `tests/domain/receiptText.test.ts`, `e2e/phase6.spec.ts`. Bluetooth not tested on a real printer |
| 6.7 | `06473e4` | Starter product list; "First day" checklist | `tests/domain/setup.test.ts`, `e2e/phase6.spec.ts` |
| 6.8 | `deb0891` | "Today so far" for the owner's phone; end-of-day WhatsApp summary; alerts when someone else voids a sale or gives a discount above the cashier limit | `tests/db/phase6.test.ts`, `tests/domain/owner.test.ts`, `e2e/phase6.spec.ts` |
| 6.9 | (none) | Branches, EcoCash API, ZIMRA FDMS and presets: not built, as the brief asks | (none) |

WhatsApp messages are wa.me links: the app fills in the message and a person presses Send. Nothing is sent by a server, so the weekly debt notice is created when an owner or manager opens the app.

---

# Round 1: QA audit fixes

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
