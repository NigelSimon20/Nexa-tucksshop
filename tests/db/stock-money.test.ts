// Stock, buying, customer and money functions in Postgres: the cases of tests/domain/stock.test.ts and
// money.test.ts. Tests named "today (BUG-NN)" pin a known bug; Phase 2 flips them.

import { beforeAll, describe, expect, it } from "vitest";
import { addCustomer, addProduct, call, makeShop, product, type TestShop } from "./helpers";

let s: TestShop;
beforeAll(async () => {
  s = await makeShop();
});

describe("weighted-average cost on goods received", () => {
  it("blends 2 at 1.50 with 8 at 2.60 into 2.38, and adds to what is owed if unpaid", async () => {
    const oil = await addProduct(s, "Oil", 300, 150, 2);
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "INV-1", paid: false, items: [{ product_id: oil, qty: 8, unit_cost_minor: 260 }] } });
    expect(await product(s, oil)).toMatchObject({ avg_cost_minor: 238, stock: 10 });
    const { data: sup } = await s.admin.from("suppliers").select("balance_minor").eq("id", s.supplierId).single();
    expect(sup!.balance_minor).toBe(2080);
    const { data: grn } = await s.admin.from("goods_received").select("number, total_minor, paid").eq("shop_id", s.shopId);
    expect(grn).toEqual([{ number: "MAIN-GRN-000001", total_minor: 2080, paid: false }]);
  });

  it("keeps average cost to hundredths of a cent: 3 at 1.00 + 7 at 1.33 = 1.231", async () => {
    const p = await addProduct(s, "P", 200, 100, 3);
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "", paid: true, items: [{ product_id: p, qty: 7, unit_cost_minor: 133 }] } });
    expect((await product(s, p)).avg_cost_minor).toBe(123.1);
  });

  it("ignores negative stock when blending", async () => {
    const p = await addProduct(s, "Neg", 300, 100, -2);
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "", paid: true, items: [{ product_id: p, qty: 5, unit_cost_minor: 200 }] } });
    expect(await product(s, p)).toMatchObject({ avg_cost_minor: 200, stock: 3 });
  });
});

describe("adjustments and stock takes", () => {
  it("records an adjustment and refuses more than is in stock", async () => {
    const oil = await addProduct(s, "Oil2", 300, 150, 3);
    await call(s.owner, "adjust_stock", { p: { product_id: oil, qty: -1, reason: "damaged", note: "" } });
    expect((await product(s, oil)).stock).toBe(2);
    await expect(call(s.owner, "adjust_stock", { p: { product_id: oil, qty: -4, reason: "theft", note: "" } })).rejects.toThrow("Only 2 in stock");
  });

  it("today (BUG-24 cause): a stock-take shortage writes a count movement and no adjustment", async () => {
    const salt = await addProduct(s, "Salt", 120, 80, 10);
    await call(s.owner, "record_stock_take", { p_lines: [{ product_id: salt, counted: 6 }] });
    expect((await product(s, salt)).stock).toBe(6);
    const { data: mv } = await s.admin.from("stock_movements").select("type, qty").eq("product_id", salt);
    expect(mv).toEqual([{ type: "count", qty: -4 }]);
    const { count } = await s.admin.from("adjustments").select("id", { count: "exact", head: true }).eq("product_id", salt);
    expect(count).toBe(0);
  });

  it("today (BUG-07): opening stock has no movement, so the ledger does not add up to stock", async () => {
    const p = await addProduct(s, "Ledger", 300, 150, 2);
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "", paid: true, items: [{ product_id: p, qty: 8, unit_cost_minor: 260 }] } });
    const { data: mv } = await s.admin.from("stock_movements").select("qty").eq("product_id", p);
    expect((await product(s, p)).stock).toBe(10);
    expect(mv!.reduce((t, m) => t + m.qty, 0)).toBe(8);
  });
});

