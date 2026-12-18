// The QA audit's worked example, run through the real database functions and loaded back the way
// the app loads it. Before Phase 2 the P&L said 38.23 and the Dashboard 40.61; Phase 2 makes both
// 34.83 (BUG-01 keeps the ZiG expense at US$10.00, BUG-08 values the damaged oil at 1.50, BUG-24
// counts the salt shortage, and BUG-03 makes both screens use profitForPeriod).

import { beforeAll, describe, expect, it } from "vitest";
import { loadTopics } from "@/lib/data/remote";
import { EMPTY_DB } from "@/lib/data/remote";
import { profitForPeriod } from "@/lib/domain/profit";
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
    const x = profitForPeriod(db, range).summary;
    expect([x.revenue, x.cost, x.gross]).toEqual([26800, 18947, 7853]);
  });

  it("BUG-03/24: the profit for the period is 34.83", () => {
    const p = profitForPeriod(db, range);
    expect(p.expenses).toBe(3900); // BUG-01: the ZiG expense stays US$10.00 after the rate change
    expect(p.losses).toEqual([
      { reason: "damaged", valueMinor: -150 }, // BUG-08: at the cost when it happened, not 2.38
      { reason: "count", valueMinor: -320 }, // BUG-24: the stock-take shortage counts as a loss
    ]);
    expect(p.lossValue).toBe(-470);
    expect(p.net).toBe(3483);
  });

  it("BUG-03: a cashier filter shows only that cashier's gross profit", () => {
    const p = profitForPeriod(db, range, s.ownerId);
    expect([p.expenses, p.lossValue, p.net]).toEqual([0, 0, p.summary.gross]);
  });
});
