// Read-only calculations shared by the dashboard, reports and cash pages.
// When Supabase is connected these become SQL views or RPCs; the shapes stay the same.

import type { Currency, DB, PaymentDetails, Product, Sale, Shift } from "../types";
import { addDays, harareDate, inRange, money } from "../format";
import { lineTotal } from "@/lib/domain/units";

const CURRENCIES: Currency[] = ["USD", "ZWG"];

export type Range = { from: string; to: string };

export function completedSales(db: DB, range: Range, cashierId?: string): Sale[] {
  return db.sales.filter((s) => s.status === "completed" && inRange(s.at, range) && (!cashierId || s.cashierId === cashierId));
}

export function saleCost(s: Sale): number {
  return s.items.reduce((sum, i) => sum + i.qty * i.unitCostMinor, 0);
}

export function summary(db: DB, range: Range, cashierId?: string) {
  const sales = completedSales(db, range, cashierId);
  const revenue = sales.reduce((s, x) => s + x.totalMinor, 0);
  const cost = Math.round(sales.reduce((s, x) => s + saleCost(x), 0));
  const expenses = db.expenses
    .filter((e) => e.status === "recorded" && e.date >= range.from && e.date <= range.to)
    .reduce((s, e) => s + e.amountUsdMinor, 0);
  const gross = revenue - cost;
  return {
    sales,
    count: sales.length,
    revenue,
    cost,
    gross,
    margin: revenue ? (gross / revenue) * 100 : 0,
    expenses,
    avg: sales.length ? Math.round(revenue / sales.length) : 0,
    credit: sales.reduce((s, x) => s + x.creditMinor, 0),
  };
}

/** Today's rate, ZiG per 1 USD (rates are loaded newest first). */
export function currentRate(db: DB): number {
  return db.rates[0]?.rate ?? 1;
}

/** Methods a debt or supplier payment can be made with (not "on credit"). */
export function settlementMethods(db: DB) {
  return db.paymentMethods.filter((m) => m.kind !== "credit");
}

/** Methods a supplier can be paid with. */
export function supplierMethods(db: DB) {
  return db.paymentMethods.filter((m) => m.kind === "cash" || m.kind === "mobile_money" || m.kind === "bank");
}

/** "Payment · EcoCash (ZiG) ZiG15.00 at 30 · MP261218.1000.A1" for a ledger payment. */
export function paymentLabel(e: PaymentDetails & { ref: string }): string {
  if (e.amountOriginalMinor === undefined) return `Payment · ${e.ref}`;
  const asPaid = e.currency === "ZWG" ? ` ${money(e.amountOriginalMinor, "ZWG")} at ${e.rate}` : "";
  return ["Payment", `${e.method ?? ""}${asPaid}`, e.reference].filter(Boolean).join(" · ");
}

export function stockValue(db: DB): number {
  return Math.round(db.products.reduce((s, p) => s + Math.max(0, p.stock) * p.avgCostMinor, 0));
}

export function stockStatus(p: Product): "out" | "low" | "ok" {
  if (p.stock <= 0) return "out";
  if (p.stock <= p.reorderAt) return "low";
  return "ok";
}

export function owedByCustomers(db: DB): number {
  return db.customers.reduce((s, c) => s + c.balanceMinor, 0);
}
export function owedToSuppliers(db: DB): number {
  return db.suppliers.reduce((s, c) => s + c.balanceMinor, 0);
}

