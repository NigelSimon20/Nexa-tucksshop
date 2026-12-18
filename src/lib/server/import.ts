// Import a browser-only database (the old app's "nexa-demo-db" localStorage value) into Supabase as
// a new shop. Used by:
//   - scripts/import-shop.ts  (pilot shops that used the demo build)
//   - scripts/seed-demo.ts and the demo reset route (the demo shop, built from src/lib/data/seed.ts)
// Server only: it uses the service-role client.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DB } from "../types";
import { staffEmail } from "../auth";

export interface ImportOptions {
  code: string;
  name?: string;
  isDemo?: boolean;
  /** Password for each user's sign-in name. */
  passwordFor: (login: string) => string;
  /** Make everyone choose their own password at first sign-in. */
  mustChangePassword?: boolean;
}

export interface ImportResult {
  shopId: string;
  users: { login: string; role: string; userId: string }[];
}

const uuid = () => crypto.randomUUID();

/** The rate in force at the end of a Harare day: the same rule as _rate_on() in the database. */
function rateOn(db: DB, date: string): number {
  const end = Date.parse(`${date}T00:00:00+02:00`) + 86_400_000;
  const byTime = [...db.rates].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return [...byTime].reverse().find((r) => Date.parse(r.at) < end)?.rate ?? byTime[0]?.rate ?? 1;
}

/** A movement's unit cost when the old app didn't keep one: its sale line's cost, else the product's average cost. */
function unitCostOf(db: DB, m: DB["movements"][number]): number {
  if (m.unitCostMinor != null) return m.unitCostMinor;
  const line = db.sales.find((s) => s.number === m.ref)?.items.find((i) => i.productId === m.productId);
  return line?.unitCostMinor ?? db.products.find((p) => p.id === m.productId)?.avgCostMinor ?? 0;
}

