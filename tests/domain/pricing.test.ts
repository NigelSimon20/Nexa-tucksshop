import { describe, expect, it } from "vitest";
import { belowCostWarning, marginPct } from "@/lib/domain/pricing";

describe("BUG-20: price below cost", () => {
  it("warns with the negative margin", () => {
    expect(belowCostWarning(75, 100)).toBe("Price is below cost (−33% margin)");
    expect(belowCostWarning(50, 100)).toBe("Price is below cost (−100% margin)");
  });
  it("is quiet at or above cost, or with no cost", () => {
    expect(belowCostWarning(100, 100)).toBeNull();
    expect(belowCostWarning(120, 100)).toBeNull();
    expect(belowCostWarning(100, 0)).toBeNull();
  });
  it("handles a zero price", () => {
    expect(belowCostWarning(0, 100)).toBe("Price is below cost (sold for nothing)");
    expect(marginPct(0, 100)).toBeNull();
  });
  it("margin matches the Products table", () => {
    expect(marginPct(100, 80)).toBeCloseTo(20);
  });
});
