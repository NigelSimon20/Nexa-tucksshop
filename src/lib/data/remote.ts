// Loads a shop's data from Supabase into the app's DB shape, so pages keep working unchanged.
// Row Level Security decides what each user gets back: a cashier's load has no suppliers,
// expenses or costs in it.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Currency, DB, PaymentKind, Role, Sale, Shop, User } from "../types";

/** Groups of tables that are reloaded together when Realtime says a topic changed. */
export type Topic =
  | "shop" | "staff" | "products" | "sales" | "customers" | "notifications" | "stock" | "buying"
  | "expenses" | "shifts" | "rates" | "held" | "subscription" | "cash" | "audit";

export const ALL_TOPICS: Topic[] = ["shop", "staff", "products", "sales", "customers", "notifications", "stock", "buying", "expenses", "shifts", "rates", "held", "subscription", "cash", "audit"];

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Every row of a table or view, 1000 at a time (PostgREST returns at most 1000 per request). */
async function all(sb: SupabaseClient, table: string, order = "created_at", asc = true): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select("*").order(order, { ascending: asc }).order("id").range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data as Row[]));
    if (!data || data.length < 1000) return out;
  }
}

/** Like Map.groupBy, which older Android browsers lack. */
function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

const toCurrency = (v: unknown) => (v === "ZWG" ? "ZWG" : "USD") as Currency;

async function loadShop(sb: SupabaseClient, shopId: string): Promise<Pick<DB, "shop" | "settings" | "expenseCategories" | "paymentMethods">> {
  const [{ data: shop, error }, methods] = await Promise.all([sb.from("shops").select("*").eq("id", shopId).single(), all(sb, "payment_methods", "sort")]);
  if (error) throw new Error(`shops: ${error.message}`);
  const r = shop as Row;
  return {
    shop: {
      id: s(r.id), name: s(r.name), code: s(r.code), phone: s(r.phone), address: s(r.address), plan: "tuckshop",
      subscriptionStatus: s(r.subscription_status) as Shop["subscriptionStatus"], trialEndsAt: s(r.trial_ends_at), createdAt: s(r.created_at),
    },
    settings: r.settings as DB["settings"],
    expenseCategories: (r.expense_categories as string[]) ?? [],
    paymentMethods: methods
      .filter((m) => m.active)
      .map((m) => ({ id: s(m.id), name: s(m.name), kind: s(m.kind) as PaymentKind, currency: m.currency ? toCurrency(m.currency) : null, requiresReference: Boolean(m.requires_reference) })),
  };
}

async function loadStaff(sb: SupabaseClient): Promise<Pick<DB, "users">> {
  const rows = await all(sb, "memberships");
  return {
    users: rows.map((m): User => ({
      id: s(m.user_id), fullName: s(m.full_name), login: s(m.login), phone: m.phone ? s(m.phone) : null,
      role: s(m.role) as Role, status: s(m.status) as User["status"], lastLoginAt: m.last_login_at ? s(m.last_login_at) : null,
    })),
  };
}

async function loadProducts(sb: SupabaseClient): Promise<Pick<DB, "products" | "categories" | "expiring">> {
  const [rows, soon] = await Promise.all([all(sb, "products_v"), sb.rpc("expiring_soon", { p_days: 7 })]);
  const expiring = ((soon.data ?? []) as Row[]).map((r) => ({
    productId: s(r.product_id), name: s(r.name), expiryDate: s(r.expiry_date), qty: n(r.qty), daysLeft: n(r.days_left), grn: s(r.grn),
  }));
  const products = rows.map((p) => ({
    id: s(p.id), sku: s(p.sku), barcode: s(p.barcode), name: s(p.name), category: s(p.category), priceMinor: n(p.price_minor),
    avgCostMinor: n(p.avg_cost_minor), // null for cashiers → 0
    stock: n(p.stock), reorderAt: n(p.reorder_at), unit: s(p.unit), favourite: Boolean(p.favourite), active: Boolean(p.active),
    decimalQty: Boolean(p.decimal_qty), packSize: p.pack_size == null ? null : n(p.pack_size), bulkPriceMinor: p.bulk_price_minor == null ? null : n(p.bulk_price_minor),
  }));
  return { products, categories: [...new Set(products.map((p) => p.category))].sort(), expiring };
}

