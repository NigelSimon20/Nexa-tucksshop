// The QA audit's worked example, run through the real database functions and loaded back the way
// the app loads it. Before Phase 2 the P&L said 38.23 and the Dashboard 40.61; Phase 2 makes both
// 34.83. The "now" tests track the figures as each bug is fixed:
//   BUG-01 keeps the ZiG expense at US$10.00 (−1.08): P&L 37.15, Dashboard 39.53.

import { beforeAll, describe, expect, it } from "vitest";
import { loadTopics } from "@/lib/data/remote";
import { EMPTY_DB } from "@/lib/data/remote";
import { summary } from "@/lib/data/selectors";
import { profitAndLoss } from "@/lib/domain/profit";
import type { DB } from "@/lib/types";
import { addProduct, call, makeShop, saleInput, type TestShop } from "./helpers";

let s: TestShop;
let db: DB;
let range: { from: string; to: string };

beforeAll(async () => {
  s = await makeShop();
  range = { from: s.today, to: s.today };
  const mealie = await addProduct(s, "Mealie meal 10kg", 670, 470, 39);
  const mealieOld = await addProduct(s, "Mealie meal 10kg (old batch)", 670, 617, 1);
  const oil = await addProduct(s, "Cooking oil 750ml", 300, 150, 3);
  const salt = await addProduct(s, "Salt 1kg", 120, 80, 10);

  await call(s.owner, "complete_sale", { p: saleInput([[mealie, 39], [mealieOld, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 26800 }]) });
  await call(s.owner, "adjust_stock", { p: { product_id: oil, qty: -1, reason: "damaged", note: "Leaking" } });
  await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "INV-77", paid: true, payment: { method_id: s.method["cash-usd"] }, items: [{ product_id: oil, qty: 8, unit_cost_minor: 260 }] } });
  await call(s.owner, "record_stock_take", { p_lines: [{ product_id: salt, counted: 6 }] });
  const exp = { date: s.today, description: "", reference: null };
  await call(s.owner, "record_expense", { p: { ...exp, category: "Rent", currency: "USD", amount_minor: 2000, method: "Cash (USD)" } });
  await call(s.owner, "record_expense", { p: { ...exp, category: "Transport", currency: "USD", amount_minor: 900, method: "Cash (USD)" } });
  await call(s.owner, "record_expense", { p: { ...exp, category: "Electricity", currency: "ZWG", amount_minor: 26750, method: "EcoCash (ZiG)" } });
  await call(s.owner, "set_rate", { p_rate: 30 });

  db = { ...EMPTY_DB, ...(await loadTopics(s.owner, s.shopId)) } as DB;
});

describe("worked example from the QA audit, through Supabase", () => {
  it("has the correct revenue, cost of goods and gross profit", () => {
    const x = summary(db, range);
    expect([x.revenue, x.cost, x.gross]).toEqual([26800, 18947, 7853]);
  });

  it("now (after BUG-01, BUG-08): the P&L reports 38.03", () => {
    const pl = profitAndLoss(db, range);
    expect(pl.summary.expenses).toBe(3900);
    expect(pl.lossValue).toBe(-150); // the loss at the cost when it happened (BUG-08)
    expect(pl.net).toBe(3803);
  });

  it("now (BUG-03): the Dashboard reports 39.53", () => {
    expect(summary(db, range).net).toBe(3953);
  });

  it.fails("Phase 2 target: the P&L reports 34.83", () => {
    expect(profitAndLoss(db, range).net).toBe(3483);
  });

  it.fails("Phase 2 target: the Dashboard reports the same 34.83", () => {
    expect(summary(db, range).net).toBe(3483);
  });
});
