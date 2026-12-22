// Who may read and write what (BUG-11, BUG-12/21, BUG-13). Every check goes through the API the
// browser uses, signed in as the user in question.

import { beforeAll, describe, expect, it } from "vitest";
import { staffEmail } from "@/lib/auth";
import { addProduct, anonClient, call, makeShop, saleInput, signedIn, type TestShop } from "./helpers";

let a: TestShop;
let b: TestShop;
let bread: string;

beforeAll(async () => {
  [a, b] = await Promise.all([makeShop({ cash: true }), makeShop()]);
  bread = await addProduct(a, "Bread", 110, 80, 100);
  await call(a.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: a.method["cash-usd"]!, amount_minor: 110 }]) });
  await call(a.owner, "record_expense", { p: { date: a.today, category: "Rent", description: "Rent", currency: "USD", amount_minor: 2000, method: "Cash (USD)" } });
});

describe("cashier (BUG-11)", () => {
  it("setting the rate directly is refused with HTTP 403", async () => {
    const res = await a.cashier.rpc("set_rate", { p_rate: 30 });
    expect(res.status).toBe(403);
    expect(res.error?.code).toBe("42501");
  });

  it.each([
    ["save_product", { p: { name: "X", category: "C", price_minor: 1, avg_cost_minor: 1, stock: 0, reorder_at: 0 } }],
    ["adjust_stock", { p: { product_id: "00000000-0000-0000-0000-000000000000", qty: -1, reason: "theft" } }],
    ["record_expense", { p: { date: "2026-01-01", category: "Rent", currency: "USD", amount_minor: 1, method: "Cash (USD)" } }],
    ["save_settings", { p: {} }],
    ["save_shop", { p: { name: "Mine now" } }],
    ["submit_subscription_payment", { p: { method: "EcoCash", reference: "X", months: 1, currency: "USD", amount_minor: 500 } }],
    ["platform_shops", {}],
    ["correct_cost", { p: { product_id: "00000000-0000-0000-0000-000000000000", new_cost_minor: 1, note: "Cheaper" } }],
    ["receive_stock", { p: { supplier_id: "00000000-0000-0000-0000-000000000000", paid: false, items: [] } }],
    ["approve_stock_take", { p_id: "00000000-0000-0000-0000-000000000000", p_ok: true }],
  ])("%s is refused", async (fn, args) => {
    const res = await a.cashier.rpc(fn, args);
    expect(res.error?.code).toBe("42501");
  });

  it("sees products without their cost, and cannot read the products table directly", async () => {
    const { data } = await a.cashier.from("products_v").select("name, avg_cost_minor").eq("id", bread).single();
    expect(data).toEqual({ name: "Bread", avg_cost_minor: null });
    const { data: ownerView } = await a.owner.from("products_v").select("avg_cost_minor").eq("id", bread).single();
    expect(Number(ownerView!.avg_cost_minor)).toBe(80);
    const direct = await a.cashier.from("products").select("*");
    expect(direct.error?.code).toBe("42501");
  });

  it("cannot read expenses, suppliers, stock movements or cost lines", async () => {
    for (const t of ["expenses", "suppliers", "stock_movements", "goods_received", "cash_movements", "audit_log"]) {
      const { data, error } = await a.cashier.from(t).select("id");
      expect(error, t).toBeNull();
      expect(data, t).toEqual([]);
    }
    const { data: items } = await a.cashier.from("sale_items_v").select("unit_cost_minor");
    expect(items!.length).toBeGreaterThan(0);
    expect(items!.every((i) => i.unit_cost_minor === null)).toBe(true);
  });
});

describe("no direct writes, for anyone", () => {
  it("an owner cannot insert, update or delete tables directly", async () => {
    const ins = await a.owner.from("sales").insert({ shop_id: a.shopId, number: "X", client_tx_id: crypto.randomUUID(), cashier_id: a.ownerId, total_minor: 1, rate: 1 });
    expect(ins.error?.code).toBe("42501");
    const upd = await a.owner.from("customers").update({ balance_minor: 0 }).eq("shop_id", a.shopId);
    expect(upd.error?.code).toBe("42501");
    const del = await a.owner.from("rates").delete().eq("shop_id", a.shopId);
    expect(del.error?.code).toBe("42501");
  });
});