async function insert(admin: SupabaseClient, table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from(table).insert(rows.slice(i, i + 500));
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

export async function importShopDb(admin: SupabaseClient, db: DB, opts: ImportOptions): Promise<ImportResult> {
  const code = opts.code.trim().toLowerCase();
  const { data: clash } = await admin.from("shops").select("id").eq("code", code).maybeSingle();
  if (clash) throw new Error(`A shop with code "${code}" already exists`);

  // Users first: they need Supabase Auth accounts.
  const userId = new Map<string, string>();
  const created: ImportResult["users"] = [];
  try {
    for (const u of db.users) {
      const { data, error } = await admin.auth.admin.createUser({
        email: staffEmail(code, u.login),
        password: opts.passwordFor(u.login),
        email_confirm: true,
        user_metadata: { full_name: u.fullName },
      });
      if (error || !data.user) throw new Error(`User ${u.login}: ${error?.message}`);
      userId.set(u.id, data.user.id);
      created.push({ login: u.login, role: u.role, userId: data.user.id });
    }

    const shopId = uuid();
    const owner = created.find((u) => u.role === "owner")?.userId ?? created[0]?.userId ?? null;
    const by = (id: string | undefined) => (id && userId.get(id)) || owner;

    await insert(admin, "shops", [{
      id: shopId, name: opts.name ?? db.shop.name, code, phone: db.shop.phone, address: db.shop.address, plan: "tuckshop",
      subscription_status: db.shop.subscriptionStatus, trial_ends_at: db.shop.trialEndsAt, settings: db.settings,
      expense_categories: db.expenseCategories, is_demo: Boolean(opts.isDemo), created_at: db.shop.createdAt, created_by: owner,
    }]);
    await insert(admin, "memberships", db.users.map((u) => ({
      shop_id: shopId, user_id: userId.get(u.id), full_name: u.fullName, login: u.login, phone: u.phone, role: u.role, status: u.status,
      must_change_password: Boolean(opts.mustChangePassword), last_login_at: u.lastLoginAt, created_by: owner,
    })));

    const methodId = new Map(db.paymentMethods.map((m) => [m.id, uuid()]));
    await insert(admin, "payment_methods", db.paymentMethods.map((m, i) => ({
      id: methodId.get(m.id), shop_id: shopId, code: m.id.replace(/^pm-/, ""), name: m.name, kind: m.kind, currency: m.currency,
      requires_reference: m.requiresReference, sort: i + 1, created_by: owner,
    })));

    const productId = new Map(db.products.map((p) => [p.id, uuid()]));
    await insert(admin, "products", db.products.map((p) => ({
      id: productId.get(p.id), shop_id: shopId, sku: p.sku, barcode: p.barcode, name: p.name, category: p.category, price_minor: p.priceMinor,
      avg_cost_minor: p.avgCostMinor, stock: p.stock, reorder_at: p.reorderAt, unit: p.unit, favourite: p.favourite, active: p.active, created_by: owner,
    })));

    const customerId = new Map(db.customers.map((c) => [c.id, uuid()]));
    await insert(admin, "customers", db.customers.map((c) => ({
      id: customerId.get(c.id), shop_id: shopId, name: c.name, phone: c.phone, credit_limit_minor: c.creditLimitMinor, balance_minor: c.balanceMinor,
      last_payment_at: c.lastPaymentAt, created_by: owner,
    })));
    await insert(admin, "customer_ledger", db.customerLedger.filter((l) => customerId.has(l.customerId)).map((l) => ({
      shop_id: shopId, customer_id: customerId.get(l.customerId), at: l.at, kind: l.kind, ref: l.ref, amount_minor: l.amountMinor, created_at: l.at, created_by: owner,
    })));

    const supplierId = new Map(db.suppliers.map((s) => [s.id, uuid()]));
    await insert(admin, "suppliers", db.suppliers.map((s) => ({ id: supplierId.get(s.id), shop_id: shopId, name: s.name, phone: s.phone, balance_minor: s.balanceMinor, created_by: owner })));

    const grnId = new Map(db.receipts.map((r) => [r.id, uuid()]));
    await insert(admin, "goods_received", db.receipts.filter((r) => supplierId.has(r.supplierId)).map((r) => ({
      id: grnId.get(r.id), shop_id: shopId, number: r.number, at: r.at, supplier_id: supplierId.get(r.supplierId), invoice_ref: r.invoiceRef,
      total_minor: r.totalMinor, paid: r.paid, created_at: r.at, created_by: owner,
    })));
    await insert(admin, "goods_received_lines", db.receipts.filter((r) => supplierId.has(r.supplierId)).flatMap((r) => r.items.filter((i) => productId.has(i.productId)).map((i) => ({
      shop_id: shopId, goods_received_id: grnId.get(r.id), product_id: productId.get(i.productId), qty: i.qty, unit_cost_minor: i.unitCostMinor, created_by: owner,
    }))));

    const shiftId = new Map(db.shifts.map((s) => [s.id, uuid()]));
    await insert(admin, "shifts", db.shifts.filter((s) => userId.has(s.cashierId)).map((s) => ({
      id: shiftId.get(s.id), shop_id: shopId, number: s.number, cashier_id: userId.get(s.cashierId), opened_at: s.openedAt, closed_at: s.closedAt,
      float_usd_minor: s.float.USD, float_zwg_minor: s.float.ZWG, counted_usd_minor: s.counted?.USD ?? null, counted_zwg_minor: s.counted?.ZWG ?? null,
      expected_usd_minor: s.expected?.USD ?? null, expected_zwg_minor: s.expected?.ZWG ?? null, status: s.status, created_at: s.openedAt, created_by: userId.get(s.cashierId),
    })));

    const saleId = new Map(db.sales.map((s) => [s.id, uuid()]));
    const sales = db.sales.filter((s) => s.items.every((i) => productId.has(i.productId)));
    await insert(admin, "sales", sales.map((s) => ({
      id: saleId.get(s.id), shop_id: shopId, number: s.number, client_tx_id: uuid(), at: s.at, cashier_id: by(s.cashierId),
      customer_id: s.customerId ? (customerId.get(s.customerId) ?? null) : null, discount_minor: s.discountMinor, total_minor: s.totalMinor,
      change_minor: s.changeMinor, change_currency: s.changeCurrency, credit_minor: s.creditMinor, rate: s.rate, status: s.status,
      void_reason: s.voidReason ?? null, created_at: s.at, created_by: by(s.cashierId),
    })));
    await insert(admin, "sale_items", sales.flatMap((s) => s.items.map((i, n) => ({
      shop_id: shopId, sale_id: saleId.get(s.id), line: n + 1, product_id: productId.get(i.productId), name: i.name, qty: i.qty,
      unit_price_minor: i.unitPriceMinor, unit_cost_minor: i.unitCostMinor, created_at: s.at, created_by: by(s.cashierId),
    }))));
    await insert(admin, "sale_payments", sales.flatMap((s) => s.payments.filter((p) => methodId.has(p.methodId)).map((p, n) => ({
      shop_id: shopId, sale_id: saleId.get(s.id), line: n + 1, method_id: methodId.get(p.methodId), method_name: p.methodName, kind: p.kind,
      currency: p.currency, amount_minor: p.amountMinor, reference: p.reference ?? null, voided: s.status === "voided", created_at: s.at, created_by: by(s.cashierId),
    }))));

    await insert(admin, "stock_movements", db.movements.filter((m) => productId.has(m.productId)).map((m) => ({
      shop_id: shopId, product_id: productId.get(m.productId), at: m.at, type: m.type, qty: m.qty, unit_cost_minor: unitCostOf(db, m), ref: m.ref, created_at: m.at, created_by: by(m.userId),
    })));
    await insert(admin, "adjustments", db.adjustments.filter((a) => productId.has(a.productId)).map((a) => ({
      shop_id: shopId, number: a.number, at: a.at, product_id: productId.get(a.productId), qty: a.qty, reason: a.reason, note: a.note, created_at: a.at, created_by: by(a.userId),
    })));
    const takeId = new Map(db.stockTakes.map((t) => [t.id, uuid()]));
    await insert(admin, "stock_takes", db.stockTakes.map((t) => ({ id: takeId.get(t.id), shop_id: shopId, number: t.number, at: t.at, created_at: t.at, created_by: by(t.userId) })));
    await insert(admin, "stock_take_lines", db.stockTakes.flatMap((t) => t.lines.filter((l) => productId.has(l.productId)).map((l) => ({
      shop_id: shopId, stock_take_id: takeId.get(t.id), product_id: productId.get(l.productId), expected: l.expected, counted: l.counted, created_by: by(t.userId),
    }))));

    await insert(admin, "expenses", db.expenses.map((e) => {
      // Older exports kept no rate: use the one in force on the expense date (BUG-01).
      const rate = e.rate ?? rateOn(db, e.date);
      const usd = e.amountUsdMinor ?? (e.currency === "USD" ? e.amountMinor : Math.max(1, Math.round(e.amountMinor / rate)));
      return {
      shop_id: shopId, number: e.number, date: e.date, category: e.category, description: e.description, currency: e.currency, amount_minor: e.amountMinor,
      rate, amount_usd_minor: usd, method: e.method, reference: e.reference, status: e.status, void_reason: e.voidReason ?? null, created_by: owner,
      };
    }));
    await insert(admin, "rates", db.rates.map((r) => ({ shop_id: shopId, at: r.at, rate: r.rate, set_by_name: r.setBy, created_at: r.at, created_by: owner })));
    await insert(admin, "notifications", db.notifications.map((n) => ({ shop_id: shopId, at: n.at, kind: n.kind, title: n.title, body: n.body, read: n.read, href: n.href ?? null, created_at: n.at })));
    await insert(admin, "subscription_payments", db.subscriptionPayments.filter((p) => p.shopId === db.shop.id).map((p) => ({
      shop_id: shopId, at: p.at, method: p.method, reference: p.reference, months: p.months, currency: p.currency, amount_minor: p.amountMinor, status: p.status, created_at: p.at, created_by: owner,
    })));
    await insert(admin, "held_carts", db.held.map((h) => ({
      shop_id: shopId, at: h.at, label: h.label, lines: h.lines.filter((l) => productId.has(l.productId)).map((l) => ({ productId: productId.get(l.productId), qty: l.qty })), created_by: owner,
    })));

    // Carry on numbering where the browser left off.
    const counters = Object.entries(db.counters).filter(([, v]) => Number.isFinite(v) && v > 0);
    await insert(admin, "counters", counters.map(([name, value]) => ({ shop_id: shopId, name, value })));

    // Fill in the history the old app didn't keep: opening stock, supplier and customer ledgers,
    // cash movements, sale shifts (see supabase/migrations/*_backfill.sql).
    const { error: fill } = await admin.rpc("backfill_shop", { p_shop: shopId });
    if (fill) throw new Error(`backfill_shop: ${fill.message}`);

    return { shopId, users: created };
  } catch (e) {
    // Undo: the shop's rows go with the shop; the auth users must be deleted one by one.
    await admin.from("shops").delete().eq("code", code);
    for (const u of created) await admin.auth.admin.deleteUser(u.userId);
    throw e;
  }
}

/** Delete a shop, all its data and its members' sign-ins. */
export async function deleteShop(admin: SupabaseClient, code: string): Promise<void> {
  const { data: shop } = await admin.from("shops").select("id").eq("code", code).maybeSingle();
  if (!shop) return;
  const { data: members } = await admin.from("memberships").select("user_id").eq("shop_id", shop.id);
  const { error } = await admin.from("shops").delete().eq("id", shop.id);
  if (error) throw new Error(`Deleting shop ${code}: ${error.message}`);
  for (const m of members ?? []) await admin.auth.admin.deleteUser(m.user_id as string);
}
