// Round 2 (retest of 22 Dec 2026) fixes that live in the database.
import { describe, expect, it } from "vitest";
import { OPENING_IMPORT_REF } from "@/lib/domain/productImport";
import { describeAudit } from "@/lib/audit";
import { addManager, addProduct, call, loadDb, makeShop, saleInput } from "./helpers";

describe("RT-10 / RT-13: importing new products", () => {
  it("posts the imported stock as an opening movement labelled Opening (import), at the imported cost", async () => {
    const s = await makeShop();
    const id = await call<string>(s.owner, "save_product", {
      p: { sku: "MZ-2L", barcode: "", name: "Mazoe 2L", category: "Drinks", price_minor: 350, avg_cost_minor: 280, stock: 12, reorder_at: 0, opening_ref: OPENING_IMPORT_REF },
    });
    const { data: prod } = await s.admin.from("products").select("sku, stock").eq("id", id).single();
    expect(prod).toEqual({ sku: "MZ-2L", stock: 12 });
    const { data: mv } = await s.admin.from("stock_movements").select("type, qty, unit_cost_minor, ref").eq("product_id", id);
    expect(mv!.map((m) => ({ ...m, unit_cost_minor: Number(m.unit_cost_minor) }))).toEqual([{ type: "opening", qty: 12, unit_cost_minor: 280, ref: "Opening (import)" }]);
    await expect(call(s.owner, "save_product", { p: { sku: "mz-2l", name: "Other", category: "", price_minor: 100, reorder_at: 0 } })).rejects.toThrow("Another product already has SKU mz-2l");
  });
});

describe("RT-04: approval notifications are resolved when the item is decided", () => {
  it("a stock take's notification is read and resolved once it is approved", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const id = await call<string>(s.cashier, "submit_stock_take", { p_lines: [{ product_id: bread, counted: 9 }] });
    const note = async () => (await s.admin.from("notifications").select("read, resolved_at").eq("shop_id", s.shopId).eq("kind", "approval").single()).data!;
    expect(await note()).toMatchObject({ read: false, resolved_at: null });
    await call(s.owner, "approve_stock_take", { p_id: id, p_ok: true });
    const after = await note();
    expect(after.read).toBe(true);
    expect(after.resolved_at).not.toBeNull();
  });

  it("a shift's notification is resolved when its cash-up is approved", async () => {
    const s = await makeShop({ requireShift: true });
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    const { data: shift } = await s.admin.from("shifts").select("id").eq("shop_id", s.shopId).single();
    await call(s.cashier, "close_shift", { p: { shift_id: shift!.id, counted_usd: 900, counted_zwg: 0 } });
    await call(s.cashier, "explain_shift", { p_id: shift!.id, p_reason: "Gave too much change" });
    await call(s.owner, "approve_shift", { p_id: shift!.id });
    const { data } = await s.admin.from("notifications").select("read, resolved_at").eq("shop_id", s.shopId).eq("kind", "shift").single();
    expect(data!.read).toBe(true);
    expect(data!.resolved_at).not.toBeNull();
  });
});

describe("RT-05: last sign-in", () => {
  it("is recorded for every sign-in, including the owner's", async () => {
    const s = await makeShop(); // makeShop signs the owner and cashier in
    const { data } = await s.admin.from("memberships").select("login, last_login_at").eq("shop_id", s.shopId);
    for (const m of data!) expect(m.last_login_at, m.login).not.toBeNull();
  });
});

describe("RT-07: counts approved by someone else", () => {
  it("a one-person shop may approve its own count", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const id = await call<string>(s.owner, "submit_stock_take", { p_lines: [{ product_id: bread, counted: 9 }] });
    await call(s.owner, "approve_stock_take", { p_id: id, p_ok: true });
  });

  it("with a manager, the owner's own count needs someone else, unless the setting is turned off", async () => {
    const s = await makeShop();
    const mgr = await addManager(s);
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const id = await call<string>(s.owner, "submit_stock_take", { p_lines: [{ product_id: bread, counted: 9 }] });
    await expect(call(s.owner, "approve_stock_take", { p_id: id, p_ok: true })).rejects.toThrow("Someone else must approve your own count");
    await call(mgr.client, "approve_stock_take", { p_id: id, p_ok: true });

    await call(s.owner, "save_settings", { p: { countsNeedOtherApprover: false } });
    const id2 = await call<string>(s.owner, "submit_stock_take", { p_lines: [{ product_id: bread, counted: 8 }] });
    await call(s.owner, "approve_stock_take", { p_id: id2, p_ok: true });
  });

  it("saving one setting keeps the others", async () => {
    const s = await makeShop();
    await call(s.owner, "save_settings", { p: { receiptFooter: "Thank you" } });
    await call(s.owner, "save_settings", { p: { countsNeedOtherApprover: true } });
    const { data } = await s.admin.from("shops").select("settings").eq("id", s.shopId).single();
    expect(data!.settings).toMatchObject({ receiptFooter: "Thank you", countsNeedOtherApprover: true, requireShift: false });
  });
});

describe("RT-14: the audit log shows the refund", () => {
  it("a US$1.00 cash refund is logged as refunded US$1.00", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const sale = await call<{ id: string }>(s.owner, "complete_sale", { p: saleInput([[bread, 2]], [{ method_id: s.method["cash-usd"]!, amount_minor: 200 }]) });
    await call(s.owner, "return_sale", { p: { sale_id: sale.id, lines: [{ line: 1, qty: 1 }], reason: "Stale", refund_method_id: s.method["cash-usd"] } });
    const db = await loadDb(s);
    const entries = db.audit.filter((e) => e.action === "sale.return");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.after).toMatchObject({ refund_minor: 100, refund_usd_minor: 100, refund_currency: "USD" });
    expect(describeAudit(entries[0]!, { ...db, returns: [] })).toBe("Return MAIN-RT-000001: refunded US$1.00 by Cash (USD). Stale");
  });
});
