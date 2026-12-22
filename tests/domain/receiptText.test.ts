import { describe, expect, it } from "vitest";
import { asciiOnly, escpos, receiptLines, receiptMessage } from "@/lib/domain/receiptText";
import type { DB, Sale } from "@/lib/types";

const db = {
  shop: { name: "Mai Chipo Tuckshop", code: "maichipo", phone: "0772 123 456", address: "Glen View 3" },
  settings: { receiptWidth: "58", maxDiscountPct: 10, requireShift: true, receiptFooter: "", vatRegistered: false, tin: "" },
  users: [{ id: "u1", fullName: "Tatenda", login: "tatenda", phone: null, role: "cashier", status: "active", lastLoginAt: null }],
  customers: [],
} as unknown as DB;
const sale = {
  id: "s1", number: "MAIN-S-000123", at: "2026-12-22T08:30:00Z", cashierId: "u1", customerId: null, status: "completed", discountMinor: 0, totalMinor: 285, creditMinor: 0,
  changeMinor: 215, changeCurrency: "USD",
  items: [
    { productId: "p1", name: "Bread loaf", qty: 1, unitPriceMinor: 185, unitCostMinor: 140 },
    { productId: "p2", name: "Sugar loose", qty: 0.75, unitPriceMinor: 133, unitCostMinor: 100 },
  ],
  payments: [{ methodId: "m", methodName: "Cash (USD)", kind: "cash", currency: "USD", amountMinor: 500, reference: null }],
} as unknown as Sale;

describe("6.6 receipt as text", () => {
  it("fits 32 columns on 58 mm paper, with amounts flush right", () => {
    const lines = receiptLines(db, sale);
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
    expect(lines).toContain("  1 x US$1.85            US$1.85");
    expect(lines).toContain("  0.75 x US$1.33         US$1.00");
    expect(lines).toContain("TOTAL                    US$2.85");
    expect(lines).toContain("CHANGE                   US$2.15");
    expect(lines.at(-1)).toBe("Not a fiscal tax invoice.");
  });
  it("is monospace on WhatsApp", () => {
    expect(receiptMessage(db, sale)).toMatch(/^```\n {7}Mai Chipo Tuckshop\n[\s\S]*\n```$/);
  });
  it("sends plain ASCII to the printer, then feeds and cuts", () => {
    expect(asciiOnly("2 × Mazoe – Orange · ZiG")).toBe("2 x Mazoe - Orange . ZiG");
    const bytes = escpos(["Hi"]);
    expect([...bytes]).toEqual([0x1b, 0x40, 0x48, 0x69, 0x0a, 0x1b, 0x64, 0x04, 0x1d, 0x56, 0x01]);
  });
});
