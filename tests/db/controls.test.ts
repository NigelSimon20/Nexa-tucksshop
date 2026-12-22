// Phase 3: controls and audit. Each describe block is named after the bug it covers; its tests
// failed before the fix.

import { describe, expect, it } from "vitest";
import { staffEmail } from "@/lib/auth";
import { profitForPeriod } from "@/lib/domain/profit";
import { cashOnHand } from "@/lib/data/selectors";
import { totp } from "../../e2e/helpers";
import { PASSWORD, addProduct, call, callOverride, loadDb, makeShop, saleInput, signedIn, type TestShop } from "./helpers";

/** Add a manager to a test shop and sign them in. */
async function addManager(s: TestShop) {
  const { data: u } = await s.admin.auth.admin.createUser({ email: staffEmail(s.code, "manager"), password: PASSWORD, email_confirm: true });
  await s.admin.from("memberships").insert({ shop_id: s.shopId, user_id: u.user!.id, full_name: "Rudo Manager", login: "manager", role: "manager" });
  return { id: u.user!.id, client: await signedIn(staffEmail(s.code, "manager")) };
}

const shiftOf = async (s: TestShop) => {
  const { data } = await s.admin.from("shifts").select("*").eq("shop_id", s.shopId).order("opened_at", { ascending: false }).limit(1).single();
  return data!;
};

describe("BUG-09: shifts and blind cash-up", () => {
  it("a new shop refuses a sale until the cashier opens a shift, and allows one open shift each", async () => {
    const s = await makeShop({ requireShift: true });
    const bread = await addProduct(s, "Bread", 100, 80, 10);
    const sale = () => call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) });
    await expect(sale()).rejects.toThrow("Open a shift before taking cash.");
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    await expect(call(s.cashier, "open_shift", { p_float_usd: 0, p_float_zwg: 0 })).rejects.toThrow("already have an open shift");
    const done = await sale();
    expect(done).toMatchObject({ shiftId: (await shiftOf(s)).id });
  });

  it("closing is blind: the database works out what was expected, and a matching count closes the shift", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "Bread", 100, 80, 10);
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 2]], [{ method_id: s.method["cash-usd"]!, amount_minor: 500 }]) });
    const shift = await shiftOf(s);
    // Before the count, the cashier's view of the shift has no expected figure.
    const { data: before } = await s.cashier.from("shifts").select("expected_usd_minor").eq("id", shift.id).single();
    expect(before!.expected_usd_minor).toBeNull();
    const r = await call(s.cashier, "close_shift", { p: { shift_id: shift.id, counted_usd: 1200, counted_zwg: 0 } });
    expect(r).toEqual({ status: "closed", expected_usd: 1200, expected_zwg: 0, difference_usd: 0, difference_zwg: 0 });
  });

  it("a difference needs a reason and someone else's approval, then posts to cash and the P&L", async () => {
    const s = await makeShop();
    const mgr = await addManager(s);
    const bread = await addProduct(s, "Bread", 100, 80, 10);
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 2]], [{ method_id: s.method["cash-usd"]!, amount_minor: 500 }]) });
    const shift = await shiftOf(s);
    const r = await call(s.cashier, "close_shift", { p: { shift_id: shift.id, counted_usd: 1150, counted_zwg: 0 } });
    expect(r).toMatchObject({ status: "counted", expected_usd: 1200, difference_usd: -50 });
    // The count can't be redone once the expected figure is known.
    await expect(call(s.cashier, "close_shift", { p: { shift_id: shift.id, counted_usd: 1200, counted_zwg: 0 } })).rejects.toThrow("already been counted");
    await expect(call(s.cashier, "approve_shift", { p_id: shift.id })).rejects.toMatchObject({ code: "42501" });
    await expect(call(mgr.client, "approve_shift", { p_id: shift.id })).rejects.toThrow("not given a reason");
    await call(s.cashier, "explain_shift", { p_id: shift.id, p_reason: "Gave too much change" });
    await call(mgr.client, "approve_shift", { p_id: shift.id, p_note: "Checked" });

    expect(await shiftOf(s)).toMatchObject({ status: "closed", over_short_usd_minor: -50, difference_reason: "Gave too much change", approved_by: mgr.id });
    const db = await loadDb(s);
    // RT-01: after the count, cash on hand is what was counted (float 10.00 + sale 5.00 − change 3.00 − short 0.50).
    expect(cashOnHand(db).USD).toBe(1150);
    const pl = profitForPeriod(db, { from: s.today, to: s.today });
    expect(pl.cashOverShort).toBe(-50);
    expect(pl.net).toBe(pl.summary.gross - 50);
  });

  it("a manager can't approve their own cash-up when someone else can", async () => {
    const s = await makeShop();
    const mgr = await addManager(s);
    await call(mgr.client, "open_shift", { p_float_usd: 0, p_float_zwg: 0 });
    const shift = await shiftOf(s);
    await call(mgr.client, "close_shift", { p: { shift_id: shift.id, counted_usd: 100, counted_zwg: 0 } });
    await call(mgr.client, "explain_shift", { p_id: shift.id, p_reason: "Found a note" });
    await expect(call(mgr.client, "approve_shift", { p_id: shift.id })).rejects.toThrow("Someone else must approve");
    await call(s.owner, "approve_shift", { p_id: shift.id });
    expect((await shiftOf(s)).over_short_usd_minor).toBe(100);
  });

  it("a ZiG difference is valued at the rate when the drawer was counted", async () => {
    const s = await makeShop();
    await call(s.cashier, "open_shift", { p_float_usd: 0, p_float_zwg: 10000 });
    const shift = await shiftOf(s);
    await call(s.cashier, "close_shift", { p: { shift_id: shift.id, counted_usd: 0, counted_zwg: 7325 } });
    await call(s.cashier, "explain_shift", { p_id: shift.id, p_reason: "Short" });
    await call(s.owner, "set_rate", { p_rate: 30 });
    await call(s.owner, "approve_shift", { p_id: shift.id });
    expect((await shiftOf(s)).over_short_usd_minor).toBe(-100); // ZiG 26.75 at 26.75
  });
});

