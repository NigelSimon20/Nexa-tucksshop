// Profit figures for a period. Phase 0 moved the P&L maths out of the reports page unchanged, so
// tests can pin today's numbers. The Dashboard still uses summary().net, which leaves out stock
// losses: that difference is BUG-03, fixed in Phase 2 by making both screens call one function.

import type { DB } from "../types";
import { harareDate } from "../format";
import { summary, type Range } from "../data/selectors";

export function profitAndLoss(db: DB, range: Range, cashierId?: string) {
  const s = summary(db, range, cashierId);
  const cats = new Map<string, number>();
  db.expenses
    .filter((e) => e.status === "recorded" && e.date >= range.from && e.date <= range.to)
    .forEach((e) => cats.set(e.category, (cats.get(e.category) ?? 0) + (e.currency === "USD" ? e.amountMinor : Math.round(e.amountMinor / (db.rates[0]?.rate ?? 1)))));
  const losses = db.adjustments.filter((a) => a.qty < 0 && harareDate(a.at) >= range.from && harareDate(a.at) <= range.to);
  const lossValue = Math.round(losses.reduce((t, a) => t + a.qty * (db.products.find((p) => p.id === a.productId)?.avgCostMinor ?? 0), 0));
  return {
    summary: s,
    expensesByCategory: cashierId ? [] : [...cats],
    lossValue,
    net: s.gross - (cashierId ? 0 : s.expenses) + lossValue,
  };
}
