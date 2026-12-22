// Round 2, Phase 6: product improvements that live in the database.
import { describe, expect, it } from "vitest";
import { addCustomer, addManager, addProduct, call, makeShop, saleInput } from "./helpers";

describe("6.1 Training mode and Start fresh", () => {
  it("training mode is a setting only the owner can turn on", async () => {
    const s = await makeShop();
    await call(s.owner, "save_settings", { p: { trainingMode: true } });
    const { data } = await s.admin.from("shops").select("settings").eq("id", s.shopId).single();
    expect(data!.settings.trainingMode).toBe(true);
    expect(data!.settings.receiptWidth).toBeDefined(); // merged, not replaced
    await expect(call(s.cashier, "save_settings", { p: { trainingMode: false } })).rejects.toMatchObject({ code: "42501" });
  });

  it("start fresh needs the shop code, clears the practice and keeps the set-up", async () => {
    const s = await makeShop({ cash: true });
    await call(s.owner, "save_settings", { p: { trainingMode: true } });
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const mai = await addCustomer(s);
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 2]], [{ method_id: s.method["cash-usd"]!, amount_minor: 200 }]) });
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [], { customer_id: mai, allow_credit: true }) });
    await call(s.owner, "record_expense", { p: { date: s.today, category: "Rent", description: "Practice", currency: "USD", amount_minor: 100, method: "Cash (USD)" } });

    await expect(call(s.cashier, "start_fresh", { p_code: s.code })).rejects.toMatchObject({ code: "42501" });
    await expect(call(s.owner, "start_fresh", { p_code: "wrong" })).rejects.toThrow(`Type the shop code (${s.code}) to confirm`);

    const counts = await call<Record<string, number>>(s.owner, "start_fresh", { p_code: ` ${s.code.toUpperCase()} ` });
    expect(counts).toMatchObject({ sales: 2, expenses: 1 });

    const count = async (table: string) => (await s.admin.from(table).select("id", { count: "exact", head: true }).eq("shop_id", s.shopId)).count;
    for (const t of ["sales", "sale_items", "sale_payments", "cash_movements", "expenses", "stock_movements", "customer_ledger", "shifts"]) expect(await count(t), t).toBe(0);
    // Kept: the product (stock now 0, price and cost unchanged), the customer (balance 0), staff and settings.
    const { data: p } = await s.admin.from("products").select("stock, price_minor, avg_cost_minor").eq("id", bread).single();
    expect({ ...p, avg_cost_minor: Number(p!.avg_cost_minor) }).toEqual({ stock: 0, price_minor: 100, avg_cost_minor: 75 });
    const { data: c } = await s.admin.from("customers").select("balance_minor").eq("id", mai).single();
    expect(c!.balance_minor).toBe(0);
    expect(await count("memberships")).toBe(2);
    const { data: shop } = await s.admin.from("shops").select("settings").eq("id", s.shopId).single();
    expect(shop!.settings.trainingMode).toBe(false);
    // Receipt numbers start again.
    const { data: counters } = await s.admin.from("counters").select("value").eq("shop_id", s.shopId);
    expect(counters!.every((r) => Number(r.value) === 0)).toBe(true);
    // The audit log keeps its history and records the start-fresh.
    const { data: audit } = await s.admin.from("audit_log").select("action, user_id").eq("shop_id", s.shopId).eq("action", "shop.start_fresh");
    expect(audit).toEqual([{ action: "shop.start_fresh", user_id: s.ownerId }]);
  });
});

