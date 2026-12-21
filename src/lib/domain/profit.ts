// Profit for a period. The Dashboard and the Profit and loss report both call profitForPeriod, so
// they can't disagree (BUG-03). Stock losses include write-offs (damaged, expired, theft, own use)
// and stock-take differences (BUG-24), each valued at its movement's own unit cost (BUG-08).

import type { DB, StockMovement } from "../types";
import { harareDate } from "../format";
import { summary, type Range } from "../data/selectors";

/** Adjustment reasons that count as stock losses. "found" and "correction" fix the count, not a loss. */
export const LOSS_REASONS = ["damaged", "expired", "theft", "own_use"] as const;

export type LossLine = { reason: (typeof LOSS_REASONS)[number] | "count"; valueMinor: number };

/**
 * One profit figure for a period, used by every screen. The shop is the one `db` was loaded for.
 * With a cashier filter only that cashier's sales count: expenses, losses, cost corrections and
 * cash over/short belong to the shop, not to a cashier, so they are left out.
 */
export function profitForPeriod(db: DB, range: Range, cashierId?: string) {
  const s = summary(db, range, cashierId);
  const inRange = (at: string) => harareDate(at) >= range.from && harareDate(at) <= range.to;
  const value = (m: StockMovement) => m.qty * (m.unitCostMinor ?? 0);

  const cats = new Map<string, number>();
  db.expenses
    .filter((e) => e.status === "recorded" && e.date >= range.from && e.date <= range.to)
    .forEach((e) => cats.set(e.category, (cats.get(e.category) ?? 0) + e.amountUsdMinor));

  const reasonOf = new Map(db.adjustments.map((a) => [`${a.number}|${a.productId}`, a.reason]));
  const byReason = new Map<LossLine["reason"], number>();
  for (const m of db.movements) {
    if (!inRange(m.at)) continue;
    let reason: LossLine["reason"] | undefined;
    if (m.type === "count") reason = "count";
    else if (m.type === "adjustment") {
      const r = reasonOf.get(`${m.ref}|${m.productId}`);
      if (r && (LOSS_REASONS as readonly string[]).includes(r)) reason = r as LossLine["reason"];
    }
    if (reason) byReason.set(reason, (byReason.get(reason) ?? 0) + value(m));
  }
  const losses: LossLine[] = [...byReason].map(([reason, v]) => ({ reason, valueMinor: Math.round(v) })).filter((l) => l.valueMinor !== 0);
  const lossValue = losses.reduce((t, l) => t + l.valueMinor, 0);
  const costCorrections = db.costCorrections.filter((c) => inRange(c.at)).reduce((t, c) => t + c.valueMinor, 0);
  // BUG-09: approved cash-up differences, on the day they were approved.
  const cashOverShort = db.shifts.filter((x) => x.approvedAt && inRange(x.approvedAt)).reduce((t, x) => t + x.overShortUsdMinor, 0);

  const shopWide = !cashierId;
  return {
    summary: s,
    expenses: shopWide ? s.expenses : 0,
    expensesByCategory: shopWide ? [...cats] : [],
    losses: shopWide ? losses : [],
    lossValue: shopWide ? lossValue : 0,
    costCorrections: shopWide ? costCorrections : 0,
    cashOverShort: shopWide ? cashOverShort : 0,
    net: s.gross - (shopWide ? s.expenses - lossValue - costCorrections - cashOverShort : 0),
  };
}

export type Profit = ReturnType<typeof profitForPeriod>;
