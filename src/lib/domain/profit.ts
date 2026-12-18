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
    .forEach((e) => cats.set(e.category, (cats.get(e.category) ?? 0) + e.amountUsdMinor));
  const inRange = (at: string) => harareDate(at) >= range.from && harareDate(at) <= range.to;
  // BUG-04: each loss is valued at its movement's own unit cost (the cost when it happened).
  const losses = db.adjustments.filter((a) => a.qty < 0 && inRange(a.at));
  const movementOf = (a: (typeof losses)[number]) => db.movements.find((m) => m.type === "adjustment" && m.ref === a.number && m.productId === a.productId);
  const lossValue = Math.round(losses.reduce((t, a) => t + a.qty * (movementOf(a)?.unitCostMinor ?? 0), 0));
  const costCorrections = db.costCorrections.filter((c) => inRange(c.at)).reduce((t, c) => t + c.valueMinor, 0);
  return {
    summary: s,
    expensesByCategory: cashierId ? [] : [...cats],
    lossValue,
    costCorrections,
    net: s.gross - (cashierId ? 0 : s.expenses) + lossValue + (cashierId ? 0 : costCorrections),
  };
}