describe("customers, suppliers, expenses, rate", () => {
  describe("BUG-02: customer payments in ZiG", () => {
    let shop: TestShop;
    beforeAll(async () => {
      shop = await makeShop();
      await call(shop.owner, "set_rate", { p_rate: 30 });
    });
    const pay = (customer: string, method: string, amount: number, extra: Record<string, unknown> = {}) =>
      call(shop.cashier, "receive_customer_payment", { p: { customer_id: customer, method_id: shop.method[method], amount_minor: amount, ...extra } });

    it("owes 19.30, pays ZiG 15 by EcoCash at rate 30: the balance becomes 18.80", async () => {
      const c = await addCustomer(shop, 1930);
      await pay(c, "eco-zwg", 1500, { reference: "MP261218.1000.A1" });
      const { data } = await shop.admin.from("customers").select("balance_minor").eq("id", c).single();
      expect(data!.balance_minor).toBe(1880);
    });

    it("stores the currency, the amount as paid, the rate, the USD value, the method, the reference and who took it", async () => {
      const c = await addCustomer(shop, 1930);
      await pay(c, "eco-zwg", 1500, { reference: "MP261218.1000.A2" });
      const { data } = await shop.admin.from("customer_ledger").select("*").eq("customer_id", c).single();
      expect(data).toMatchObject({
        kind: "payment", currency: "ZWG", amount_original_minor: 1500, amount_minor: -50, method: "EcoCash (ZiG)",
        reference: "MP261218.1000.A2", created_by: shop.cashierId,
      });
      expect(Number(data!.rate)).toBe(30);
    });

    it("needs a reference for EcoCash", async () => {
      const c = await addCustomer(shop, 1930);
      await expect(pay(c, "eco-zwg", 1500)).rejects.toThrow("Enter the EcoCash (ZiG) reference");
    });

    it("refuses more than the balance unless it is recorded as credit", async () => {
      const c = await addCustomer(shop, 1000);
      await expect(pay(c, "cash-usd", 1500)).rejects.toThrow("more than they owe");
      await pay(c, "cash-usd", 1500, { record_as_credit: true });
      const { data } = await shop.admin.from("customers").select("balance_minor").eq("id", c).single();
      expect(data!.balance_minor).toBe(-500);
    });
  });

  it("today (BUG-05): paying a supplier only reduces the balance (no ledger, no cash movement)", async () => {
    const { data: sup } = await s.admin.from("suppliers").insert({ shop_id: s.shopId, name: "Bakers", balance_minor: 10860 }).select("id").single();
    await call(s.owner, "pay_supplier", { p_id: sup!.id, p_amount: 5000 });
    const { data } = await s.admin.from("suppliers").select("balance_minor").eq("id", sup!.id).single();
    expect(data!.balance_minor).toBe(5860);
    const { count: ledger } = await s.admin.from("supplier_ledger").select("id", { count: "exact", head: true }).eq("supplier_id", sup!.id);
    expect(ledger).toBe(0);
  });

  it("numbers expenses and refuses zero", async () => {
    await call(s.owner, "record_expense", { p: { date: s.today, category: "Rent", description: "Rent", currency: "USD", amount_minor: 2000, method: "Cash (USD)" } });
    const { data } = await s.admin.from("expenses").select("number").eq("shop_id", s.shopId);
    expect(data!.map((e) => e.number)).toContain("MAIN-EX-000001");
    await expect(call(s.owner, "record_expense", { p: { date: s.today, category: "Rent", currency: "USD", amount_minor: 0, method: "Cash (USD)" } })).rejects.toThrow("more than zero");
  });

  it("today (BUG-10): a future-dated expense is accepted", async () => {
    await expect(call(s.owner, "record_expense", { p: { date: "2099-01-01", category: "Rent", description: "x", currency: "USD", amount_minor: 100, method: "Cash (USD)" } })).resolves.toBeNull();
  });

  it("records who set the rate", async () => {
    await call(s.owner, "set_rate", { p_rate: 27.1 });
    const { data } = await s.admin.from("rates").select("rate, set_by_name").eq("shop_id", s.shopId).order("at", { ascending: false }).limit(1).single();
    expect({ rate: Number(data!.rate), by: data!.set_by_name }).toEqual({ rate: 27.1, by: "Chipo Moyo" });
    await expect(call(s.owner, "set_rate", { p_rate: 0 })).rejects.toThrow("above zero");
  });
});
