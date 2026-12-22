// Round 2, Phase 6: product improvements that live in the database.
import { describe, expect, it } from "vitest";
import { addCustomer, addProduct, call, makeShop, saleInput } from "./helpers";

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