async function loadSales(sb: SupabaseClient): Promise<Pick<DB, "sales" | "returns">> {
  const [sales, items, pays, rets, retLines] = await Promise.all([
    all(sb, "sales", "at"), all(sb, "sale_items_v", "line"), all(sb, "sale_payments", "line"), all(sb, "sale_returns", "at", false), all(sb, "sale_return_lines"),
  ]);
  const retLinesBy = groupBy(retLines, (l) => s(l.return_id));
  const itemsBy = groupBy(items, (i) => s(i.sale_id));
  const paysBy = groupBy(pays, (p) => s(p.sale_id));
  return {
    sales: sales.map((r): Sale => ({
      id: s(r.id), number: s(r.number), at: s(r.at), cashierId: s(r.cashier_id), customerId: r.customer_id ? s(r.customer_id) : null,
      items: (itemsBy.get(s(r.id)) ?? []).map((i) => ({ id: s(i.id), line: n(i.line), productId: s(i.product_id), name: s(i.name), qty: n(i.qty), unitPriceMinor: n(i.unit_price_minor), unitCostMinor: n(i.unit_cost_minor) })),
      discountMinor: n(r.discount_minor), totalMinor: n(r.total_minor),
      payments: (paysBy.get(s(r.id)) ?? []).map((p) => ({
        methodId: s(p.method_id), methodName: s(p.method_name), kind: s(p.kind) as PaymentKind, currency: toCurrency(p.currency), amountMinor: n(p.amount_minor),
        ...(p.reference ? { reference: s(p.reference) } : {}),
      })),
      changeMinor: n(r.change_minor), changeCurrency: toCurrency(r.change_currency), creditMinor: n(r.credit_minor), rate: n(r.rate),
      status: s(r.status) as Sale["status"], ...(r.void_reason ? { voidReason: s(r.void_reason) } : {}),
      ...(r.voided_by ? { voidedBy: s(r.voided_by) } : {}), ...(r.voided_at ? { voidedAt: s(r.voided_at) } : {}),
    })),
    returns: rets.map((r) => ({
      id: s(r.id), number: s(r.number), saleId: s(r.sale_id), at: s(r.at), reason: s(r.reason), refundMethod: s(r.refund_method),
      refundCurrency: toCurrency(r.refund_currency), refundMinor: n(r.refund_minor), refundUsdMinor: n(r.refund_usd_minor), costMinor: n(r.cost_minor), userId: s(r.created_by),
      lines: (retLinesBy.get(s(r.id)) ?? []).map((l) => ({ saleItemId: s(l.sale_item_id), productId: s(l.product_id), qty: n(l.qty), valueMinor: n(l.value_minor) })),
    })),
  };
}

/** Payment fields of a ledger row, when it is a payment. */
function paymentDetails(l: Row) {
  return l.amount_original_minor !== null && l.amount_original_minor !== undefined
    ? { currency: toCurrency(l.currency), amountOriginalMinor: n(l.amount_original_minor), rate: n(l.rate), method: s(l.method), ...(l.reference ? { reference: s(l.reference) } : {}) }
    : {};
}

async function loadCustomers(sb: SupabaseClient): Promise<Pick<DB, "customers" | "customerLedger">> {
  const [cs, ledger] = await Promise.all([all(sb, "customers"), all(sb, "customer_ledger", "at")]);
  return {
    customers: cs.map((c) => ({ id: s(c.id), name: s(c.name), phone: s(c.phone), creditLimitMinor: n(c.credit_limit_minor), balanceMinor: n(c.balance_minor), lastPaymentAt: c.last_payment_at ? s(c.last_payment_at) : null })),
    customerLedger: ledger.map((l) => ({
      id: s(l.id), customerId: s(l.customer_id), at: s(l.at), kind: s(l.kind) as DB["customerLedger"][number]["kind"], ref: s(l.ref), amountMinor: n(l.amount_minor),
      ...paymentDetails(l),
    })),
  };
}