describe("BUG-25: stock takes are approved before stock changes", () => {
  it("a cashier's count changes nothing until approved, and the cashier never sees the system quantity", async () => {
    const s = await makeShop();
    const salt = await addProduct(s, "Salt", 100, 80, 10);
    const take = await call<string>(s.cashier, "submit_stock_take", { p_lines: [{ product_id: salt, counted: 6 }] });
    expect((await s.admin.from("products").select("stock").eq("id", salt).single()).data!.stock).toBe(10);
    const { data: lines } = await s.cashier.from("stock_take_lines").select("expected");
    expect(lines).toEqual([]);
    const { data: mine } = await s.cashier.from("stock_takes").select("status");
    expect(mine).toEqual([{ status: "submitted" }]);
    await expect(call(s.cashier, "approve_stock_take", { p_id: take, p_ok: true })).rejects.toMatchObject({ code: "42501" });

    // A sale between the count and the approval is not undone: only the counted difference posts.
    await call(s.owner, "complete_sale", { p: saleInput([[salt, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) });
    await call(s.owner, "approve_stock_take", { p_id: take, p_ok: true });
    expect((await s.admin.from("products").select("stock").eq("id", salt).single()).data!.stock).toBe(5);
    const pl = profitForPeriod(await loadDb(s), { from: s.today, to: s.today });
    expect(pl.losses).toEqual([{ reason: "count", valueMinor: -320 }]);
  });

  it("a rejected count needs a reason and changes nothing", async () => {
    const s = await makeShop();
    const salt = await addProduct(s, "Salt", 100, 80, 10);
    const take = await call<string>(s.cashier, "submit_stock_take", { p_lines: [{ product_id: salt, counted: 2 }] });
    await expect(call(s.owner, "approve_stock_take", { p_id: take, p_ok: false })).rejects.toThrow("Say why");
    await call(s.owner, "approve_stock_take", { p_id: take, p_ok: false, p_note: "Back shelf not counted" });
    expect((await s.admin.from("products").select("stock").eq("id", salt).single()).data!.stock).toBe(10);
    const { data } = await s.admin.from("stock_takes").select("status, decision_note").eq("id", take).single();
    expect(data).toEqual({ status: "rejected", decision_note: "Back shelf not counted" });
  });
});

describe("BUG-27: expense photos", () => {
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" });

  it("an owner uploads a receipt photo to <shop>/<expense>.jpg; cashiers and other shops can't read it", async () => {
    const s = await makeShop({ cash: true });
    const other = await makeShop();
    const id = await call<string>(s.owner, "record_expense", { p: { date: s.today, category: "Rent", description: "Stall", currency: "USD", amount_minor: 1500, method: "Cash (USD)" } });
    await expect(call(s.owner, "attach_expense_photo", { p_id: id })).rejects.toThrow("did not upload");
    const path = `${s.shopId}/${id}.jpg`;

    expect((await s.cashier.storage.from("expense-photos").upload(path, jpeg, { contentType: "image/jpeg" })).error).toBeTruthy();
    expect((await other.owner.storage.from("expense-photos").upload(path, jpeg, { contentType: "image/jpeg" })).error).toBeTruthy();
    expect((await s.owner.storage.from("expense-photos").upload(`${s.shopId}/${crypto.randomUUID()}.jpg`, jpeg, { contentType: "image/jpeg" })).error).toBeTruthy();
    expect((await s.owner.storage.from("expense-photos").upload(path, jpeg, { contentType: "image/jpeg" })).error).toBeNull();
    await call(s.owner, "attach_expense_photo", { p_id: id });

    const { data } = await s.admin.from("expenses").select("attachment_path").eq("id", id).single();
    expect(data!.attachment_path).toBe(path);
    expect((await s.owner.storage.from("expense-photos").download(path)).error).toBeNull();
    expect((await s.cashier.storage.from("expense-photos").download(path)).error).toBeTruthy();
    expect((await other.owner.storage.from("expense-photos").download(path)).error).toBeTruthy();
    await s.admin.storage.from("expense-photos").remove([path]);
  });
});

/** A platform admin signed in with their second factor (aal2), as the console requires. */
async function platformAdmin(s: TestShop) {
  const email = `admin-${crypto.randomUUID().slice(0, 6)}@nexa.test`;
  const { data: u } = await s.admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  await s.admin.from("platform_admins").insert({ user_id: u.user!.id, full_name: "Rudo Nexa" });
  const c = await signedIn(email);
  const { data: f, error } = await c.auth.mfa.enroll({ factorType: "totp" });
  if (error) throw error;
  const v = await c.auth.mfa.challengeAndVerify({ factorId: f.id, code: totp(f.totp.secret) });
  if (v.error) throw v.error;
  return { id: u.user!.id, client: c };
}

describe("BUG-29 and BUG-30: console decisions are recorded, reasoned and reversible", () => {
  it("rejecting needs a reason; the shop is told why and sees it; it is audited", async () => {
    const s = await makeShop();
    const admin = await platformAdmin(s);
    await call(s.owner, "submit_subscription_payment", { p: { method: "EcoCash", reference: "MP9", months: 1, currency: "USD", amount_minor: 500 } });
    const { data: sp } = await s.admin.from("subscription_payments").select("id").eq("shop_id", s.shopId).single();
    await expect(call(admin.client, "decide_subscription_payment", { p: { id: sp!.id, ok: false } })).rejects.toThrow("Choose why");
    await expect(call(admin.client, "decide_subscription_payment", { p: { id: sp!.id, ok: false, reason: "other" } })).rejects.toThrow("Say why");
    await call(admin.client, "decide_subscription_payment", { p: { id: sp!.id, ok: false, reason: "amount_wrong", note: "We received US$4" } });
    await expect(call(admin.client, "decide_subscription_payment", { p: { id: sp!.id, ok: true } })).rejects.toThrow("already been decided");

    const db = await loadDb(s);
    expect(db.subscriptionPayments[0]).toMatchObject({ status: "rejected", decisionReason: "amount_wrong", decisionNote: "We received US$4", decidedByName: "Rudo Nexa" });
    expect(db.notifications.find((n) => n.kind === "subscription")?.body).toContain("different from the amount entered. We received US$4");
    const { data: audit } = await s.admin.from("audit_log").select("action, user_id").eq("shop_id", s.shopId).eq("entity", "subscription_payments");
    expect(audit).toEqual([{ action: "subscription.reject", user_id: admin.id }]);
  });

  it("a confirmed payment can be reversed with a reason, taking its months off again", async () => {
    const s = await makeShop();
    const admin = await platformAdmin(s);
    const { data: before } = await s.admin.from("shops").select("trial_ends_at").eq("id", s.shopId).single();
    await call(s.owner, "submit_subscription_payment", { p: { method: "EcoCash", reference: "MP10", months: 3, currency: "USD", amount_minor: 1500 } });
    const { data: sp } = await s.admin.from("subscription_payments").select("id").eq("shop_id", s.shopId).single();
    await call(admin.client, "decide_subscription_payment", { p: { id: sp!.id, ok: true } });
    expect((await s.admin.from("shops").select("subscription_status").eq("id", s.shopId).single()).data!.subscription_status).toBe("active");
    await expect(call(admin.client, "reverse_subscription_payment", { p_id: sp!.id, p_reason: "" })).rejects.toThrow("Say why");
    await call(admin.client, "reverse_subscription_payment", { p_id: sp!.id, p_reason: "Not on the statement" });
    const { data: after } = await s.admin.from("shops").select("trial_ends_at, subscription_status").eq("id", s.shopId).single();
    expect(after).toEqual({ trial_ends_at: before!.trial_ends_at, subscription_status: "trial" });
    const { data: audit } = await s.admin.from("audit_log").select("action").eq("shop_id", s.shopId).eq("entity", "subscription_payments").order("at");
    expect(audit!.map((a) => a.action)).toEqual(["subscription.confirm", "subscription.reverse"]);
  });

  it("shop staff can't decide or reverse", async () => {
    const s = await makeShop();
    await expect(call(s.owner, "decide_subscription_payment", { p: { id: crypto.randomUUID(), ok: true } })).rejects.toMatchObject({ code: "42501" });
    await expect(call(s.owner, "reverse_subscription_payment", { p_id: crypto.randomUUID(), p_reason: "x" })).rejects.toMatchObject({ code: "42501" });
  });
});

describe("BUG-19/31: the console counts completed sales only", () => {
  it("Sales (30d) leaves out voided sales and reports them separately", async () => {
    const s = await makeShop();
    const admin = await platformAdmin(s);
    const p = await addProduct(s, "Bread", 100, 80, 10);
    const a = await call<{ id: string }>(s.owner, "complete_sale", { p: saleInput([[p, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) });
    await call(s.owner, "complete_sale", { p: saleInput([[p, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) });
    await call(s.owner, "void_sale", { p_id: a.id, p_reason: "Wrong item" });
    const { data, error } = await admin.client.rpc("platform_shops");
    if (error) throw error;
    const row = (data as { id: string; sales_30d: number; voided_30d: number }[]).find((r) => r.id === s.shopId);
    expect(row).toMatchObject({ sales_30d: 1, voided_30d: 1 });
  });
});

describe("BUG-28: stock alerts follow every stock change", () => {
  it("one alert per product; resolved when stock rises above the reorder level, by any route", async () => {
    const s = await makeShop();
    const p = await addProduct(s, "Bread", 100, 80, 6, { reorder_at: 5 });
    const alerts = async () => (await s.admin.from("notifications").select("kind, body, read, resolved_at").eq("product_id", p).order("at")).data!;
    const sell = (qty: number) => call(s.owner, "complete_sale", { p: saleInput([[p, qty]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 * qty }]) });
    expect(await alerts()).toEqual([]);
    await sell(1);
    await sell(1);
    expect(await alerts()).toMatchObject([{ kind: "low_stock", body: "4 left (reorder at 5).", resolved_at: null }]);
    // A manual change of the reorder level is a stock change too.
    await s.admin.from("products").update({ reorder_at: 2 }).eq("id", p);
    expect((await alerts())[0]!.resolved_at).not.toBeNull();
    await sell(4);
    const now = await alerts();
    expect(now).toHaveLength(2);
    expect(now[1]).toMatchObject({ kind: "out_of_stock", read: false, resolved_at: null });
  });
});

describe("SEC-8: audit log", () => {
  it("records voids, price changes, the rate, staff changes, payments and settings, with who did them", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "Bread", 100, 80, 10);
    const sale = await call<{ id: string }>(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: 100 }]) });
    await call(s.owner, "void_sale", { p_id: sale.id, p_reason: "Rang up twice" });
    await call(s.owner, "save_product", { p: { id: bread, name: "Bread", category: "Groceries", price_minor: 120, reorder_at: 0 } });
    await call(s.owner, "set_rate", { p_rate: 30 });
    await call(s.owner, "save_settings", { p: { receiptWidth: "80" } });
    const c = await s.admin.from("customers").insert({ shop_id: s.shopId, name: "Mai Ruvimbo", credit_limit_minor: 3000, balance_minor: 1000 }).select("id").single();
    await call(s.cashier, "receive_customer_payment", { p: { customer_id: c.data!.id, method_id: s.method["cash-usd"], amount_minor: 500 } });
    // The staff route uses the service role and says who acted through updated_by.
    await s.admin.from("memberships").update({ role: "manager", updated_by: s.ownerId }).eq("user_id", s.cashierId);

    const { data } = await s.admin.from("audit_log").select("action, user_id, before, after").eq("shop_id", s.shopId).order("at");
    const by = (action: string) => data!.filter((r) => r.action === action).map((r) => r.user_id);
    expect(by("sale.void")).toEqual([s.ownerId]);
    expect(by("product.price")).toEqual([s.ownerId]);
    expect(by("rate.set")).toEqual([s.ownerId, s.ownerId]); // shop creation, then 30
    // The first entry is makeShop() turning requireShift off with the service role (no user).
    expect(by("shop.settings")).toEqual([null, s.ownerId]);
    expect(by("customer.payment")).toEqual([s.cashierId]);
    expect(by("staff.update")).toEqual([s.ownerId]);
    const price = data!.find((r) => r.action === "product.price")!;
    expect([price.before.price_minor, price.after.price_minor]).toEqual([100, 120]);
  });

  it("only managers and owners read it, and nobody can change it", async () => {
    const s = await makeShop();
    await call(s.owner, "set_rate", { p_rate: 30 });
    expect((await s.cashier.from("audit_log").select("id")).data).toEqual([]);
    expect((await s.owner.from("audit_log").select("id")).data!.length).toBeGreaterThan(0);
    expect((await s.owner.from("audit_log").update({ action: "x" }).eq("shop_id", s.shopId)).error).toBeTruthy();
    const { error } = await s.admin.from("audit_log").update({ action: "x" }).eq("shop_id", s.shopId);
    expect(error?.message).toContain("cannot be changed");
  });
});

