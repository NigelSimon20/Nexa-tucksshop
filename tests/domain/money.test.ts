import { describe, expect, it } from "vitest";
import { completeSale, paySupplier, receiveCustomerPayment, recordExpense, setRate } from "@/lib/domain/actions";
import { cashOnHand, summary } from "@/lib/data/selectors";
import { CASHIER, DAY, makeCtx, makeDb, pay, product, RANGE } from "../fixtures";

const owing = (balanceMinor: number) => ({ id: "c-1", name: "Baba Tendai", phone: "", creditLimitMinor: 3000, balanceMinor, lastPaymentAt: null });
const expense = (currency: "USD" | "ZWG", amountMinor: number, over = {}) => ({
  date: DAY,
  category: "Electricity",
  description: "ZESA tokens",
  currency,
  amountMinor,
  method: currency === "USD" ? "Cash (USD)" : "EcoCash (ZiG)",
  reference: null,
  ...over,
});

describe("customer payments", () => {
  it("reduces what the customer owes and writes a ledger line", () => {
    const d = makeDb({ customers: [owing(1930)] });
    receiveCustomerPayment(d, makeCtx(), "c-1", 1000, "Cash (USD)");
    expect(d.customers[0]!.balanceMinor).toBe(930);
    expect(d.customerLedger).toMatchObject([{ kind: "payment", ref: "Cash (USD)", amountMinor: -1000 }]);
  });

  it("refuses more than the customer owes", () => {
    const d = makeDb({ customers: [owing(1930)] });
    expect(() => receiveCustomerPayment(d, makeCtx(), "c-1", 1931, "Cash (USD)")).toThrow("not more than they owe");
  });

  it("today (BUG-02): ZiG 15 by EcoCash ZiG is taken off as US$15, leaving 4.30", () => {
    const d = makeDb({ customers: [owing(1930)] });
    receiveCustomerPayment(d, makeCtx(), "c-1", 1500, "EcoCash (ZiG)");
    expect(d.customers[0]!.balanceMinor).toBe(430);
  });
});

describe("supplier payments", () => {
  it("today (BUG-05): only reduces the balance; no method, ledger or cash movement", () => {
    const d = makeDb();
    d.suppliers[0]!.balanceMinor = 10860;
    const before = cashOnHand(d);
    paySupplier(d, "sup-1", 5000);
    expect(d.suppliers[0]!.balanceMinor).toBe(5860);
    expect(cashOnHand(d)).toEqual(before);
  });

  it("marks the supplier's receipts paid when the balance reaches zero", () => {
    const d = makeDb();
    d.suppliers[0]!.balanceMinor = 2080;
    d.receipts.push({ id: "g", number: "MAIN-GRN-000001", at: "", supplierId: "sup-1", invoiceRef: "", items: [], totalMinor: 2080, paid: false });
    paySupplier(d, "sup-1", 2080);
    expect(d.receipts[0]!.paid).toBe(true);
  });
});

describe("expenses and the exchange rate", () => {
  it("records an expense with the next number", () => {
    const d = makeDb();
    recordExpense(d, makeCtx(), expense("USD", 2000, { category: "Rent" }));
    expect(d.expenses[0]).toMatchObject({ number: "MAIN-EX-000001", status: "recorded", amountMinor: 2000 });
    expect(() => recordExpense(d, makeCtx(), expense("USD", 0))).toThrow("more than zero");
  });

  it("today (BUG-01): a ZiG expense is revalued when the rate changes (10.00 becomes 8.92)", () => {
    const d = makeDb();
    recordExpense(d, makeCtx(), expense("ZWG", 26750));
    expect(summary(d, RANGE).expenses).toBe(1000);
    setRate(d, makeCtx(), 30);
    expect(summary(d, RANGE).expenses).toBe(892);
  });

  it("today (BUG-11 at the data layer): a cashier can set the rate", () => {
    const d = makeDb();
    setRate(d, makeCtx(CASHIER), 30);
    expect(d.rates[0]).toMatchObject({ rate: 30, setBy: "Tatenda Chikwanha" });
  });

  it("refuses a rate of zero", () => {
    expect(() => setRate(makeDb(), makeCtx(), 0)).toThrow("above zero");
  });
});

describe("cash on hand", () => {
  it("counts cash payments less change and cash expenses, per currency", () => {
    const d = makeDb({ products: [product("bread", 110, 80, 10)] });
    completeSale(d, makeCtx(), { lines: [{ productId: "bread", qty: 1 }], customerId: null, discountMinor: 0, payments: [pay("cashUsd", 500)], changeCurrency: "USD", allowCredit: false });
    expect(cashOnHand(d)).toEqual({ USD: 110, ZWG: 0 });
    recordExpense(d, makeCtx(), expense("USD", 100, { method: "Cash (USD)" }));
    expect(cashOnHand(d)).toEqual({ USD: 10, ZWG: 0 });
  });

  it("today (BUG-06): a cash debt collection does not add to cash", () => {
    const d = makeDb({ customers: [owing(1930)] });
    receiveCustomerPayment(d, makeCtx(), "c-1", 1000, "Cash (USD)");
    expect(cashOnHand(d)).toEqual({ USD: 0, ZWG: 0 });
  });

  it("today (BUG-10): a future-dated cash expense is accepted and reduces cash now", () => {
    const d = makeDb();
    recordExpense(d, makeCtx(), expense("USD", 500, { date: "2027-06-30", method: "Cash (USD)" }));
    expect(cashOnHand(d).USD).toBe(-500);
  });
});
