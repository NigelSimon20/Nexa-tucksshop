// profitForPeriod lines added in Phase 3.

import { describe, expect, it } from "vitest";
import { profitForPeriod } from "@/lib/domain/profit";
import type { Shift } from "@/lib/types";
import { AT, CASHIER, RANGE, makeDb } from "../fixtures";

const shift = (over: Partial<Shift>): Shift => ({
  id: "sh-1", number: "SH-1", cashierId: CASHIER.id, openedAt: AT, closedAt: AT, float: { USD: 0, ZWG: 0 }, counted: null, expected: null,
  status: "closed", countedAt: AT, differenceReason: "Short", approvedBy: "u-owner", approvedAt: AT, approvalNote: null, overShortUsdMinor: 0, ...over,
});

describe("BUG-09: approved cash-up differences", () => {
  it("count in the P&L on the day they were approved, and only once approved", () => {
    const db = makeDb({
      shifts: [
        shift({ id: "a", overShortUsdMinor: -50 }),
        shift({ id: "b", overShortUsdMinor: 20 }),
        shift({ id: "c", status: "counted", approvedAt: null, overShortUsdMinor: 0 }),
        shift({ id: "d", overShortUsdMinor: -999, approvedAt: "2026-12-01T08:00:00.000Z" }),
      ],
    });
    const pl = profitForPeriod(db, RANGE);
    expect(pl.cashOverShort).toBe(-30);
    expect(pl.net).toBe(-30);
    expect(profitForPeriod(db, RANGE, CASHIER.id).cashOverShort).toBe(0);
  });
});

describe("Returns in the P&L", () => {
  it("take the refund off revenue and the returned goods' cost off cost of goods, for the sale's cashier", () => {
    const sale = { id: "s1", number: "S-1", at: AT, cashierId: CASHIER.id, customerId: null, items: [{ productId: "b", name: "Bread", qty: 3, unitPriceMinor: 100, unitCostMinor: 80 }], discountMinor: 0, totalMinor: 300, payments: [], changeMinor: 0, changeCurrency: "USD" as const, creditMinor: 0, rate: 26.75, status: "completed" as const };
    const ret = { id: "r1", number: "RT-1", saleId: "s1", at: AT, reason: "Stale", refundMethod: "Cash (USD)", refundCurrency: "USD" as const, refundMinor: 100, refundUsdMinor: 100, costMinor: 80, userId: "u-owner", lines: [] };
    const db = makeDb({ sales: [sale], returns: [ret] });
    const pl = profitForPeriod(db, RANGE);
    expect([pl.summary.gross, pl.returnsValue, pl.returnsCost, pl.gross, pl.net]).toEqual([60, 100, 80, 40, 40]);
    expect(profitForPeriod(db, RANGE, CASHIER.id).gross).toBe(40);
    expect(profitForPeriod(db, RANGE, "someone-else").returnsValue).toBe(0);
  });
});