describe("internal functions are not callable from the app", () => {
  // Helpers start with "_"; the others are for the server (service role) only. Each is called with
  // arguments aimed at shop A, as a signed-out visitor and as shop B's owner.
  const internal: [string, (shop: string) => Record<string, unknown>][] = [
    ["_next_number", (shop) => ({ p_shop: shop, p_name: "sale", p_prefix: "S" })],
    ["_touch", (shop) => ({ p_shop: shop, topics: ["sales"] })],
    ["_rate_on", (shop) => ({ p_shop: shop, p_date: "2026-01-01" })],
    ["_current_rate", (shop) => ({ p_shop: shop })],
    ["_today", () => ({})],
    ["_norm_ref", () => ({ p: "x" })],
    ["backfill_shop", (shop) => ({ p_shop: shop })],
    ["create_shop", () => ({ p_owner: "00000000-0000-0000-0000-000000000000", p: {} })],
    ["login_locked_until", () => ({ p_key: "x" })],
    ["record_login_failure", () => ({ p_key: "x" })],
  ];
  for (const [fn, args] of internal) {
    it(`${fn} is refused for signed-out visitors and members`, async () => {
      for (const client of [anonClient(), b.owner]) {
        const { error } = await client.rpc(fn, args(a.shopId));
        expect(error?.code, `${fn} should be refused`).toMatch(/^(42501|PGRST202)$/);
      }
    });
  }
});

describe("shops are separate (Row Level Security)", () => {
  it("another shop's owner sees none of shop A's data", async () => {
    for (const t of ["sales", "customers", "expenses", "products_v", "memberships", "rates"]) {
      const { data, error } = await b.owner.from(t).select("shop_id").eq("shop_id", a.shopId);
      expect(error, t).toBeNull();
      expect(data, t).toEqual([]);
    }
    const { data: shop } = await b.owner.from("shops").select("id").eq("id", a.shopId);
    expect(shop).toEqual([]);
  });

  it("another shop's owner cannot void shop A's sale or sell shop A's product", async () => {
    const { data: sale } = await a.admin.from("sales").select("id").eq("shop_id", a.shopId).limit(1).single();
    await expect(call(b.owner, "void_sale", { p_id: sale!.id, p_reason: "x" })).rejects.toThrow("Sale not found");
    await expect(call(b.owner, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: b.method["cash-usd"]!, amount_minor: 110 }]) })).rejects.toThrow("no longer exists");
  });

  it("signed-out visitors read nothing", async () => {
    const anon = anonClient();
    for (const t of ["sales", "shops", "products_v", "memberships"]) {
      const { data, error } = await anon.from(t).select("*");
      expect(error?.code === "42501" || (Array.isArray(data) && data.length === 0), t).toBe(true);
    }
    const res = await anon.rpc("complete_sale", { p: {} });
    expect(res.error).toBeTruthy();
  });
});

describe("accounts", () => {
  it("a disabled member can no longer do anything", async () => {
    const s = await makeShop();
    await s.admin.from("memberships").update({ status: "disabled" }).eq("user_id", s.cashierId);
    const res = await s.cashier.rpc("open_shift", { p_float_usd: 0, p_float_zwg: 0 });
    expect(res.error?.code).toBe("42501");
    const { data } = await s.cashier.from("customers").select("id");
    expect(data).toEqual([]);
  });

  it("the access token carries the member's shop and role (used by the page guard)", async () => {
    const c = await signedIn(staffEmail(a.code, "cashier"));
    const { data } = await c.auth.getClaims();
    expect(data?.claims).toMatchObject({ app_role: "cashier", shop_id: a.shopId, platform_admin: false });
  });

  it("a platform admin without the second factor cannot use the console functions", async () => {
    const admin = a.admin;
    const email = `admin-${crypto.randomUUID().slice(0, 6)}@nexa.test`;
    const { data: u } = await admin.auth.admin.createUser({ email, password: "test-password-123", email_confirm: true });
    await admin.from("platform_admins").insert({ user_id: u.user!.id, full_name: "Test admin" });
    const c = await signedIn(email, "test-password-123");
    const res = await c.rpc("platform_shops");
    expect(res.error?.code).toBe("42501");
    await admin.auth.admin.deleteUser(u.user!.id);
  });
});
