// Stock ledger check (BUG-07): every product's stock must equal the sum of its stock movements.
// Run nightly against production (service role) and in CI after the browser tests:
//
//   npm run check:ledger
//
// Exits 1 and lists the products if any do not reconcile.

import { adminClient, loadEnv } from "./lib.mts";

loadEnv();
const { data, error } = await adminClient().rpc("stock_ledger_mismatches", { p_shop: null });
if (error) throw error;
const rows = (data ?? []) as { shop_id: string; product_id: string; name: string; stock: number; ledger: number }[];
if (rows.length) {
  console.error(`${rows.length} product(s) whose stock does not match the stock ledger:`);
  for (const r of rows) console.error(`  shop ${r.shop_id}  ${r.name}: stock ${r.stock}, movements add up to ${r.ledger}`);
  process.exit(1);
}
console.log("check:ledger: every product's stock matches its movements");