describe("6.2 Cash drawer protection", () => {
  it("drawer limits and the owner's WhatsApp number are owner settings, checked", async () => {
    const s = await makeShop();
    await call(s.owner, "save_settings", { p: { drawerLimitUsd: 20000, drawerLimitZwg: -5, ownerWhatsApp: " +263 772-123 456 ", shiftDifferenceWhatsApp: true } });
    const { data } = await s.admin.from("shops").select("settings").eq("id", s.shopId).single();
    expect(data!.settings).toMatchObject({ drawerLimitUsd: 20000, drawerLimitZwg: 0, ownerWhatsApp: "+263 772-123 456", shiftDifferenceWhatsApp: true });
  });

  it("the owner is told once when a shift's drawer goes over the limit", async () => {
    const s = await makeShop({ requireShift: true });
    await call(s.owner, "save_settings", { p: { drawerLimitUsd: 1500 } });
    const bread = await addProduct(s, "QA Bread", 400, 300, 20);
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    const sale = () => call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 400 }]) });
    await sale(); // 14.00: under
    const notes = async () => (await s.admin.from("notifications").select("title, body, href").eq("shop_id", s.shopId).eq("title", "Drawer over limit")).data!;
    expect(await notes()).toEqual([]);
    await sale(); // 18.00: over
    await sale(); // 22.00: still over, no second message
    expect(await notes()).toEqual([{ title: "Drawer over limit", body: expect.stringContaining("US$18.00 in the drawer (limit US$15.00)"), href: "/cash" }]);
  });
});

describe("6.3 Units and packs", () => {
  it("a product sold by weight sells, receives and counts in decimals; each line is rounded to whole cents", async () => {
    const s = await makeShop();
    const sugar = await call<string>(s.owner, "save_product", {
      p: { name: "Sugar (loose)", category: "Groceries", price_minor: 133, avg_cost_minor: 100, stock: 10.5, reorder_at: 2.5, unit: "kg", decimal_qty: true },
    });
    // 0.75 kg × US$1.33 = 99.75 cents → 100
    const sale = await call<{ totalMinor?: number; total_minor?: number }>(s.cashier, "complete_sale", { p: saleInput([[sugar, 0.75]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) });
    const { data: row } = await s.admin.from("sales").select("total_minor").eq("shop_id", s.shopId).single();
    expect(row!.total_minor).toBe(100);
    void sale;
    const { data: p } = await s.admin.from("products").select("stock, reorder_at").eq("id", sugar).single();
    expect({ stock: Number(p!.stock), reorder_at: Number(p!.reorder_at) }).toEqual({ stock: 9.75, reorder_at: 2.5 });
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, items: [{ product_id: sugar, qty: 2.25, unit_cost_minor: 120 }] } });
    expect(Number((await s.admin.from("products").select("stock").eq("id", sugar).single()).data!.stock)).toBe(12);
  });

  it("a whole-unit product refuses a fraction everywhere", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    await expect(call(s.cashier, "complete_sale", { p: saleInput([[bread, 0.5]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) })).rejects.toThrow("QA Bread is sold in whole units, not 0.5");
    await expect(call(s.owner, "adjust_stock", { p: { product_id: bread, qty: -0.5, reason: "damaged", note: "" } })).rejects.toThrow("whole units");
    await expect(call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, items: [{ product_id: bread, qty: 1.5, unit_cost_minor: 75 }] } })).rejects.toThrow("whole units");
    await expect(call(s.cashier, "submit_stock_take", { p_lines: [{ product_id: bread, counted: 9.5 }] })).rejects.toThrow("whole units");
    await expect(call(s.owner, "save_product", { p: { name: "Half", category: "", price_minor: 100, stock: 2.5, reorder_at: 0 } })).rejects.toThrow("Stock must be a whole number");
  });

  it("the bulk price applies from the pack size up, priced by the database", async () => {
    const s = await makeShop();
    const cola = await call<string>(s.owner, "save_product", { p: { name: "Cola 300ml", category: "Drinks", price_minor: 50, avg_cost_minor: 35, stock: 48, reorder_at: 0, pack_size: 24, bulk_price_minor: 45 } });
    const price = async (qty: number) => {
      await call(s.cashier, "complete_sale", { p: saleInput([[cola, qty]], [{ method_id: s.method["cash-usd"]!, amount_minor: 5000 }]) });
      const { data } = await s.admin.from("sale_items").select("qty, unit_price_minor").eq("shop_id", s.shopId).order("created_at", { ascending: false }).limit(1).single();
      return data!.unit_price_minor;
    };
    expect(await price(23)).toBe(50);
    expect(await price(24)).toBe(45);
    await expect(call(s.owner, "save_product", { p: { name: "Bad", category: "", price_minor: 50, stock: 0, reorder_at: 0, bulk_price_minor: 45 } })).rejects.toThrow("Enter the pack size");
    await expect(call(s.owner, "save_product", { p: { name: "Bad", category: "", price_minor: 50, stock: 0, reorder_at: 0, pack_size: 1 } })).rejects.toThrow("A pack holds at least 2");
    await expect(call(s.owner, "save_product", { p: { name: "Bad", category: "", price_minor: 50, stock: 0, reorder_at: 0, pack_size: 6, bulk_price_minor: 60 } })).rejects.toThrow("between 0 and the single price");
  });
});

