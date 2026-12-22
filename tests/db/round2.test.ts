// Round 2 (retest of 22 Dec 2026) fixes that live in the database.
import { describe, expect, it } from "vitest";
import { OPENING_IMPORT_REF } from "@/lib/domain/productImport";
import { describeAudit } from "@/lib/audit";
import { addProduct, call, loadDb, makeShop, saleInput } from "./helpers";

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
