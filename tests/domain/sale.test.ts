// The offline copy of the till's sale (src/lib/domain/actions.ts). It must agree with the database
// function complete_sale (tests/db/sale.test.ts) on totals, change, credit and refusals.
// Tests labelled "today (BUG-NN)" describe a known bug and flip when it is fixed.

import { describe, expect, it } from "vitest";
import { canVoid, completeSale, normaliseRef, scanLookup, syncStockAlert } from "@/lib/domain/actions";
import { AT, CASHIER, OWNER, makeCtx, makeDb, pay, product } from "../fixtures";

const bread = () => product("bread", 110, 80, 40);
const sugar = () => product("sugar", 250, 190, 20);
const big = () => product("big", 1280, 900, 5);
const customer = (balanceMinor = 0) => ({ id: "c-1", name: "Mai Ruvimbo", phone: "", creditLimitMinor: 3000, balanceMinor, lastPaymentAt: null });

const sale = (over: Partial<Parameters<typeof completeSale>[2]> = {}) => ({
  lines: [{ productId: "bread", qty: 1 }],
  customerId: null,
  discountMinor: 0,
  payments: [pay("cashUsd", 110)],
  changeCurrency: "USD" as const,
  allowCredit: false,
  ...over,
});

describe("sale totals", () => {
  it("adds lines at the product price, takes off the discount and records cost at average cost", () => {
    const d = makeDb({ products: [bread(), sugar()] });
    const s = completeSale(d, makeCtx(), sale({ lines: [{ productId: "bread", qty: 2 }, { productId: "sugar", qty: 1 }], discountMinor: 20, payments: [pay("cashUsd", 500)] }));
    expect(s.totalMinor).toBe(450);
    expect(s.items.map((i) => [i.unitPriceMinor, i.unitCostMinor])).toEqual([[110, 80], [250, 190]]);
    expect(s.changeMinor).toBe(50);
    expect(s.number).toBe("MAIN-S-000001");
    expect(s.rate).toBe(26.75);
    expect(d.products.map((p) => p.stock)).toEqual([38, 19]);
    expect(d.movements.map((m) => [m.productId, m.type, m.qty])).toEqual([["bread", "sale", -2], ["sugar", "sale", -1]]);
  });

  it("refuses a discount larger than the sale", () => {
    const d = makeDb({ products: [bread()] });
    expect(() => completeSale(d, makeCtx(), sale({ discountMinor: 111 }))).toThrow("Discount is larger than the sale");
  });

  it("refuses an empty sale and a signed-out user", () => {
    const d = makeDb({ products: [bread()] });
    expect(() => completeSale(d, makeCtx(), sale({ lines: [] }))).toThrow("The sale is empty");
    expect(() => completeSale(d, makeCtx(null), sale())).toThrow("Sign in first");
  });

  it("refuses to sell without an open shift when the shop requires one", () => {
    const d = makeDb({ products: [bread()] });
    d.settings.requireShift = true;
    expect(() => completeSale(d, makeCtx(CASHIER), sale())).toThrow("Open a shift before taking cash.");
  });
});

describe("change and split payments", () => {
  it("gives USD change from a split EcoCash + cash payment", () => {
    const d = makeDb({ products: [big()] });
    const s = completeSale(d, makeCtx(), sale({ lines: [{ productId: "big", qty: 1 }], payments: [pay("ecoUsd", 500, "MP1"), pay("cashUsd", 1000)] }));
    expect(s.changeMinor).toBe(220);
    expect(s.changeCurrency).toBe("USD");
  });

  it("works ZiG change out in ZiG, so a ZiG50 note for a US$1.10 loaf gives ZiG20.57 at 26.75", () => {
    const d = makeDb({ products: [bread()] });
    const s = completeSale(d, makeCtx(), sale({ payments: [pay("cashZwg", 5000)], changeCurrency: "ZWG" }));
    // 1.10 × 26.75 = 29.425 → ZiG29.43 due, so 50.00 − 29.43 = 20.57
    expect(s.changeMinor).toBe(2057);
  });

  it("refuses an electronic payment above the amount due (change only comes from cash)", () => {
    const d = makeDb({ products: [bread()] });
    expect(() => completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 200, "MP1")] }))).toThrow("more than the amount still due");
  });

  it("requires a reference for EcoCash", () => {
    const d = makeDb({ products: [bread()] });
    expect(() => completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110)] }))).toThrow("Enter the EcoCash (USD) reference");
  });

  it("refuses an EcoCash reference already used on another sale", () => {
    const d = makeDb({ products: [bread()] });
    completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, "ABC123")] }));
    expect(() => completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, "ABC123")] }))).toThrow("already been used");
  });

  it("BUG-14: refuses abc123 after ABC123, and a copy with spaces", () => {
    const d = makeDb({ products: [bread()] });
    const first = completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, " ABC123 ")] }));
    expect(first.payments[0]!.reference).toBe("ABC123");
    expect(() => completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, "abc123")] }))).toThrow("reference ABC123 has already been used");
    expect(() => completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, "AB C123")] }))).toThrow("already been used");
  });

  it("BUG-14: normaliseRef trims, upper-cases and removes spaces", () => {
    expect(normaliseRef(" ab c\t123 ")).toBe("ABC123");
    expect(normaliseRef(undefined)).toBe("");
  });
});

