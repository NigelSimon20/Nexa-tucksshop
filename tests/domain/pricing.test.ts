import { describe, expect, it } from "vitest";
import { belowCostWarning, costCorrectionEffect, costText, marginPct, parseCost } from "@/lib/domain/pricing";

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

describe("RT-03: cost correction preview", () => {
  it("shows no effect before anything is typed, or when the stored 4-decimal cost is typed", () => {
    expect(costCorrectionEffect(8, 88.3333, "")).toBe(0);
    expect(costCorrectionEffect(8, 88.33, costText(88.33))).toBe(0);
    expect(costText(88.33)).toBe("0.8833");
  });
  it("is the stock on hand times the change", () => {
    expect(costCorrectionEffect(8, 205, "2.96")).toBe(728);
    expect(costCorrectionEffect(-3, 205, "2.96")).toBe(0);
  });
  it("reads costs to 4 decimals", () => {
    expect(parseCost("0.8833")).toBe(88.33);
    expect(parseCost("1.2")).toBe(120);
    expect(parseCost("1.23456")).toBeNaN();
  });
});
