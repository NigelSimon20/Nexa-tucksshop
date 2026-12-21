// complete_sale and void_sale in Postgres. The same cases as tests/domain/sale.test.ts, so the
// database gives the same answers the browser-only app gave, plus the Phase 1 guarantees:
// one transaction, and retries of the same outbox item never make a second sale.

import { beforeAll, describe, expect, it } from "vitest";
import { addCustomer, addProduct, call, makeShop, product, saleInput, type TestShop } from "./helpers";

let s: TestShop;
let bread: string;
let sugar: string;
let big: string;

beforeAll(async () => {
  s = await makeShop();
  bread = await addProduct(s, "Bread", 110, 80, 400);
  sugar = await addProduct(s, "Sugar", 250, 190, 200);
  big = await addProduct(s, "Big", 1280, 900, 50);
});

const cash = (amount: number) => ({ method_id: s.method["cash-usd"]!, amount_minor: amount });
const eco = (amount: number, reference?: string) => ({ method_id: s.method["eco-usd"]!, amount_minor: amount, reference });
type SaleJson = { id: string; number: string; totalMinor: number; changeMinor: number; changeCurrency: string; creditMinor: number; rate: number; items: { unitPriceMinor: number; unitCostMinor: number }[] };

describe("sale totals", () => {
  it("prices lines from the database, takes off the discount and records cost at average cost", async () => {
    const before = [(await product(s, bread)).stock, (await product(s, sugar)).stock];
    const sale = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[bread, 2], [sugar, 1]], [cash(500)], { discount_minor: 0 }) });
    expect(sale.totalMinor).toBe(470);
    expect(sale.changeMinor).toBe(30);
    expect(Number(sale.rate)).toBe(26.75);
    expect(sale.number).toMatch(/^MAIN-S-\d{6}$/);
    // Cashiers do not see costs
    expect(sale.items.map((i) => i.unitCostMinor)).toEqual([null, null]);
    expect([(await product(s, bread)).stock, (await product(s, sugar)).stock]).toEqual([before[0]! - 2, before[1]! - 1]);
  });

  it("lets a manager give a discount and shows them the cost", async () => {
    const sale = await call<SaleJson>(s.owner, "complete_sale", { p: saleInput([[bread, 2], [sugar, 1]], [cash(500)], { discount_minor: 20 }) });
    expect(sale.totalMinor).toBe(450);
    expect(sale.items.map((i) => Number(i.unitCostMinor))).toEqual([80, 190]);
  });

  it("refuses a cashier discount above the shop's limit (0% here)", async () => {
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [cash(110)], { discount_minor: 10 }) })).rejects.toThrow("Discount is above");
  });

  it("refuses a discount larger than the sale, and an empty sale", async () => {
    await expect(call(s.owner, "complete_sale", { p: saleInput([[bread, 1]], [cash(110)], { discount_minor: 111 }) })).rejects.toThrow("Discount is larger than the sale");
    await expect(call(s.owner, "complete_sale", { p: saleInput([], [cash(110)]) })).rejects.toThrow("The sale is empty");
  });
});