/** Money in per payment method, with change handed back shown as its own negative line per currency. */
export function byMethod(sales: Sale[]) {
  const rows = new Map<string, { label: string; currency: Currency; count: number; amount: number }>();
  const add = (key: string, label: string, currency: Currency, amount: number) => {
    const r = rows.get(key) ?? { label, currency, count: 0, amount: 0 };
    r.count += 1;
    r.amount += amount;
    rows.set(key, r);
  };
  for (const s of sales) {
    for (const p of s.payments) add(p.methodId, p.methodName, p.currency, p.amountMinor);
    if (s.changeMinor > 0) add(`change-${s.changeCurrency}`, `Change given back (${s.changeCurrency === "USD" ? "USD" : "ZiG"} cash)`, s.changeCurrency, -s.changeMinor);
    if (s.creditMinor > 0) add("credit", "On credit (customer account)", "USD", s.creditMinor);
  }
  return [...rows.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Cash on hand per currency (RT-01), the same formula as the database's cash_on_hand():
 * for each till (a cashier's drawer) the last counted amount, or the first shift's float when it
 * has never been counted, plus the cash movements of its shifts since; plus the cash movements
 * outside any shift. A later shift's float is counted cash carried over, so it isn't added again.
 * Signed-in shops use the server's figure (db.cashOnHand); this is for demo mode and tests.
 */
export function cashOnHand(db: DB): Record<Currency, number> {
  if (db.cashOnHand) return { ...db.cashOnHand };
  const out: Record<Currency, number> = { USD: 0, ZWG: 0 };
  const lastCount = new Map<string, Shift>();
  for (const s of db.shifts)
    if (s.countedAt && s.counted && (!lastCount.get(s.cashierId) || Date.parse(s.countedAt) > Date.parse(lastCount.get(s.cashierId)!.countedAt!))) lastCount.set(s.cashierId, s);
  for (const s of lastCount.values()) for (const c of CURRENCIES) out[c] += s.counted![c];
  const live = new Set<string>();
  for (const s of db.shifts) {
    if (s.countedAt) continue;
    const lc = lastCount.get(s.cashierId);
    if (lc && Date.parse(s.openedAt) <= Date.parse(lc.countedAt!)) continue;
    live.add(s.id);
    if (!lc) for (const c of CURRENCIES) out[c] += s.float[c];
  }
  for (const m of db.cashMovements) if (m.shiftId === null || live.has(m.shiftId)) out[m.currency] += m.amountMinor;
  return out;
}

export function productStats(sales: Sale[]) {
  const map = new Map<string, { productId: string; name: string; qty: number; revenue: number; cost: number }>();
  for (const s of sales)
    for (const i of s.items) {
      const r = map.get(i.productId) ?? { productId: i.productId, name: i.name, qty: 0, revenue: 0, cost: 0 };
      r.qty += i.qty;
      r.revenue += lineTotal(i.qty, i.unitPriceMinor);
      r.cost += i.qty * i.unitCostMinor;
      map.set(i.productId, r);
    }
  return [...map.values()].map((r) => ({ ...r, profit: Math.round(r.revenue - r.cost), margin: r.revenue ? ((r.revenue - r.cost) / r.revenue) * 100 : 0 }));
}

export function dailySeries(sales: Sale[], range: Range) {
  const days: { day: string; total: number }[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.push({ day: d, total: 0 });
  const idx = new Map(days.map((d, i) => [d.day, i]));
  for (const s of sales) {
    const i = idx.get(harareDate(s.at));
    if (i !== undefined) days[i]!.total += s.totalMinor;
  }
  return days;
}

/** Slow movers: in stock, sold least over the last 30 days, ranked by money tied up. */
export function slowMovers(db: DB) {
  const range = { from: addDays(harareDate(), -29), to: harareDate() };
  const sold = new Map(productStats(completedSales(db, range)).map((r) => [r.productId, r.qty]));
  return db.products
    .filter((p) => p.stock > 0)
    .map((p) => ({ product: p, sold: sold.get(p.id) ?? 0, tiedUp: Math.round(p.stock * p.avgCostMinor) }))
    .sort((a, b) => a.sold / Math.max(1, a.product.stock) - b.sold / Math.max(1, b.product.stock) || b.tiedUp - a.tiedUp);
}

/** Cash the drawer should hold for a shift, per currency: the float plus the shift's cash movements. */
export function expectedDrawer(db: DB, shift: Shift): Record<Currency, number> {
  const out: Record<Currency, number> = { ...shift.float };
  for (const m of db.cashMovements) if (m.shiftId === shift.id) out[m.currency] += m.amountMinor;
  return out;
}

export function userName(db: DB, id: string): string {
  return db.users.find((u) => u.id === id)?.fullName ?? "—";
}

export function daysLeft(ymd: string): number {
  const ms = new Date(`${ymd}T12:00:00Z`).getTime() - new Date(`${harareDate()}T12:00:00Z`).getTime();
  return Math.max(0, Math.round(ms / 86_400_000));
}
