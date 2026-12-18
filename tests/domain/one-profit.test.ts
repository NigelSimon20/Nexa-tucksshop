// BUG-03: the Dashboard and the Profit and loss report must show the same net profit. They do as
// long as both take it from profitForPeriod; this guards against a screen working it out again.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("BUG-03: one profit function", () => {
  for (const page of ["src/app/(app)/dashboard/page.tsx", "src/app/(app)/reports/page.tsx"]) {
    it(`${page} takes net profit from profitForPeriod`, () => {
      const src = read(page);
      expect(src).toContain("profitForPeriod(db, range, cashier || undefined)");
      expect(src).not.toMatch(/\bsummary\(db/);
    });
  }

  it("summary() no longer offers a net figure", () => {
    expect(read("src/lib/data/selectors.ts")).not.toMatch(/\bnet:/);
  });
});