describe("6.4 Expiry dates", () => {
  const plusDays = (ymd: string, n: number) => {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  it("lists batches still on the shelf that expire within 7 days, oldest stock sold first", async () => {
    const s = await makeShop();
    const milk = await addProduct(s, "QA Milk", 120, 90, 0);
    const recv = (qty: number, expiry: string | null) =>
      call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, items: [{ product_id: milk, qty, unit_cost_minor: 90, expiry_date: expiry }] } });
    await recv(10, plusDays(s.today, 3)); // older batch, expires soon
    await recv(10, plusDays(s.today, 20)); // newer batch
    type Row = { name: string; qty: number; days_left: number };
    const soon = async () => (await call<Row[]>(s.cashier, "expiring_soon", { p_days: 7 })).map((r) => ({ name: r.name, qty: Number(r.qty), days_left: r.days_left }));
    expect(await soon()).toEqual([{ name: "QA Milk", qty: 10, days_left: 3 }]);

    // Selling 6 takes them from the older batch: 4 of it are left on the shelf.
    await call(s.cashier, "complete_sale", { p: saleInput([[milk, 6]], [{ method_id: s.method["cash-usd"]!, amount_minor: 720 }]) });
    expect(await soon()).toEqual([{ name: "QA Milk", qty: 4, days_left: 3 }]);
    // Once the older batch is sold through, nothing is expiring.
    await call(s.cashier, "complete_sale", { p: saleInput([[milk, 4]], [{ method_id: s.method["cash-usd"]!, amount_minor: 480 }]) });
    expect(await soon()).toEqual([]);
    expect((await call<Row[]>(s.cashier, "expiring_soon", { p_days: 30 })).map((r) => Number(r.qty))).toEqual([10]);
  });

  it("refuses an expiry date that has passed", async () => {
    const s = await makeShop();
    const milk = await addProduct(s, "QA Milk", 120, 90, 0);
    await expect(
      call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, items: [{ product_id: milk, qty: 1, unit_cost_minor: 90, expiry_date: plusDays(s.today, -1) }] } }),
    ).rejects.toThrow("QA Milk: that expiry date has already passed");
  });
});