describe("credit", () => {
  it("refuses a short payment with no customer", () => {
    const d = makeDb({ products: [big()] });
    expect(() => completeSale(d, makeCtx(), sale({ lines: [{ productId: "big", qty: 1 }], payments: [pay("cashUsd", 500)] }))).toThrow("Payment is short");
  });

  it("puts the unpaid balance on the customer's account and ledger", () => {
    const d = makeDb({ products: [big()], customers: [customer()] });
    const s = completeSale(d, makeCtx(), sale({ lines: [{ productId: "big", qty: 1 }], payments: [pay("cashUsd", 500)], customerId: "c-1", allowCredit: true }));
    expect(s.creditMinor).toBe(780);
    expect(s.changeMinor).toBe(0);
    expect(d.customers[0]!.balanceMinor).toBe(780);
    expect(d.customerLedger).toMatchObject([{ customerId: "c-1", kind: "sale", ref: s.number, amountMinor: 780 }]);
  });

  it("refuses credit above the customer's limit", () => {
    const d = makeDb({ products: [big()], customers: [customer(2500)] });
    expect(() =>
      completeSale(d, makeCtx(), sale({ lines: [{ productId: "big", qty: 1 }], payments: [pay("cashUsd", 500)], customerId: "c-1", allowCredit: true })),
    ).toThrow("credit limit would be exceeded");
  });
});

describe("BUG-26: who may void a sale", () => {
  const sale = { id: "s1", number: "S-1", at: AT, cashierId: CASHIER.id, customerId: null, items: [], discountMinor: 0, totalMinor: 100, payments: [], changeMinor: 0, changeCurrency: "USD" as const, creditMinor: 0, rate: 26.75, status: "completed" as const };
  const at = (min: number) => Date.parse(AT) + min * 60_000;
  it("the cashier who made it, for 5 minutes; an owner any time; never a voided sale", () => {
    expect(canVoid(sale, CASHIER, at(4))).toBe(true);
    expect(canVoid(sale, CASHIER, at(6))).toBe(false);
    expect(canVoid(sale, { ...CASHIER, id: "other" }, at(1))).toBe(false);
    expect(canVoid(sale, OWNER, at(600))).toBe(true);
    expect(canVoid({ ...sale, status: "voided" }, OWNER, at(1))).toBe(false);
  });
});

describe("BUG-17: the scan box", () => {
  const eggs = product("eggs", 100, 80, 5, { name: "Eggs", barcode: "6001234500017" });
  const bread = product("bread", 110, 80, 0, { name: "Bread", barcode: "6001234500024" });
  const bun = product("bun", 50, 30, 9, { name: "Bread bun", barcode: "" });
  it("finds a barcode, says which barcode was not found, and never matches a code by name", () => {
    expect(scanLookup([eggs, bread, bun], "6001234500017")).toEqual({ kind: "add", product: eggs });
    expect(scanLookup([eggs, bread, bun], " 99999999 ")).toEqual({ kind: "not_found", message: "Barcode 99999999 not found" });
    // The audit typed a second code onto a miss: "999999996001234500017". It is not found, not added.
    expect(scanLookup([eggs], "999999996001234500017").kind).toBe("not_found");
  });
  it("says when the product is out of stock, and asks to tap when a name matches several", () => {
    expect(scanLookup([eggs, bread, bun], "6001234500024")).toEqual({ kind: "out", product: bread });
    expect(scanLookup([eggs, bread, bun], "brea")).toEqual({ kind: "many", message: "2 products match “brea”. Tap one." });
    expect(scanLookup([eggs, bread, bun], "bun")).toEqual({ kind: "add", product: bun });
  });
});

describe("BUG-19/31: sale counts", () => {
  it("never counts voided sales, and names them beside the count", async () => {
    const { saleCount } = await import("@/lib/format");
    expect(saleCount(34, 1)).toBe("34 sales · 1 voided");
    expect(saleCount(1)).toBe("1 sale");
    expect(saleCount(0, 0)).toBe("0 sales");
  });
});

describe("BUG-28: stock alerts follow the stock", () => {
  it("one alert per product, kept current, resolved when stock rises above the level", () => {
    const p = product("bread", 100, 80, 10, { reorderAt: 5 });
    const d = makeDb({ products: [p] });
    syncStockAlert(d, p, AT);
    expect(d.notifications).toHaveLength(0);
    p.stock = 4;
    syncStockAlert(d, p, AT);
    p.stock = 3;
    syncStockAlert(d, p, AT);
    expect(d.notifications).toHaveLength(1);
    expect(d.notifications[0]).toMatchObject({ kind: "low_stock", body: "3 left (reorder at 5)." });
    expect(d.notifications[0]!.resolvedAt).toBeFalsy();
    d.notifications[0]!.read = true;
    p.stock = 0;
    syncStockAlert(d, p, AT);
    expect(d.notifications[0]).toMatchObject({ kind: "out_of_stock", read: false });
    p.stock = 12;
    syncStockAlert(d, p, AT);
    expect(d.notifications[0]).toMatchObject({ resolvedAt: AT, read: true });
    p.stock = 2;
    syncStockAlert(d, p, AT);
    expect(d.notifications.filter((n) => !n.resolvedAt)).toHaveLength(1);
    expect(d.notifications).toHaveLength(2);
  });

  it("a sale below the level adds one alert, not one per sale", () => {
    const d = makeDb({ products: [product("bread", 100, 80, 4, { reorderAt: 5 })] });
    const ctx = makeCtx();
    completeSale(d, ctx, sale({ payments: [pay("cashUsd", 100)] }));
    completeSale(d, ctx, sale({ payments: [pay("cashUsd", 100)] }));
    expect(d.notifications).toHaveLength(1);
    expect(d.notifications[0]!.body).toBe("2 left (reorder at 5).");
  });
});
