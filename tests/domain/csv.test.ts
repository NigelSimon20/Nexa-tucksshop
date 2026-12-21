import { describe, expect, it } from "vitest";
import { guardCell, minorToPlain, parseCsv, toCsv, unguardCell } from "@/lib/csv";

describe("CSV", () => {
  it("quotes cells with commas, quotes and newlines, and parses them back", () => {
    const rows = [["Name", "Note"], ["Bread, white", 'He said "hi"\nbye']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("BUG-22: amounts are plain numbers, the currency is in the header", () => {
    const out = toCsv([
      ["Product", "Revenue", "Margin"],
      ["Bread", { minor: 26800, currency: "USD" }, { pct: 12.345 }],
      ["Milk", { minor: 123456789, currency: "USD" }, { pct: -5 }],
      ["Refund", { minor: -150, currency: "USD" }, { pct: 0 }],
    ]);
    expect(out.split("\r\n")).toEqual(["Product,Revenue (USD),Margin (%)", "Bread,268.00,12.3", "Milk,1234567.89,-5.0", "Refund,-1.50,0.0"]);
  });

  it("BUG-22: ZiG columns say ZiG; mixed columns keep their plain name", () => {
    expect(toCsv([["A"], [{ minor: 100, currency: "ZWG" }]])).toBe("A (ZiG)\r\n1.00");
    expect(toCsv([["A"], [{ minor: 100, currency: "ZWG" }], [{ minor: 5, currency: "USD" }]])).toBe("A\r\n1.00\r\n0.05");
  });

  it("minorToPlain uses integer arithmetic", () => {
    expect(minorToPlain(1)).toBe("0.01");
    expect(minorToPlain(-1)).toBe("-0.01");
    expect(minorToPlain(29)).toBe("0.29");
    expect(minorToPlain(100000000005)).toBe("1000000000.05");
  });

  it("BUG-23: text that looks like a formula gets a leading apostrophe; numbers are left alone", () => {
    const out = toCsv([["a", "b", "c", "d", "e", "f", "g"], ['=HYPERLINK("x")', "+1", "-2", "@a", "\tx", -3, { minor: -250, currency: "USD" }]]);
    expect(out.split("\r\n")[1]).toBe(`"'=HYPERLINK(""x"")",'+1,'-2,'@a,'\tx,-3,-2.50`);
  });

  it("BUG-23: a guarded cell reads back as typed, and the BOM is ignored by the parser", () => {
    for (const s of ["=1+1", "+263 77", "-", "@home", "plain", "'quoted"]) expect(unguardCell(guardCell(s))).toBe(s);
    expect(parseCsv("﻿name,price\nBread,1.00")).toEqual([["name", "price"], ["Bread", "1.00"]]);
  });
});
