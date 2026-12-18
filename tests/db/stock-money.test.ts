// Stock, buying, customer and money functions in Postgres: the cases of tests/domain/stock.test.ts and
// money.test.ts. Tests named "today (BUG-NN)" pin a known bug; Phase 2 flips them.

import { beforeAll, describe, expect, it } from "vitest";
import { addDays, harareDate } from "@/lib/format";
import { profitForPeriod } from "@/lib/domain/profit";
import { cashOnHand, expectedDrawer } from "@/lib/data/selectors";
import { EMPTY_DB, loadTopics } from "@/lib/data/remote";
import type { DB } from "@/lib/types";
import { addCustomer, addProduct, call, loadDb, makeShop, product, saleInput, type TestShop } from "./helpers";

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
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "", paid: true, payment: { method_id: s.method["cash-usd"] }, items: [{ product_id: p, qty: 7, unit_cost_minor: 133 }] } });
    expect((await product(s, p)).avg_cost_minor).toBe(123.1);
  });

  it("ignores negative stock when blending", async () => {
    const p = await addProduct(s, "Neg", 300, 100, -2);
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "", paid: true, payment: { method_id: s.method["cash-usd"] }, items: [{ product_id: p, qty: 5, unit_cost_minor: 200 }] } });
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

  it("BUG-24: a stock-take shortage is a count movement at cost, and counts as a loss", async () => {
    const shop = await makeShop();
    const salt = await addProduct(shop, "Salt", 120, 80, 10);
    await call(shop.owner, "record_stock_take", { p_lines: [{ product_id: salt, counted: 6 }] });
    expect((await product(shop, salt)).stock).toBe(6);
    const { data: mv } = await shop.admin.from("stock_movements").select("type, qty, unit_cost_minor").eq("product_id", salt).neq("type", "opening");
    expect(mv!.map((m) => ({ ...m, unit_cost_minor: Number(m.unit_cost_minor) }))).toEqual([{ type: "count", qty: -4, unit_cost_minor: 80 }]);
    expect(profitForPeriod(await loadDb(shop), { from: shop.today, to: shop.today }).losses).toEqual([{ reason: "count", valueMinor: -320 }]);
  });

  it("BUG-24: damaged, expired, theft and own use are losses; found and correction are not", async () => {
    const shop = await makeShop();
    const tea = await addProduct(shop, "Tea", 200, 100, 20);
    for (const reason of ["damaged", "expired", "theft", "own_use", "correction"]) {
      await call(shop.owner, "adjust_stock", { p: { product_id: tea, qty: -1, reason, note: "" } });
    }
    await call(shop.owner, "adjust_stock", { p: { product_id: tea, qty: 2, reason: "found", note: "" } });
    const p = profitForPeriod(await loadDb(shop), { from: shop.today, to: shop.today });
    expect(p.losses).toEqual(["damaged", "expired", "theft", "own_use"].map((reason) => ({ reason, valueMinor: -100 })));
    expect(p.net).toBe(-400);
  });

  describe("BUG-07: the stock ledger reconciles", () => {
    const movements = async (shop: TestShop, id: string) =>
      (await shop.admin.from("stock_movements").select("type, qty, unit_cost_minor").eq("product_id", id)).data!.map((m) => ({ ...m, unit_cost_minor: Number(m.unit_cost_minor) }));

    it("a new product's opening stock is a movement at its cost", async () => {
      const shop = await makeShop();
      const id = await call<string>(shop.owner, "save_product", { p: { name: "Matches", category: "Household", price_minor: 50, avg_cost_minor: 30, stock: 12, reorder_at: 2 } });
      expect(await movements(shop, id)).toEqual([{ type: "opening", qty: 12, unit_cost_minor: 30 }]);
    });

    it("editing a product cannot change its stock", async () => {
      const shop = await makeShop();
      const id = await call<string>(shop.owner, "save_product", { p: { name: "Candles", category: "Household", price_minor: 100, avg_cost_minor: 60, stock: 5, reorder_at: 1 } });
      await expect(call(shop.owner, "save_product", { p: { id, name: "Candles", category: "Household", price_minor: 100, avg_cost_minor: 60, stock: 9, reorder_at: 1 } }))
        .rejects.toThrow("Change stock with an adjustment or a stock take");
      expect((await product(shop, id)).stock).toBe(5);
    });

    it("every kind of change keeps stock equal to the sum of movements, and a direct edit is caught", async () => {
      const shop = await makeShop();
      const p = await call<string>(shop.owner, "save_product", { p: { name: "Soap", category: "Household", price_minor: 100, avg_cost_minor: 60, stock: 20, reorder_at: 1 } });
      const sale = await call<{ id: string }>(shop.cashier, "complete_sale", { p: saleInput([[p, 3]], [{ method_id: shop.method["cash-usd"]!, amount_minor: 300 }]) });
      await call(shop.owner, "void_sale", { p_id: sale.id, p_reason: "Wrong item" });
      await call(shop.owner, "adjust_stock", { p: { product_id: p, qty: -2, reason: "damaged", note: "" } });
      await call(shop.owner, "receive_stock", { p: { supplier_id: shop.supplierId, paid: false, items: [{ product_id: p, qty: 6, unit_cost_minor: 70 }] } });
      await call(shop.owner, "record_stock_take", { p_lines: [{ product_id: p, counted: 21 }] });
      const check = async () => (await shop.admin.rpc("stock_ledger_mismatches", { p_shop: shop.shopId })).data as unknown[];
      expect(await check()).toEqual([]);

      await shop.admin.from("products").update({ stock: 99 }).eq("id", p);
      expect(await check()).toMatchObject([{ product_id: p, stock: 99, ledger: 21 }]);
      await shop.admin.from("products").update({ stock: 21 }).eq("id", p);
    });
  });
});