describe("Returns: partial returns and refunds", () => {
  it("refunds a line's share of what was paid, puts stock back, and takes it off revenue and cost", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "Bread", 100, 80, 10);
    // 3 bread with a 0.30 discount: paid 2.70
    const sale = await call<{ id: string }>(s.owner, "complete_sale", { p: saleInput([[bread, 3]], [{ method_id: s.method["cash-usd"]!, amount_minor: 270 }], { discount_minor: 30 }) });
    await expect(call(s.cashier, "return_sale", { p: { sale_id: sale.id, lines: [{ line: 1, qty: 1 }], reason: "Stale", refund_method_id: s.method["cash-usd"] } })).rejects.toMatchObject({ code: "42501" });
    // The shop holds no ZiG cash, so the owner overrides the cash check (RT-02).
    await callOverride(s.owner, "return_sale", { p: { sale_id: sale.id, lines: [{ line: 1, qty: 2 }], reason: "Stale", refund_method_id: s.method["cash-zwg"] } }, "Paid from the safe");
    await expect(call(s.owner, "return_sale", { p: { sale_id: sale.id, lines: [{ line: 1, qty: 2 }], reason: "Again", refund_method_id: s.method["cash-usd"] } })).rejects.toThrow("Only 1 of Bread");

    const db = await loadDb(s);
    expect(db.returns[0]).toMatchObject({ refundUsdMinor: 180, refundCurrency: "ZWG", refundMinor: 4815, costMinor: 160 });
    expect(db.products.find((p) => p.id === bread)!.stock).toBe(9);
    expect(cashOnHand(db)).toEqual({ USD: 270, ZWG: -4815 });
    const pl = profitForPeriod(db, { from: s.today, to: s.today });
    expect([pl.summary.revenue, pl.returnsValue, pl.summary.cost, pl.returnsCost, pl.gross]).toEqual([270, 180, 240, 160, 270 - 180 - (240 - 160)]);
  });

  it("a credit sale's return can come off the customer's account", async () => {
    const s = await makeShop();
    const bread = await addProduct(s, "Bread", 100, 80, 10);
    const { data: c } = await s.admin.from("customers").insert({ shop_id: s.shopId, name: "Mai Ruvimbo", credit_limit_minor: 3000 }).select("id").single();
    const sale = await call<{ id: string }>(s.owner, "complete_sale", { p: saleInput([[bread, 2]], [], { customer_id: c!.id, allow_credit: true }) });
    await call(s.owner, "return_sale", { p: { sale_id: sale.id, lines: [{ line: 1, qty: 1 }], reason: "Wrong item", refund_method_id: null } });
    expect((await s.admin.from("customers").select("balance_minor").eq("id", c!.id).single()).data!.balance_minor).toBe(100);
  });
});