async function loadNotifications(sb: SupabaseClient): Promise<Pick<DB, "notifications">> {
  const rows = await all(sb, "notifications", "at", false);
  return { notifications: rows.map((r) => ({ id: s(r.id), at: s(r.at), kind: s(r.kind) as DB["notifications"][number]["kind"], title: s(r.title), body: s(r.body), read: Boolean(r.read), ...(r.href ? { href: s(r.href) } : {}), ...(r.product_id ? { productId: s(r.product_id) } : {}), resolvedAt: r.resolved_at ? s(r.resolved_at) : null })) };
}

async function loadStock(sb: SupabaseClient): Promise<Pick<DB, "movements" | "adjustments" | "stockTakes" | "costCorrections" | "priceHistory">> {
  const [mv, adj, takes, lines, cc, history] = await Promise.all([
    all(sb, "stock_movements", "at"), all(sb, "adjustments", "at", false), all(sb, "stock_takes", "at", false), all(sb, "stock_take_lines"),
    all(sb, "cost_corrections", "at", false), all(sb, "product_price_history", "at"),
  ]);
  const linesBy = groupBy(lines, (l) => s(l.stock_take_id));
  return {
    movements: mv.map((m) => ({
      id: s(m.id), productId: s(m.product_id), at: s(m.at), type: s(m.type) as DB["movements"][number]["type"], qty: n(m.qty),
      unitCostMinor: m.unit_cost_minor === null || m.unit_cost_minor === undefined ? null : n(m.unit_cost_minor), ref: s(m.ref), userId: s(m.created_by),
    })),
    costCorrections: cc.map((c) => ({
      id: s(c.id), number: s(c.number), at: s(c.at), productId: s(c.product_id), qty: n(c.qty), oldCostMinor: n(c.old_cost_minor),
      newCostMinor: n(c.new_cost_minor), valueMinor: n(c.value_minor), note: s(c.note), userId: s(c.created_by),
    })),
    priceHistory: history.map((h) => ({ id: s(h.id), productId: s(h.product_id), at: s(h.at), priceMinor: n(h.price_minor), avgCostMinor: n(h.avg_cost_minor), userId: s(h.created_by) })),
    adjustments: adj.map((a) => ({ id: s(a.id), number: s(a.number), at: s(a.at), productId: s(a.product_id), qty: n(a.qty), reason: s(a.reason) as DB["adjustments"][number]["reason"], note: s(a.note), userId: s(a.created_by) })),
    stockTakes: takes.map((t) => ({
      id: s(t.id), number: s(t.number), at: s(t.at), userId: s(t.created_by), status: s(t.status) as DB["stockTakes"][number]["status"],
      decidedBy: t.decided_by ? s(t.decided_by) : null, decidedAt: t.decided_at ? s(t.decided_at) : null, decisionNote: t.decision_note ? s(t.decision_note) : null,
      lines: (linesBy.get(s(t.id)) ?? []).map((l) => ({ productId: s(l.product_id), expected: n(l.expected), counted: n(l.counted) })),
    })),
  };
}

