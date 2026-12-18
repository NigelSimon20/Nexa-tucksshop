import { describe, expect, it } from "vitest";
import { adjustStock, receiveStock, recordStockTake } from "@/lib/domain/actions";
import { makeCtx, makeDb, product } from "../fixtures";

const sumMovements = (d: ReturnType<typeof makeDb>, productId: string) => d.movements.filter((m) => m.productId === productId).reduce((t, m) => t + m.qty, 0);

describe("weighted-average cost on goods received", () => {
  it("blends old and new stock: 2 at 1.50 + 8 at 2.60 = 2.38", () => {
    const d = makeDb({ products: [product("oil", 300, 150, 2)] });
    receiveStock(d, makeCtx(), { supplierId: "sup-1", invoiceRef: "INV-1", items: [{ productId: "oil", qty: 8, unitCostMinor: 260 }], paid: false });
    expect(d.products[0]).toMatchObject({ avgCostMinor: 238, stock: 10 });
    expect(d.suppliers[0]!.balanceMinor).toBe(2080);
    expect(d.receipts[0]).toMatchObject({ number: "MAIN-GRN-000001", totalMinor: 2080, paid: false });
    expect(d.movements).toMatchObject([{ productId: "oil", type: "receipt", qty: 8 }]);
  });

  it("keeps average cost to hundredths of a cent: 3 at 1.00 + 7 at 1.33 = 1.231", () => {
    const d = makeDb({ products: [product("p", 200, 100, 3)] });
    receiveStock(d, makeCtx(), { supplierId: "sup-1", invoiceRef: "", items: [{ productId: "p", qty: 7, unitCostMinor: 133 }], paid: true });
    expect(d.products[0]!.avgCostMinor).toBe(123.1);
    expect(d.suppliers[0]!.balanceMinor).toBe(0);
  });

  it("ignores negative stock when blending", () => {
    const d = makeDb({ products: [product("p", 300, 100, -2)] });
    receiveStock(d, makeCtx(), { supplierId: "sup-1", invoiceRef: "", items: [{ productId: "p", qty: 5, unitCostMinor: 200 }], paid: true });
    expect(d.products[0]).toMatchObject({ avgCostMinor: 200, stock: 3 });
  });
});

describe("adjustments and stock takes", () => {
  it("records an adjustment and its movement", () => {
    const d = makeDb({ products: [product("oil", 300, 150, 3)] });
    adjustStock(d, makeCtx(), { productId: "oil", qty: -1, reason: "damaged", note: "" });
    expect(d.products[0]!.stock).toBe(2);
    expect(d.adjustments).toMatchObject([{ number: "MAIN-ADJ-000001", qty: -1, reason: "damaged" }]);
    expect(d.movements).toMatchObject([{ type: "adjustment", qty: -1 }]);
  });

  it("refuses to take out more than is in stock", () => {
    const d = makeDb({ products: [product("oil", 300, 150, 3)] });
    expect(() => adjustStock(d, makeCtx(), { productId: "oil", qty: -4, reason: "theft", note: "" })).toThrow("Only 3 in stock");
  });

  it("today (BUG-24 cause): a stock-take shortage writes a count movement but no adjustment", () => {
    const d = makeDb({ products: [product("salt", 120, 80, 10)] });
    recordStockTake(d, makeCtx(), [{ productId: "salt", counted: 6 }]);
    expect(d.products[0]!.stock).toBe(6);
    expect(d.movements).toMatchObject([{ type: "count", qty: -4 }]);
    expect(d.adjustments).toEqual([]);
    expect(d.stockTakes[0]!.lines).toEqual([{ productId: "salt", expected: 10, counted: 6 }]);
  });

  it("today (BUG-07): opening stock has no movement, so the ledger does not add up to stock", () => {
    const d = makeDb({ products: [product("oil", 300, 150, 2)] });
    receiveStock(d, makeCtx(), { supplierId: "sup-1", invoiceRef: "", items: [{ productId: "oil", qty: 8, unitCostMinor: 260 }], paid: true });
    expect(d.products[0]!.stock).toBe(10);
    expect(sumMovements(d, "oil")).toBe(8);
  });

  it("today (BUG-04 cause): movements carry no unit cost", () => {
    const d = makeDb({ products: [product("oil", 300, 150, 3)] });
    adjustStock(d, makeCtx(), { productId: "oil", qty: -1, reason: "damaged", note: "" });
    expect(d.movements[0]).not.toHaveProperty("unitCostMinor");
  });
});
