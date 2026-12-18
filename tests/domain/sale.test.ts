// Characterisation tests: they pin what the till does today, so later phases change behaviour
// only on purpose. Tests labelled "today (BUG-NN)" describe a known bug and flip when it is fixed.

import { describe, expect, it } from "vitest";
import { completeSale, voidSale } from "@/lib/domain/actions";
import { summary } from "@/lib/data/selectors";
import { CASHIER, makeCtx, makeDb, pay, product, RANGE } from "../fixtures";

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

  it("today (BUG-14): accepts the same reference in lower case", () => {
    const d = makeDb({ products: [bread()] });
    completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, "ABC123")] }));
    expect(() => completeSale(d, makeCtx(), sale({ payments: [pay("ecoUsd", 110, "abc123")] }))).not.toThrow();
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

describe("void", () => {
  it("puts stock back, reverses credit and drops the sale from totals", () => {
    const d = makeDb({ products: [big()], customers: [customer()] });
    const s = completeSale(d, makeCtx(), sale({ lines: [{ productId: "big", qty: 1 }], payments: [pay("cashUsd", 500)], customerId: "c-1", allowCredit: true }));
    voidSale(d, makeCtx(), s.id, "Wrong item");
    expect(d.sales[0]).toMatchObject({ status: "voided", voidReason: "Wrong item" });
    expect(d.products[0]!.stock).toBe(5);
    expect(d.customers[0]!.balanceMinor).toBe(0);
    expect(d.customerLedger.at(-1)).toMatchObject({ kind: "payment", ref: `Void ${s.number}`, amountMinor: -780 });
    expect(summary(d, RANGE).revenue).toBe(0);
  });

  it("today (BUG-26): stores no voided-by or voided-at", () => {
    const d = makeDb({ products: [bread()] });
    const s = completeSale(d, makeCtx(), sale());
    voidSale(d, makeCtx(), s.id, "Test");
    expect(d.sales[0]).not.toHaveProperty("voidedBy");
    expect(d.sales[0]).not.toHaveProperty("voidedAt");
  });

  it("refuses to void twice", () => {
    const d = makeDb({ products: [bread()] });
    const s = completeSale(d, makeCtx(), sale());
    voidSale(d, makeCtx(), s.id, "Test");
    expect(() => voidSale(d, makeCtx(), s.id, "Again")).toThrow("Sale not found");
  });
});
