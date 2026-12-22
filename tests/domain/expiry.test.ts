import { describe, expect, it } from "vitest";
import { dayMonth, expiryText, sellFirst } from "@/lib/domain/expiry";

describe("6.4 expiry words", () => {
  it("says when", () => {
    expect(dayMonth("2026-12-24")).toBe("24 Dec");
    expect(expiryText(-1, "2026-12-21")).toBe("expired 21 Dec");
    expect(expiryText(0, "2026-12-22")).toBe("expires today");
    expect(expiryText(1, "2026-12-23")).toBe("expires tomorrow");
    expect(expiryText(5, "2026-12-27")).toBe("expires 27 Dec");
  });
  it("picks the soonest batch of a product", () => {
    const b = (productId: string, expiryDate: string, daysLeft: number) => ({ productId, name: productId, expiryDate, qty: 1, daysLeft, grn: "GRN-1" });
    const list = [b("milk", "2026-12-23", 1), b("bread", "2026-12-24", 2), b("milk", "2026-12-26", 4)];
    expect(sellFirst(list, "milk")?.expiryDate).toBe("2026-12-23");
    expect(sellFirst(list, "eggs")).toBeNull();
    expect(sellFirst(undefined, "milk")).toBeNull();
  });
});
