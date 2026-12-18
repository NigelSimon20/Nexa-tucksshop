import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/csv";

describe("CSV", () => {
  it("quotes cells with commas, quotes and newlines, and parses them back", () => {
    const rows = [["Name", "Note"], ["Bread, white", 'He said "hi"\nbye']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("today (BUG-23): leaves formula-looking cells as they are and adds no BOM", () => {
    const out = toCsv([["=HYPERLINK(\"x\")", "+1", "-2", "@a"]]);
    expect(out.startsWith("﻿")).toBe(false);
    expect(out).toBe('"=HYPERLINK(""x"")",+1,-2,@a');
  });
});
