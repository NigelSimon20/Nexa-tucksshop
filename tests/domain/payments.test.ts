import { describe, expect, it } from "vitest";
import { checkPayments, type PayLine } from "@/lib/domain/payments";

const eco = (amountMinor: number, reference = "MP1"): PayLine => ({ methodName: "EcoCash (USD)", kind: "mobile_money", currency: "USD", amountMinor, requiresReference: true, reference });
const cash = (amountMinor: number, currency: "USD" | "ZWG" = "USD"): PayLine => ({ methodName: currency === "USD" ? "Cash (USD)" : "Cash (ZiG)", kind: "cash", currency, amountMinor, requiresReference: false, reference: "" });

describe("BUG-15: payment lines are checked as typed", () => {
  it("EcoCash above the amount due is an error on that line and shows no change", () => {
    // The audit: due US$4.00, EcoCash US$10.00 showed "Change US$6.00" until Complete was pressed.
    const c = checkPayments([eco(1000)], 400, 26.75, "USD");
    expect(c.lineErrors[0]).toBe("EcoCash (USD) is more than the amount still due (US$4.00). Change can only come from cash.");
    expect(c.changeMinor).toBe(0);
    expect(c.ok).toBe(false);
  });

  it("cash above the amount due is change, in the change currency", () => {
    const c = checkPayments([eco(300), cash(500)], 400, 26.75, "USD");
    expect(c).toMatchObject({ ok: true, dueMinor: 0, changeMinor: 400, lineErrors: [null, null] });
    expect(checkPayments([cash(20000, "ZWG")], 400, 26.75, "ZWG").changeMinor).toBe(20000 - 10700);
  });

  it("an electronic line is checked against what is left after the earlier electronic lines", () => {
    const c = checkPayments([eco(300), { ...eco(200, "MP2"), methodName: "Card" }], 400, 26.75, "USD");
    expect(c.lineErrors).toEqual([null, "Card is more than the amount still due (US$1.00). Change can only come from cash."]);
  });

  it("flags a missing reference and a mistyped amount", () => {
    const c = checkPayments([eco(400, ""), cash(Number.NaN)], 400, 26.75, "USD");
    expect(c.needsReference).toEqual([true, false]);
    expect(c.lineErrors[1]).toBe("Enter an amount like 10 or 10.50");
  });
});