describe("Supplier returns and cash in/out", () => {
  it("goods returned to a supplier leave stock at average cost and come off what you owe", async () => {
    const s = await makeShop();
    const oil = await addProduct(s, "Oil", 300, 150, 10);
    await call(s.owner, "return_to_supplier", { p: { supplier_id: s.supplierId, credit_note: "CN-4", items: [{ product_id: oil, qty: 3 }] } });
    const db = await loadDb(s);
    expect(db.products.find((p) => p.id === oil)!.stock).toBe(7);
    expect(db.suppliers[0]!.balanceMinor).toBe(-450);
    expect(db.supplierLedger.map((l) => [l.kind, l.amountMinor])).toContainEqual(["return", -450]);
    await expect(call(s.owner, "return_to_supplier", { p: { supplier_id: s.supplierId, items: [{ product_id: oil, qty: 8 }] } })).rejects.toThrow("Only 7");
  });

  it("cash added or taken out goes on the shift and into the expected drawer; cashiers need an open shift", async () => {
    const s = await makeShop();
    await expect(call(s.cashier, "cash_drawer", { p: { kind: "drop", currency: "USD", amount_minor: 500, note: "To safe" } })).rejects.toMatchObject({ code: "42501" });
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    await call(s.cashier, "cash_drawer", { p: { kind: "drop", currency: "USD", amount_minor: 600, note: "To safe" } });
    await call(s.cashier, "cash_drawer", { p: { kind: "float", currency: "ZWG", amount_minor: 2000, note: "Change from owner" } });
    await expect(call(s.cashier, "cash_drawer", { p: { kind: "petty_cash", currency: "USD", amount_minor: 50, note: "Bread" } })).rejects.toMatchObject({ code: "42501" });
    const shift = await shiftOf(s);
    const r = await call(s.cashier, "close_shift", { p: { shift_id: shift.id, counted_usd: 400, counted_zwg: 2000 } });
    expect(r).toMatchObject({ status: "closed", expected_usd: 400, expected_zwg: 2000 });
  });
});
