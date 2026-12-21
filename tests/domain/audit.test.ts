import { describe, expect, it } from "vitest";
import { describeAudit } from "@/lib/audit";
import { AT, makeDb, product } from "../fixtures";

const entry = (action: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null) => ({ id: "a", at: AT, userId: "u", action, entity: "x", entityId: null, before, after });

describe("SEC-8: audit log lines", () => {
  const db = makeDb({ products: [product("bread", 100, 80, 5, { name: "Bread" })] });
  it("say what changed in plain words", () => {
    expect(describeAudit(entry("product.price", { price_minor: 100 }, { name: "Bread", price_minor: 120 }), db)).toBe("Price of Bread: US$1.00 → US$1.20");
    expect(describeAudit(entry("sale.void", null, { number: "S-1", total_minor: 250, void_reason: "Rang up twice" }), db)).toBe("Voided sale S-1 (US$2.50): Rang up twice");
    expect(describeAudit(entry("staff.update", { full_name: "T", role: "cashier", status: "active", must_change_password: false }, { full_name: "T", role: "manager", status: "active", must_change_password: false }), db)).toBe("Changed T: role: cashier → manager");
    expect(describeAudit(entry("shop.settings", { settings: { requireShift: true } }, { settings: { requireShift: false } }), db)).toBe("Changed shop settings: requireShift: true → false");
  });
});