describe("change and split payments", () => {
  it("gives US$2.20 change from EcoCash 5.00 + cash 10.00 on 12.80", async () => {
    const sale = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[big, 1]], [eco(500, `MP-${crypto.randomUUID()}`), cash(1000)]) });
    expect(sale.changeMinor).toBe(220);
  });

  it("gives ZiG20.57 change from a ZiG50 note for a US$1.10 loaf at 26.75", async () => {
    const sale = await call<SaleJson>(s.cashier, "complete_sale", {
      p: saleInput([[bread, 1]], [{ method_id: s.method["cash-zwg"]!, amount_minor: 5000 }], { change_currency: "ZWG" }),
    });
    expect([sale.changeMinor, sale.changeCurrency]).toEqual([2057, "ZWG"]);
  });

  it("refuses EcoCash above the amount due, and EcoCash without a reference", async () => {
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [eco(200, "MP-X1")]) })).rejects.toThrow("more than the amount still due");
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [eco(110)]) })).rejects.toThrow("Enter the EcoCash (USD) reference");
  });

  describe("BUG-14: a payment reference is used once per method", () => {
    const card = (amount: number, reference: string) => ({ method_id: s.method["card"]!, amount_minor: amount, reference });
    const sell = (pay: ReturnType<typeof eco>[]) => call<{ id: string }>(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], pay) });

    it("abc123 after ABC123 is refused, and so is a copy with spaces", async () => {
      const ref = `ABC${Date.now()}`;
      await sell([eco(110, ref)]);
      await expect(sell([eco(110, ref.toLowerCase())])).rejects.toThrow(`EcoCash (USD) reference ${ref} has already been used`);
      await expect(sell([eco(110, ` ${ref.slice(0, 3)} ${ref.slice(3)} `)])).rejects.toThrow("already been used");
    });

    it("keeps the reference in its normal form", async () => {
      const ref = `nrm${Date.now()}`;
      const sale = await sell([eco(110, ` ${ref} `)]);
      const { data } = await s.admin.from("sale_payments").select("reference").eq("sale_id", sale.id);
      expect(data).toEqual([{ reference: ref.toUpperCase() }]);
    });

    it("the same reference with a different method is allowed", async () => {
      const ref = `DIF${Date.now()}`;
      await sell([eco(110, ref)]);
      await expect(sell([card(110, ref)])).resolves.toBeTruthy();
    });

    it("refuses the same reference twice in one sale", async () => {
      const ref = `TWO${Date.now()}`;
      await expect(call(s.cashier, "complete_sale", { p: saleInput([[sugar, 1]], [eco(100, ref), eco(100, ref.toLowerCase())]) })).rejects.toThrow("entered twice");
    });

    it("voiding a sale frees its reference", async () => {
      const ref = `VOID${Date.now()}`;
      const sale = await sell([eco(110, ref)]);
      await call(s.owner, "void_sale", { p_id: sale.id, p_reason: "Wrong customer" });
      await expect(sell([eco(110, ref)])).resolves.toBeTruthy();
    });

    it("the database refuses a duplicate even when written directly", async () => {
      const ref = `IDX${Date.now()}`;
      const sale = await sell([eco(110, ref)]);
      const cols = "shop_id, sale_id, method_id, method_name, kind, currency, amount_minor";
      const { data: first } = await s.admin.from("sale_payments").select(cols).eq("sale_id", sale.id).single();
      const { error } = await s.admin.from("sale_payments").insert({ ...first!, line: 2, reference: ref.toLowerCase() });
      expect(error?.code).toBe("23505");
    });
  });

  it("ignores a price sent by the client", async () => {
    const p = saleInput([[bread, 1]], [cash(110)]);
    (p.lines[0] as Record<string, unknown>).unit_price_minor = 1;
    const sale = await call<SaleJson>(s.cashier, "complete_sale", { p });
    expect(sale.totalMinor).toBe(110);
  });
});

describe("credit", () => {
  it("puts the unpaid balance on the customer's account and ledger", async () => {
    const c = await addCustomer(s);
    const sale = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[big, 1]], [cash(500)], { customer_id: c, allow_credit: true }) });
    expect(sale.creditMinor).toBe(780);
    const { data: cust } = await s.admin.from("customers").select("balance_minor").eq("id", c).single();
    expect(cust!.balance_minor).toBe(780);
    const { data: ledger } = await s.admin.from("customer_ledger").select("kind, ref, amount_minor").eq("customer_id", c);
    expect(ledger).toEqual([{ kind: "sale", ref: sale.number, amount_minor: 780 }]);
  });

  it("refuses a short payment without a customer, and credit above the limit", async () => {
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[big, 1]], [cash(500)]) })).rejects.toThrow("Payment is short");
    const c = await addCustomer(s, 2500);
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[big, 1]], [cash(500)], { customer_id: c, allow_credit: true }) })).rejects.toThrow("credit limit would be exceeded");
  });
});

describe("one transaction", () => {
  it("a refused sale changes nothing: no sale, no stock movement, no number used", async () => {
    const before = await product(s, big);
    const { count: salesBefore } = await s.admin.from("sales").select("id", { count: "exact", head: true }).eq("shop_id", s.shopId);
    const c = await addCustomer(s, 2900);
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[big, 1]], [cash(100)], { customer_id: c, allow_credit: true }) })).rejects.toThrow();
    const { count: salesAfter } = await s.admin.from("sales").select("id", { count: "exact", head: true }).eq("shop_id", s.shopId);
    expect(salesAfter).toBe(salesBefore);
    expect((await product(s, big)).stock).toBe(before.stock);
  });

  it("writes the sale, its items, payments, stock movements and cash movements together", async () => {
    const sale = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [cash(200)]) });
    const [items, pays, moves, cashMoves] = await Promise.all([
      s.admin.from("sale_items").select("id").eq("sale_id", sale.id),
      s.admin.from("sale_payments").select("id").eq("sale_id", sale.id),
      s.admin.from("stock_movements").select("qty, type").eq("ref", sale.number).eq("shop_id", s.shopId),
      s.admin.from("cash_movements").select("kind, amount_minor").eq("ref", sale.number).eq("shop_id", s.shopId).order("amount_minor"),
    ]);
    expect(items.data).toHaveLength(1);
    expect(pays.data).toHaveLength(1);
    expect(moves.data).toEqual([{ qty: -1, type: "sale" }]);
    expect(cashMoves.data).toEqual([{ kind: "change", amount_minor: -90 }, { kind: "sale", amount_minor: 200 }]);
  });
});