describe("BUG-04/08: cost and price history", () => {
  const newProduct = (shop: TestShop) =>
    call<string>(shop.owner, "save_product", { p: { name: "Oil", category: "Groceries", price_minor: 300, avg_cost_minor: 100, stock: 10, reorder_at: 2 } });
  const edit = (shop: TestShop, id: string, extra: Record<string, unknown>) =>
    call(shop.owner, "save_product", { p: { id, name: "Oil", category: "Groceries", price_minor: 300, reorder_at: 2, ...extra } });

  it("cost cannot be edited on the product; a price change is kept in the history", async () => {
    const shop = await makeShop();
    const id = await newProduct(shop);
    await expect(edit(shop, id, { avg_cost_minor: 150 })).rejects.toThrow("Cost changes through goods received or a cost correction");
    await edit(shop, id, { price_minor: 350 });
    const { data } = await shop.admin.from("product_price_history").select("price_minor, avg_cost_minor, created_by").eq("product_id", id).order("at");
    expect(data!.map((h) => [h.price_minor, Number(h.avg_cost_minor), h.created_by])).toEqual([[300, 100, shop.ownerId], [350, 100, shop.ownerId]]);
  });

  it("a cost correction revalues the stock on hand and posts the difference", async () => {
    const shop = await makeShop();
    const id = await newProduct(shop);
    await expect(call(shop.cashier, "correct_cost", { p: { product_id: id, new_cost_minor: 120, note: "x" } })).rejects.toThrow("Not allowed");
    await expect(call(shop.owner, "correct_cost", { p: { product_id: id, new_cost_minor: 120, note: "" } })).rejects.toThrow("Say why");
    await call(shop.owner, "correct_cost", { p: { product_id: id, new_cost_minor: 120, note: "Invoice price was 1.20" } });
    expect((await product(shop, id)).avg_cost_minor).toBe(120);
    const { data } = await shop.admin.from("cost_corrections").select("qty, old_cost_minor, new_cost_minor, value_minor, note").eq("product_id", id).single();
    expect({ ...data, old_cost_minor: Number(data!.old_cost_minor), new_cost_minor: Number(data!.new_cost_minor) })
      .toEqual({ qty: 10, old_cost_minor: 100, new_cost_minor: 120, value_minor: 200, note: "Invoice price was 1.20" });
    const db = await loadDb(shop);
    expect(profitForPeriod(db, { from: shop.today, to: shop.today }).costCorrections).toBe(200);
  });

  it("a loss is valued at the cost when it happened, not today's cost", async () => {
    const shop = await makeShop();
    const oil = await addProduct(shop, "Oil", 300, 150, 3);
    await call(shop.owner, "adjust_stock", { p: { product_id: oil, qty: -1, reason: "damaged", note: "" } });
    await call(shop.owner, "receive_stock", { p: { supplier_id: shop.supplierId, paid: false, items: [{ product_id: oil, qty: 8, unit_cost_minor: 260 }] } });
    expect((await product(shop, oil)).avg_cost_minor).toBe(238);
    expect(profitForPeriod(await loadDb(shop), { from: shop.today, to: shop.today }).lossValue).toBe(-150);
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

  describe("BUG-05: supplier payments", () => {
    let shop: TestShop;
    beforeAll(async () => {
      shop = await makeShop();
      await call(shop.owner, "set_rate", { p_rate: 30 });
    });
    const supplier = async (balance: number) => {
      const { data } = await shop.admin.from("suppliers").insert({ shop_id: shop.shopId, name: "Bakers", balance_minor: balance }).select("id").single();
      return data!.id as string;
    };
    const pay = (id: string, method: string, amount: number, extra: Record<string, unknown> = {}) =>
      call(shop.owner, "pay_supplier", { p: { supplier_id: id, method_id: shop.method[method], amount_minor: amount, date: shop.today, ...extra } });
    const ledger = async (id: string) => (await shop.admin.from("supplier_ledger").select("*").eq("supplier_id", id).order("at")).data!;
    const cash = async (kind: string) => (await shop.admin.from("cash_movements").select("currency, amount_minor").eq("shop_id", shop.shopId).eq("kind", kind)).data!;

    it("a cash payment reduces what is owed, writes the ledger with method and date, and takes the cash from the drawer", async () => {
      const id = await supplier(10860);
      await pay(id, "cash-usd", 5000);
      const { data } = await shop.admin.from("suppliers").select("balance_minor").eq("id", id).single();
      expect(data!.balance_minor).toBe(5860);
      expect(await ledger(id)).toMatchObject([{ kind: "payment", amount_minor: -5000, currency: "USD", amount_original_minor: 5000, method: "Cash (USD)" }]);
      expect(await cash("supplier_payment")).toContainEqual({ currency: "USD", amount_minor: -5000 });
    });

    it("ZiG 300 cash at rate 30 takes US$10.00 off, and ZiG 300 out of the drawer", async () => {
      const id = await supplier(5000);
      await pay(id, "cash-zwg", 30000);
      const { data } = await shop.admin.from("suppliers").select("balance_minor").eq("id", id).single();
      expect(data!.balance_minor).toBe(4000);
      expect(await cash("supplier_payment")).toContainEqual({ currency: "ZWG", amount_minor: -30000 });
    });

    it("needs a reference for EcoCash and bank, refuses card, more than is owed and a future date", async () => {
      const id = await supplier(5000);
      await expect(pay(id, "eco-usd", 1000)).rejects.toThrow("Enter the EcoCash (USD) reference");
      await expect(pay(id, "card", 1000)).rejects.toThrow("Pay a supplier by cash, EcoCash or bank transfer");
      await expect(pay(id, "cash-usd", 5001)).rejects.toThrow("more than you owe");
      await expect(pay(id, "cash-usd", 1000, { date: addDays(shop.today, 1) })).rejects.toThrow("cannot be in the future");
      await pay(id, "bank", 1000, { reference: "CBZ-1" });
      expect(await ledger(id)).toMatchObject([{ kind: "payment", method: "Bank transfer", reference: "CBZ-1" }]);
    });

    it("goods received on account add a purchase; paid on delivery adds the purchase and the payment", async () => {
      const id = await supplier(0);
      const p = await addProduct(shop, "Flour", 300, 100, 0);
      const items = [{ product_id: p, qty: 10, unit_cost_minor: 150 }];
      await call(shop.owner, "receive_stock", { p: { supplier_id: id, invoice_ref: "A1", paid: false, items } });
      await call(shop.owner, "receive_stock", { p: { supplier_id: id, invoice_ref: "A2", paid: true, payment: { method_id: shop.method["cash-usd"] }, items } });
      expect((await ledger(id)).map((l) => [l.kind, l.amount_minor])).toEqual([["purchase", 1500], ["purchase", 1500], ["payment", -1500]]);
      const { data } = await shop.admin.from("suppliers").select("balance_minor").eq("id", id).single();
      expect(data!.balance_minor).toBe(1500);
      await expect(call(shop.owner, "receive_stock", { p: { supplier_id: id, paid: true, items } })).rejects.toThrow("Choose how it was paid");
    });

    it("marks the supplier's receipts paid when the balance reaches zero", async () => {
      const id = await supplier(0);
      const p = await addProduct(shop, "Rice", 300, 100, 0);
      await call(shop.owner, "receive_stock", { p: { supplier_id: id, paid: false, items: [{ product_id: p, qty: 2, unit_cost_minor: 500 }] } });
      await pay(id, "cash-usd", 1000);
      const { data } = await shop.admin.from("goods_received").select("paid").eq("supplier_id", id);
      expect(data).toEqual([{ paid: true }]);
    });
  });

  describe("BUG-06: cash on hand is the sum of cash movements", () => {
    it("adds cash sales less change and cash debt collections, takes off cash expenses, per currency", async () => {
      const shop = await makeShop();
      const bread = await addProduct(shop, "Bread", 110, 80, 10);
      await call(shop.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: shop.method["cash-usd"]!, amount_minor: 500 }]) });
      const c = await addCustomer(shop, 2000);
      await call(shop.cashier, "receive_customer_payment", { p: { customer_id: c, method_id: shop.method["cash-usd"], amount_minor: 1000 } });
      await call(shop.cashier, "receive_customer_payment", { p: { customer_id: c, method_id: shop.method["cash-zwg"], amount_minor: 5350 } });
      await call(shop.owner, "record_expense", { p: { date: shop.today, category: "Transport", description: "Kombi", currency: "USD", amount_minor: 300, method: "Cash (USD)" } });
      await call(shop.owner, "record_expense", { p: { date: shop.today, category: "Electricity", description: "ZESA", currency: "USD", amount_minor: 999, method: "EcoCash (USD)", reference: "MP9" } });
      // 110 (sale) + 1000 (debt) − 300 (cash expense); EcoCash expense does not touch the drawer
      expect(cashOnHand(await loadDb(shop))).toEqual({ USD: 810, ZWG: 5350 });
    });

    it("cancelling a cash expense puts the cash back", async () => {
      const shop = await makeShop();
      await call(shop.owner, "record_expense", { p: { date: shop.today, category: "Rent", description: "Rent", currency: "USD", amount_minor: 2000, method: "Cash (USD)" } });
      expect(cashOnHand(await loadDb(shop)).USD).toBe(-2000);
      const { data: e } = await shop.admin.from("expenses").select("id").eq("shop_id", shop.shopId).single();
      await call(shop.owner, "void_expense", { p_id: e!.id, p_reason: "Entered twice" });
      expect(cashOnHand(await loadDb(shop)).USD).toBe(0);
    });

    it("a cashier's expected drawer includes the debt they collected on their shift", async () => {
      const shop = await makeShop();
      await call(shop.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
      const c = await addCustomer(shop, 2000);
      await call(shop.cashier, "receive_customer_payment", { p: { customer_id: c, method_id: shop.method["cash-usd"], amount_minor: 1500 } });
      const db = { ...EMPTY_DB, ...(await loadTopics(shop.cashier, shop.shopId)) } as DB;
      const shift = db.shifts.find((x) => x.status === "open")!;
      expect(expectedDrawer(db, shift)).toEqual({ USD: 2500, ZWG: 0 });
    });
  });

  describe("BUG-01: ZiG expenses keep their USD value", () => {
    it("ZiG 267.50 at rate 26.75 is US$10.00, and stays 10.00 after the rate changes to 30", async () => {
      const shop = await makeShop();
      await call(shop.owner, "record_expense", { p: { date: shop.today, category: "Electricity", description: "ZESA", currency: "ZWG", amount_minor: 26750, method: "EcoCash (ZiG)", reference: "MP1" } });
      await call(shop.owner, "set_rate", { p_rate: 30 });
      const { data } = await shop.admin.from("expenses").select("rate, amount_usd_minor").eq("shop_id", shop.shopId).single();
      expect({ rate: Number(data!.rate), usd: data!.amount_usd_minor }).toEqual({ rate: 26.75, usd: 1000 });
      const db = await loadDb(shop);
      expect(profitForPeriod(db, { from: shop.today, to: shop.today }).summary.expenses).toBe(1000);
    });

    it("a back-dated expense uses the rate in force on its date", async () => {
      const shop = await makeShop();
      const lastWeek = addDays(shop.today, -7);
      // The shop's history: 25.00 until yesterday, then today's 26.75 (from makeShop).
      await shop.admin.from("rates").insert({ shop_id: shop.shopId, rate: 25, set_by_name: "Chipo Moyo", at: `${addDays(shop.today, -10)}T08:00:00Z` });
      await call(shop.owner, "record_expense", { p: { date: lastWeek, category: "Rent", description: "", currency: "ZWG", amount_minor: 5000, method: "Cash (ZiG)" } });
      const { data } = await shop.admin.from("expenses").select("rate, amount_usd_minor").eq("shop_id", shop.shopId).single();
      expect({ rate: Number(data!.rate), usd: data!.amount_usd_minor }).toEqual({ rate: 25, usd: 200 });
    });
  });

  it("numbers expenses and refuses zero", async () => {
    await call(s.owner, "record_expense", { p: { date: s.today, category: "Rent", description: "Rent", currency: "USD", amount_minor: 2000, method: "Cash (USD)" } });
    const { data } = await s.admin.from("expenses").select("number").eq("shop_id", s.shopId);
    expect(data!.map((e) => e.number)).toContain("MAIN-EX-000001");
    await expect(call(s.owner, "record_expense", { p: { date: s.today, category: "Rent", currency: "USD", amount_minor: 0, method: "Cash (USD)" } })).rejects.toThrow("more than zero");
  });

  describe("BUG-10: expense dates", () => {
    const expense = (shop: TestShop, date: string) =>
      call(shop.owner, "record_expense", { p: { date, category: "Rent", description: "x", currency: "USD", amount_minor: 100, method: "Cash (USD)" } });

    it("refuses a date after today in Harare", async () => {
      await expect(expense(s, addDays(s.today, 1))).rejects.toThrow("can't be after today");
      await expect(expense(s, "2099-01-01")).rejects.toThrow("can't be after today");
    });

    it("a back-dated cash expense takes the cash out on its own date, not today", async () => {
      const shop = await makeShop();
      const lastWeek = addDays(shop.today, -7);
      await expense(shop, lastWeek);
      const { data } = await shop.admin.from("cash_movements").select("at, amount_minor").eq("shop_id", shop.shopId).eq("kind", "expense");
      expect(data!.map((m) => ({ day: harareDate(m.at), amount: m.amount_minor }))).toEqual([{ day: lastWeek, amount: -100 }]);
      const db = await loadDb(shop);
      const before = cashOnHand(db, `${addDays(lastWeek, -1)}T12:00:00+02:00`).USD;
      expect(cashOnHand(db, `${lastWeek}T23:59:59+02:00`).USD).toBe(before - 100);
    });
  });

  it("records who set the rate", async () => {
    await call(s.owner, "set_rate", { p_rate: 27.1 });
    const { data } = await s.admin.from("rates").select("rate, set_by_name").eq("shop_id", s.shopId).order("at", { ascending: false }).limit(1).single();
    expect({ rate: Number(data!.rate), by: data!.set_by_name }).toEqual({ rate: 27.1, by: "Chipo Moyo" });
    await expect(call(s.owner, "set_rate", { p_rate: 0 })).rejects.toThrow("above zero");
  });
});
