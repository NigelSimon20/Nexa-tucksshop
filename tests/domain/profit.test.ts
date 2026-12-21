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
