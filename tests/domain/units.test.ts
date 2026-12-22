import { describe, expect, it } from "vitest";
import { bulkText, lineTotal, parseQty, qtyText, unitPrice } from "@/lib/domain/units";
import { money } from "@/lib/format";

describe("6.3 units and packs", () => {
  it("rounds each line to whole cents like the database", () => {
    expect(lineTotal(0.75, 133)).toBe(100); // 99.75
    expect(lineTotal(0.125, 100)).toBe(13); // 12.5 → 13 (half away from zero)
    expect(lineTotal(1.005, 100)).toBe(101); // 100.5, no floating-point slip
    expect(lineTotal(3, 45)).toBe(135);
    expect(lineTotal(-0.125, 100)).toBe(-13);
  });
  it("uses the bulk price from the pack size up", () => {
    const cola = { priceMinor: 50, packSize: 24, bulkPriceMinor: 45 };
    expect(unitPrice(cola, 23)).toBe(50);
    expect(unitPrice(cola, 24)).toBe(45);
    expect(unitPrice({ priceMinor: 50, packSize: null, bulkPriceMinor: null }, 100)).toBe(50);
    expect(bulkText(cola, money)).toBe("24 or more: US$0.45 each");
    expect(bulkText({ priceMinor: 50, packSize: 24, bulkPriceMinor: null }, money)).toBeNull();
  });
  it("reads and shows quantities", () => {
    expect(parseQty("0.75", true)).toBe(0.75);
    expect(parseQty("1,5", true)).toBe(1.5);
    expect(parseQty("0.7505", true)).toBeNaN();
    expect(parseQty("1.5", false)).toBeNaN();
    expect(parseQty("3", false)).toBe(3);
    expect(qtyText(0.75, "kg")).toBe("0.75 kg");
    expect(qtyText(2, "pcs")).toBe("2");
    expect(qtyText(1.5)).toBe("1.5");
  });
});