describe("6.5 Debt collection", () => {
  /** A customer with credit sales on the given days ago, each US$amount. */
  async function debtor(s: Awaited<ReturnType<typeof makeShop>>, charges: [daysAgo: number, minor: number][]) {
    const c = await addCustomer(s, 0, 100_000);
    for (const [daysAgo, minor] of charges) {
      await s.admin.from("customer_ledger").insert({ shop_id: s.shopId, customer_id: c, at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(), kind: "sale", ref: `S-${daysAgo}`, amount_minor: minor });
    }
    await s.admin.from("customers").update({ balance_minor: charges.reduce((t, [, m]) => t + m, 0) }).eq("id", c);
    return c;
  }

  it("payments clear the oldest debt first; only what is still unpaid from 30+ days ago is overdue", async () => {
    const s = await makeShop();
    const c = await debtor(s, [[45, 1000], [40, 500], [5, 300]]);
    type Row = { name: string; overdue_minor: number; balance_minor: number };
    const overdue = async () => (await call<Row[]>(s.owner, "overdue_debts", { p_days: 30 })).map((r) => ({ name: r.name, overdue: Number(r.overdue_minor), balance: Number(r.balance_minor) }));
    expect(await overdue()).toEqual([{ name: "Mai Ruvimbo", overdue: 1500, balance: 1800 }]);
    await call(s.cashier, "receive_customer_payment", { p: { customer_id: c, method_id: s.method["cash-usd"], amount_minor: 1200 } });
    expect(await overdue()).toEqual([{ name: "Mai Ruvimbo", overdue: 300, balance: 600 }]); // 1500 − 1200
    await call(s.cashier, "receive_customer_payment", { p: { customer_id: c, method_id: s.method["cash-usd"], amount_minor: 300 } });
    expect(await overdue()).toEqual([]); // only the 5-day-old US$3 is left
    await expect(call(s.cashier, "overdue_debts", { p_days: 30 })).rejects.toMatchObject({ code: "42501" });
  });

  it("one 'Debts over 30 days' notification a week", async () => {
    const s = await makeShop();
    await debtor(s, [[35, 2000]]);
    await call(s.owner, "weekly_debt_notice", {});
    await call(s.owner, "weekly_debt_notice", {});
    const { data } = await s.admin.from("notifications").select("title, body, href").eq("shop_id", s.shopId).eq("kind", "credit");
    expect(data).toEqual([{ title: "Debts over 30 days", body: expect.stringContaining("1 customer(s) owe US$20.00 from more than 30 days ago: Mai Ruvimbo US$20.00"), href: "/customers?overdue=1" }]);
  });

  it("with a credit block, old debt stops new credit except by the owner", async () => {
    const s = await makeShop();
    const c = await debtor(s, [[20, 500]]);
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const onCredit = (who: typeof s.owner) => call(who, "complete_sale", { p: saleInput([[bread, 1]], [], { customer_id: c, allow_credit: true }) });
    await call(s.owner, "save_settings", { p: { creditBlockDays: 30 } });
    await onCredit(s.cashier); // 20 days old: allowed
    await call(s.owner, "save_settings", { p: { creditBlockDays: 14 } });
    await expect(onCredit(s.cashier)).rejects.toThrow("Mai Ruvimbo has US$5.00 unpaid for more than 14 days. Take a payment before giving more credit.");
    await onCredit(s.owner);
  });
});

describe("6.8 Owner away: alerts on voids and big discounts", () => {
  it("a void by someone other than the owner is reported, when the shop asks for it", async () => {
    const s = await makeShop({ cash: true });
    const manager = await addManager(s);
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const sell = async () => (await call<{ id: string }>(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) })).id;
    const alerts = async () => (await s.admin.from("notifications").select("title, body").eq("shop_id", s.shopId).eq("kind", "void")).data!;
    await call(manager.client, "void_sale", { p_id: await sell(), p_reason: "Rang up twice" });
    expect(await alerts()).toEqual([]); // setting off
    await call(s.owner, "save_settings", { p: { alertOnVoid: true } });
    await call(s.owner, "void_sale", { p_id: await sell(), p_reason: "Mine" });
    expect(await alerts()).toEqual([]); // the owner's own void
    await call(manager.client, "void_sale", { p_id: await sell(), p_reason: "Customer changed mind" });
    expect(await alerts()).toEqual([{ title: "Sale voided", body: expect.stringMatching(/^.+-S-\d+ \(US\$1\.00\) voided by .+: Customer changed mind$/) }]);
  });

  it("a discount above the cashier limit by a manager is reported; within the limit it is not", async () => {
    const s = await makeShop();
    const manager = await addManager(s);
    await call(s.owner, "save_settings", { p: { alertOnBigDiscount: true, maxDiscountPct: 10 } });
    const bread = await addProduct(s, "QA Bread", 1000, 750, 10);
    const sale = (who: typeof s.owner, discount: number) =>
      call(who, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 1000 - discount }], { discount_minor: discount }) });
    await sale(manager.client, 100); // 10%: at the limit
    await sale(s.owner, 300); // the owner
    await sale(manager.client, 250); // 25%
    const { data } = await s.admin.from("notifications").select("title, body").eq("shop_id", s.shopId).eq("kind", "discount");
    expect(data).toEqual([{ title: "Big discount", body: expect.stringMatching(/: US\$2\.50 off US\$10\.00 \(25%\) by .+\. The cashier limit is 10%\.$/) }]);
  });
});