async function loadBuying(sb: SupabaseClient): Promise<Pick<DB, "suppliers" | "supplierLedger" | "receipts">> {
  const [sup, ledger, grn, lines] = await Promise.all([all(sb, "suppliers"), all(sb, "supplier_ledger", "at"), all(sb, "goods_received", "at", false), all(sb, "goods_received_lines")]);
  const linesBy = groupBy(lines, (l) => s(l.goods_received_id));
  return {
    suppliers: sup.map((x) => ({ id: s(x.id), name: s(x.name), phone: s(x.phone), balanceMinor: n(x.balance_minor) })),
    supplierLedger: ledger.map((l) => ({
      id: s(l.id), supplierId: s(l.supplier_id), at: s(l.at), kind: s(l.kind) as DB["supplierLedger"][number]["kind"], ref: s(l.ref), amountMinor: n(l.amount_minor),
      ...(l.goods_received_id ? { goodsReceivedId: s(l.goods_received_id) } : {}),
      ...paymentDetails(l),
    })),
    receipts: grn.map((g) => ({
      id: s(g.id), number: s(g.number), at: s(g.at), supplierId: s(g.supplier_id), invoiceRef: s(g.invoice_ref), totalMinor: n(g.total_minor), paid: Boolean(g.paid),
      items: (linesBy.get(s(g.id)) ?? []).map((l) => ({ productId: s(l.product_id), qty: n(l.qty), unitCostMinor: n(l.unit_cost_minor), expiryDate: l.expiry_date ? s(l.expiry_date) : null })),
    })),
  };
}

async function loadExpenses(sb: SupabaseClient): Promise<Pick<DB, "expenses">> {
  const rows = await all(sb, "expenses", "date", false);
  return {
    expenses: rows.map((e) => ({
      id: s(e.id), number: s(e.number), date: s(e.date), category: s(e.category), description: s(e.description), currency: toCurrency(e.currency),
      amountMinor: n(e.amount_minor), rate: n(e.rate), amountUsdMinor: n(e.amount_usd_minor), method: s(e.method), reference: e.reference ? s(e.reference) : null, status: s(e.status) as "recorded" | "voided",
      attachmentPath: e.attachment_path ? s(e.attachment_path) : null,
      ...(e.void_reason ? { voidReason: s(e.void_reason) } : {}),
    })),
  };
}

async function loadShifts(sb: SupabaseClient): Promise<Pick<DB, "shifts">> {
  const rows = await all(sb, "shifts", "opened_at", false);
  const pair = (u: unknown, z: unknown) => (u === null || u === undefined ? null : { USD: n(u), ZWG: n(z) });
  return {
    shifts: rows.map((r) => ({
      id: s(r.id), number: s(r.number), cashierId: s(r.cashier_id), openedAt: s(r.opened_at), closedAt: r.closed_at ? s(r.closed_at) : null,
      float: { USD: n(r.float_usd_minor), ZWG: n(r.float_zwg_minor) }, counted: pair(r.counted_usd_minor, r.counted_zwg_minor),
      expected: pair(r.expected_usd_minor, r.expected_zwg_minor), status: s(r.status) as DB["shifts"][number]["status"],
      countedAt: r.counted_at ? s(r.counted_at) : null, differenceReason: r.difference_reason ? s(r.difference_reason) : null,
      approvedBy: r.approved_by ? s(r.approved_by) : null, approvedAt: r.approved_at ? s(r.approved_at) : null,
      approvalNote: r.approval_note ? s(r.approval_note) : null, overShortUsdMinor: n(r.over_short_usd_minor),
    })),
  };
}

async function loadCash(sb: SupabaseClient): Promise<Pick<DB, "cashMovements" | "cashOnHand">> {
  // Managers get every movement; a cashier only those of their own shifts (RLS).
  const [rows, onHand] = await Promise.all([all(sb, "cash_movements", "at"), sb.rpc("cash_on_hand")]);
  if (onHand.error) throw new Error(`cash_on_hand: ${onHand.error.message}`);
  const h = onHand.data as { USD: number; ZWG: number } | null;
  return {
    cashOnHand: h ? { USD: Number(h.USD), ZWG: Number(h.ZWG) } : null,
    cashMovements: rows.map((r) => ({
      id: s(r.id), at: s(r.at), shiftId: r.shift_id ? s(r.shift_id) : null, currency: toCurrency(r.currency), amountMinor: n(r.amount_minor),
      kind: s(r.kind) as DB["cashMovements"][number]["kind"], ref: s(r.ref), note: s(r.note),
    })),
  };
}

async function loadRates(sb: SupabaseClient): Promise<Pick<DB, "rates">> {
  const rows = await all(sb, "rates", "at", false);
  return { rates: rows.map((r) => ({ id: s(r.id), at: s(r.at), rate: n(r.rate), setBy: s(r.set_by_name) })) };
}

