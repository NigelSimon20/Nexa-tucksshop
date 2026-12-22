import { describe, expect, it } from "vitest";
import { endOfDayMessage, overDrawerLimit, shiftDifferenceMessage, waLink, waNumber } from "@/lib/domain/owner";
import type { Settings } from "@/lib/types";

const settings = (extra: Partial<Settings> = {}): Settings => ({ receiptWidth: "58", maxDiscountPct: 10, requireShift: true, receiptFooter: "", vatRegistered: false, tin: "", ...extra });

describe("WhatsApp links", () => {
  it("turns a local number into the international form", () => {
    expect(waNumber("0772 123 456")).toBe("263772123456");
    expect(waNumber("+263 77 212 3456")).toBe("263772123456");
    expect(waNumber("00263772123456")).toBe("263772123456");
    expect(waNumber("")).toBe("");
    expect(waNumber(null)).toBe("");
  });
  it("writes the message into the link", () => {
    expect(waLink("0772123456", "Short US$2.00\nReason: x")).toBe("https://wa.me/263772123456?text=Short%20US%242.00%0AReason%3A%20x");
  });
});

describe("6.2 drawer limit", () => {
  it("is off unless a limit is set", () => {
    expect(overDrawerLimit({ USD: 50_000, ZWG: 0 }, settings())).toEqual([]);
    expect(overDrawerLimit({ USD: 50_000, ZWG: 0 }, settings({ drawerLimitUsd: 0 }))).toEqual([]);
  });
  it("lists each currency over its own limit; at the limit is fine", () => {
    const s = settings({ drawerLimitUsd: 20_000, drawerLimitZwg: 300_000 });
    expect(overDrawerLimit({ USD: 20_000, ZWG: 300_001 }, s)).toEqual([{ currency: "ZWG", inDrawer: 300_001, limit: 300_000 }]);
    expect(overDrawerLimit({ USD: 20_001, ZWG: 0 }, s).map((x) => x.currency)).toEqual(["USD"]);
  });
});

describe("6.2 shift difference message", () => {
  it("says which currency, how much, the reason, and where to approve", () => {
    const text = shiftDifferenceMessage({
      shopName: "Mai Chipo Tuckshop",
      shiftNumber: "SH-0007",
      cashier: "Tatenda",
      reason: "Gave too much change",
      result: { status: "counted", expected: { USD: 4_520, ZWG: 10_000 }, difference: { USD: -200, ZWG: 0 } },
    });
    expect(text).toBe(
      "Mai Chipo Tuckshop: shift SH-0007 closed by Tatenda with a difference.\nShort US$2.00 (expected US$45.20, counted US$43.20)\nReason: Gave too much change\nApprove it in Nexa Tuckshop → Cash.",
    );
  });
});

describe("6.8 end-of-day message", () => {
  it("puts the day's figures in one message, leaving out what didn't happen", () => {
    const text = endOfDayMessage({
      shopName: "Mai Chipo Tuckshop", day: "2026-12-22", salesCount: 41, revenueMinor: 18_250, grossMinor: 4_120, expensesMinor: 500, netMinor: 3_620,
      methods: [{ label: "Cash (USD)", currency: "USD", amount: 12_000 }, { label: "EcoCash (ZiG)", currency: "ZWG", amount: 53_500 }, { label: "Card", currency: "USD", amount: 0 }],
      voids: 1, discountMinor: 0, cash: { USD: 15_400, ZWG: 80_000 }, owedMinor: 2_300, lowStock: ["Bread loaf", "Sugar 2kg"], openShifts: 0,
    });
    expect(text).toBe(
      [
        "Mai Chipo Tuckshop · 2026-12-22",
        "Sales: US$182.50 (41 sales)",
        "  Cash (USD): US$120.00",
        "  EcoCash (ZiG): ZiG535.00",
        "Gross profit: US$41.20",
        "Expenses: US$5.00",
        "Net: US$36.20",
        "Cash in the shop: US$154.00 + ZiG800.00",
        "Customers owe: US$23.00",
        "Voided sales: 1",
        "Running low: Bread loaf, Sugar 2kg",
      ].join("\n"),
    );
  });
});
