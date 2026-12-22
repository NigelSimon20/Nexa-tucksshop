// RT-10 to RT-13: the product import plan.
import { describe, expect, it } from "vitest";
import { planImport, planSummary, rejectedRows } from "@/lib/domain/productImport";
import { product } from "../fixtures";

const bread = product("p-bread", 100, 75, 20, { sku: "P-00001", barcode: "60010001", name: "QA Bread", category: "Bakery" });
const sugar = product("p-sugar", 260, 88.3333, 8, { sku: "P-00002", barcode: "60010002", name: "Sugar 2kg", category: "" });
const HEAD = ["sku", "barcode", "name", "category", "price (USD)", "avg_cost (USD)", "stock", "reorder_at", "favourite"];

describe("product import", () => {
  it("RT-10: a new product's stock becomes its opening stock at the imported cost", () => {
    const p = planImport([bread], [HEAD, ["", "", "Mazoe 2L", "Drinks", "3.50", "2.80", "12", "", ""], ["", "", "Salt 1kg", "", "1.20", "0.80", "6", "2", "yes"]]);
    expect(p.creates.map((c) => [c.name, c.stock, c.avgCostMinor])).toEqual([["Mazoe 2L", 12, 280], ["Salt 1kg", 6, 80]]);
    expect(p.creates[1]).toMatchObject({ reorderAt: 2, favourite: true, category: "Other" });
  });

  it("RT-10: stock is not applied to an existing product, and the result says so", () => {
    const p = planImport([bread], [HEAD, ["P-00001", "60010001", "QA Bread", "Bakery", "1.10", "0.75", "50", "0", "no"]]);
    expect(p.updates).toHaveLength(1);
    expect(p.updates[0]!.next.stock).toBe(20);
    expect(p.notes).toEqual(["Stock in the file was not applied to 1 existing product: stock changes go through a count or adjustment."]);
  });

  it("RT-11: every rejected row says why", () => {
    const p = planImport([bread, sugar], [
      HEAD,
      ["P-00002", "60010001", "Sugar 2kg", "", "2.60", "", "", "", ""],
      ["", "", "Eggs", "", "-1.00", "", "", "", ""],
      ["P-00002", "", "", "", "", "0.95", "", "", ""],
      ["", "", "", "", "1.00", "", "", "", ""],
      ["", "", "Rice", "", "abc", "", "", "", ""],
      ["", "", "Beans", "", "1.00", "", "2.5", "", ""],
    ]);
    expect(p.errors.map((e) => e.reason)).toEqual([
      "Row 2: barcode 60010001 is already used by QA Bread",
      "Row 3: price can't be negative",
      "Row 4: cost can only change through Correct cost",
      "Row 5: name is empty",
      'Row 6: price "abc" isn\'t an amount like 1.50',
      'Row 7: stock "2.5" must be a whole number',
    ]);
    expect(rejectedRows(p)[0]).toEqual([...HEAD, "reason"]);
    expect(rejectedRows(p)[1]).toEqual(["P-00002", "60010001", "Sugar 2kg", "", "2.60", "", "", "", "", "Row 2: barcode 60010001 is already used by QA Bread"]);
  });

  it("RT-12: the preview counts new, updated and rejected rows", () => {
    const p = planImport([bread], [HEAD, ["", "", "A", "", "1.00", "", "", "", ""], ["", "", "B", "", "1.00", "", "", "", ""], ["P-00001", "", "", "", "1.20", "", "", "", ""], ["", "", "", "", "", "", "", "", "x"], ["", "", "C", "", "-2", "", "", "", ""]]);
    expect(planSummary(p)).toBe("2 new · 1 update · 2 errors");
  });

  it("RT-13: matches by SKU, then barcode, then name", () => {
    const rename = planImport([bread, sugar], [["sku", "name", "price"], ["P-00002", "Sugar 2kg (brown)", "2.60"]]);
    expect(rename.updates[0]).toMatchObject({ product: { id: "p-sugar" }, changes: ["name"] });
    const byBarcode = planImport([bread, sugar], [["barcode", "name", "price"], ["60010001", "Bread loaf", "1.00"]]);
    expect(byBarcode.updates[0]).toMatchObject({ product: { id: "p-bread" }, changes: ["name"] });
    const byName = planImport([bread, sugar], [["name", "price"], ["QA Bread", "1.05"]]);
    expect(byName.updates[0]).toMatchObject({ product: { id: "p-bread" }, changes: ["price"] });
  });

  it("RT-13: empty or missing columns keep the product's values; a blank category is not overwritten with Groceries", () => {
    const p = planImport([bread, sugar], [["sku", "category", "price"], ["P-00002", "", "2.70"], ["P-00001", "", ""]]);
    expect(p.updates).toHaveLength(1);
    expect(p.updates[0]!.next).toMatchObject({ category: "", barcode: "60010002", reorderAt: 0, priceMinor: 270 });
    expect(p.unchanged).toBe(1);
  });

  it("the same product twice in a file is refused the second time", () => {
    const p = planImport([bread], [["sku", "price"], ["P-00001", "1.10"], ["P-00001", "1.20"]]);
    expect(p.errors.map((e) => e.reason)).toEqual(["Row 3: same product as row 2 (QA Bread)"]);
  });
});