async function loadHeld(sb: SupabaseClient): Promise<Pick<DB, "held">> {
  const rows = await all(sb, "held_carts", "at");
  return { held: rows.map((h) => ({ id: s(h.id), at: s(h.at), label: s(h.label), lines: h.lines as DB["held"][number]["lines"] })) };
}

/** A subscription_payments row as the app's SubscriptionPayment (also used by the console). */
export function subscriptionPaymentFromRow(p: Row): DB["subscriptionPayments"][number] {
  const opt = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return {
    id: s(p.id), shopId: s(p.shop_id), at: s(p.at), method: s(p.method), reference: s(p.reference), months: n(p.months),
    currency: toCurrency(p.currency), amountMinor: n(p.amount_minor), status: s(p.status) as DB["subscriptionPayments"][number]["status"],
    decidedAt: opt(p.decided_at), decidedByName: opt(p.decided_by_name), decisionReason: opt(p.decision_reason) as DB["subscriptionPayments"][number]["decisionReason"],
    decisionNote: opt(p.decision_note), paidUntil: opt(p.paid_until), reversedAt: opt(p.reversed_at), reversedByName: opt(p.reversed_by_name), reverseReason: opt(p.reverse_reason),
  };
}

async function loadSubscription(sb: SupabaseClient): Promise<Pick<DB, "subscriptionPayments">> {
  const rows = await all(sb, "subscription_payments", "at", false);
  return { subscriptionPayments: rows.map(subscriptionPaymentFromRow) };
}

/** The latest 500 audit entries (RLS: managers and owners of the shop). */
async function loadAudit(sb: SupabaseClient, shopId: string): Promise<Pick<DB, "audit">> {
  const { data, error } = await sb.from("audit_log").select("*").eq("shop_id", shopId).order("at", { ascending: false }).limit(500);
  if (error) throw new Error(`audit_log: ${error.message}`);
  return {
    audit: (data as Row[]).map((r) => ({
      id: s(r.id), at: s(r.at), userId: r.user_id ? s(r.user_id) : null, action: s(r.action), entity: s(r.entity), entityId: r.entity_id ? s(r.entity_id) : null,
      before: (r.before as Record<string, unknown>) ?? null, after: (r.after as Record<string, unknown>) ?? null,
    })),
  };
}

const LOADERS: Record<Topic, (sb: SupabaseClient, shopId: string) => Promise<Partial<DB>>> = {
  cash: loadCash,
  shop: loadShop,
  staff: loadStaff,
  products: loadProducts,
  sales: loadSales,
  customers: loadCustomers,
  notifications: loadNotifications,
  stock: loadStock,
  buying: loadBuying,
  expenses: loadExpenses,
  shifts: loadShifts,
  rates: loadRates,
  held: loadHeld,
  subscription: loadSubscription,
  audit: loadAudit,
};

export const EMPTY_DB: Omit<DB, "shop" | "settings"> = {
  version: 0, users: [], products: [], categories: [], customers: [], customerLedger: [], suppliers: [], supplierLedger: [], receipts: [],
  paymentMethods: [], sales: [], returns: [], expenses: [], expenseCategories: [], shifts: [], movements: [], cashMovements: [], adjustments: [], costCorrections: [], priceHistory: [],
  stockTakes: [], rates: [], notifications: [], subscriptionPayments: [], held: [], platformShops: [], audit: [], counters: {},
};

/** Load the given topics (all of them by default). Returns only the parts that were loaded. */
export async function loadTopics(sb: SupabaseClient, shopId: string, topics: Topic[] = ALL_TOPICS): Promise<Partial<DB>> {
  // Cash on hand depends on the shifts too (floats and counts), so it is reloaded with them.
  const wanted = [...new Set(topics.includes("shifts") ? [...topics, "cash" as Topic] : topics)];
  const parts = await Promise.all(wanted.map((t) => LOADERS[t](sb, shopId)));
  return Object.assign({}, ...parts);
}