describe("outbox retries", () => {
  it("sending the same client_tx_id twice makes one sale and returns it both times", async () => {
    const p = saleInput([[bread, 3]], [cash(330)]);
    const before = (await product(s, bread)).stock;
    const first = await call<SaleJson>(s.cashier, "complete_sale", { p });
    const second = await call<SaleJson>(s.cashier, "complete_sale", { p });
    expect(second.id).toBe(first.id);
    expect(second.number).toBe(first.number);
    const { count } = await s.admin.from("sales").select("id", { count: "exact", head: true }).eq("client_tx_id", p.client_tx_id);
    expect(count).toBe(1);
    expect((await product(s, bread)).stock).toBe(before - 3);
  });

  it("two retries racing each other still make one sale", async () => {
    const p = saleInput([[bread, 1]], [cash(110)]);
    const results = await Promise.allSettled([call(s.cashier, "complete_sale", { p }), call(s.cashier, "complete_sale", { p })]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    const { count } = await s.admin.from("sales").select("id", { count: "exact", head: true }).eq("client_tx_id", p.client_tx_id);
    expect(count).toBe(1);
  });
});

describe("void", () => {
  it("puts stock back, reverses credit and cash, and records who voided", async () => {
    const c = await addCustomer(s);
    const before = (await product(s, big)).stock;
    const sale = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[big, 1]], [cash(500)], { customer_id: c, allow_credit: true }) });
    await call(s.owner, "void_sale", { p_id: sale.id, p_reason: "Wrong item" });
    const { data: row } = await s.admin.from("sales").select("status, void_reason, voided_by, voided_at").eq("id", sale.id).single();
    expect(row).toMatchObject({ status: "voided", void_reason: "Wrong item", voided_by: s.ownerId });
    expect(row!.voided_at).toBeTruthy();
    expect((await product(s, big)).stock).toBe(before);
    const { data: cust } = await s.admin.from("customers").select("balance_minor").eq("id", c).single();
    expect(cust!.balance_minor).toBe(0);
    const { data: cashMoves } = await s.admin.from("cash_movements").select("amount_minor").eq("ref", sale.number).eq("shop_id", s.shopId);
    expect(cashMoves!.reduce((t, m) => t + Number(m.amount_minor), 0)).toBe(0);
    await expect(call(s.owner, "void_sale", { p_id: sale.id, p_reason: "Again" })).rejects.toThrow("Sale not found");
  });

  describe("BUG-26: who may void", () => {
    it("a cashier may void their own sale within 5 minutes, and it records who and when", async () => {
      const sale = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [cash(110)]) });
      await expect(call(s.cashier, "void_sale", { p_id: sale.id, p_reason: "x" })).rejects.toThrow("Give a reason");
      await call(s.cashier, "void_sale", { p_id: sale.id, p_reason: "Rang up twice" });
      const { data: row } = await s.admin.from("sales").select("voided_by, voided_at").eq("id", sale.id).single();
      expect(row!.voided_by).toBe(s.cashierId);
      expect(Date.now() - Date.parse(row!.voided_at)).toBeLessThan(60_000);
    });

    it("but not after 5 minutes, and never someone else's sale", async () => {
      const old = await call<SaleJson>(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [cash(110)]) });
      await s.admin.from("sales").update({ at: new Date(Date.now() - 6 * 60_000).toISOString() }).eq("id", old.id);
      await expect(call(s.cashier, "void_sale", { p_id: old.id, p_reason: "Too late" })).rejects.toMatchObject({ code: "42501" });
      const owners = await call<SaleJson>(s.owner, "complete_sale", { p: saleInput([[bread, 1]], [cash(110)]) });
      await expect(call(s.cashier, "void_sale", { p_id: owners.id, p_reason: "Not mine" })).rejects.toMatchObject({ code: "42501" });
      await call(s.owner, "void_sale", { p_id: old.id, p_reason: "Manager may" });
    });
  });
});
