// The QA audit's worked example, rebuilt by running the real actions in the order the audit did.
//
// Revenue 268.00, cost of goods 189.47, gross profit 78.53.
// Expenses: Rent US$20.00, Transport US$9.00, Electricity ZiG 267.50 entered at 26.75 (= US$10.00).
// Cooking oil: 1 damaged while its cost was 1.50; goods received later move its cost to 2.38.
// Salt: stock take finds 6 of 10, a shortage of 4 at 0.80.
// Then the owner changes the rate to 30.
//
// Today the P&L says 38.23. Correct is 34.83:
//   38.23 − 1.08 (BUG-01) − 3.20 (BUG-24) + 0.88 (BUG-04) = 34.83
// The "it.fails" cases are the Phase 2 targets: they fail now and must pass once fixed.

import { describe, expect, it } from "vitest";
import { adjustStock, completeSale, receiveStock, recordExpense, recordStockTake, setRate } from "@/lib/domain/actions";
import { summary } from "@/lib/data/selectors";
import { profitAndLoss } from "@/lib/domain/profit";
import { DAY, makeCtx, makeDb, pay, product, RANGE } from "../fixtures";

function workedExample() {
  const d = makeDb({
    products: [
      product("mealie", 670, 470, 39, { name: "Mealie meal 10kg" }),
      product("mealie-old", 670, 617, 1, { name: "Mealie meal 10kg (old batch)" }),
      product("oil", 300, 150, 3, { name: "Cooking oil 750ml" }),
      product("salt", 120, 80, 10, { name: "Salt 1kg" }),
    ],
  });
  const ctx = makeCtx();
  completeSale(d, ctx, {
    lines: [{ productId: "mealie", qty: 39 }, { productId: "mealie-old", qty: 1 }],
    customerId: null,
    discountMinor: 0,
    payments: [pay("cashUsd", 26800)],
    changeCurrency: "USD",
    allowCredit: false,
  });
  adjustStock(d, ctx, { productId: "oil", qty: -1, reason: "damaged", note: "Leaking" });
  receiveStock(d, ctx, { supplierId: "sup-1", invoiceRef: "INV-77", items: [{ productId: "oil", qty: 8, unitCostMinor: 260 }], paid: true });
  recordStockTake(d, ctx, [{ productId: "salt", counted: 6 }]);
  const exp = { date: DAY, description: "", reference: null };
  recordExpense(d, ctx, { ...exp, category: "Rent", currency: "USD", amountMinor: 2000, method: "Cash (USD)" });
  recordExpense(d, ctx, { ...exp, category: "Transport", currency: "USD", amountMinor: 900, method: "Cash (USD)" });
  recordExpense(d, ctx, { ...exp, category: "Electricity", currency: "ZWG", amountMinor: 26750, method: "EcoCash (ZiG)" });
  setRate(d, ctx, 30);
  return d;
}

describe("worked example from the QA audit", () => {
  it("has the correct revenue, cost of goods and gross profit", () => {
    const s = summary(workedExample(), RANGE);
    expect([s.revenue, s.cost, s.gross]).toEqual([26800, 18947, 7853]);
  });

  it("today: the P&L reports 38.23", () => {
    const pl = profitAndLoss(workedExample(), RANGE);
    expect(pl.expensesByCategory).toEqual([["Electricity", 892], ["Transport", 900], ["Rent", 2000]]); // newest first
    expect(pl.lossValue).toBe(-238);
    expect(pl.net).toBe(3823);
  });

  it("today (BUG-03): the Dashboard reports 40.61, a different figure from the P&L", () => {
    expect(summary(workedExample(), RANGE).net).toBe(4061);
  });

  it.fails("Phase 2 target: the P&L reports 34.83", () => {
    expect(profitAndLoss(workedExample(), RANGE).net).toBe(3483);
  });

  it.fails("Phase 2 target: the Dashboard reports the same 34.83", () => {
    expect(summary(workedExample(), RANGE).net).toBe(3483);
  });
});
