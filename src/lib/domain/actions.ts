// The till's sale as a plain function over a copy of the shop's data. The database function
// complete_sale is what records a sale; this copy only runs when the till is offline, to show the
// provisional sale and receipt until the outbox uploads it. Every other write is a database
// function (supabase/migrations), tested in tests/db.

import type { Currency, DB, Product, Sale, SalePayment, User } from "../types";
import { convert } from "../format";

export class UserError extends Error {}

export interface Ctx {
  me: User | null;
  now: () => string;
  uid: () => string;
}

export interface CartLine {
  productId: string;
  qty: number;
}

export interface CompleteSaleInput {
  lines: CartLine[];
  customerId: string | null;
  discountMinor: number;
  payments: (SalePayment & { requiresRef?: boolean })[];
  changeCurrency: Currency;
  allowCredit: boolean;
}

export const pad = (n: number) => n.toString().padStart(6, "0");

// ---------- Till ----------

/** A payment reference as the database keeps it: no spaces, upper case (BUG-14). "" when there is none. */
export function normaliseRef(ref: string | null | undefined): string {
  return (ref ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

export function completeSale(d: DB, ctx: Ctx, input: CompleteSaleInput): Sale {
  const { me } = ctx;
  if (!me) throw new UserError("Sign in first");
  if (!input.lines.length) throw new UserError("The sale is empty");
  const shift = d.shifts.find((s) => s.status === "open" && s.cashierId === me.id);
  if (d.settings.requireShift && !shift) throw new UserError("Open a shift before taking cash.");
  const rate = d.rates[0]?.rate ?? 1;
  const items = input.lines.map((l) => {
    const p = d.products.find((x) => x.id === l.productId);
    if (!p) throw new UserError("A product in the cart no longer exists");
    return { productId: p.id, name: p.name, qty: l.qty, unitPriceMinor: p.priceMinor, unitCostMinor: p.avgCostMinor };
  });
  const subtotal = items.reduce((s, i) => s + i.qty * i.unitPriceMinor, 0);
  const total = subtotal - input.discountMinor;
  if (total < 0) throw new UserError("Discount is larger than the sale");

  // Value of each payment in USD. Electronic payments may not exceed the balance (no change from EcoCash).
  let remaining = total;
  let cashValue = 0;
  const electronic = input.payments.filter((p) => p.kind !== "cash");
  const cash = input.payments.filter((p) => p.kind === "cash");
  const seen = new Set<string>();
  for (const p of electronic) {
    if (p.requiresRef && !p.reference?.trim()) throw new UserError(`Enter the ${p.methodName} reference`);
    const v = p.currency === "USD" ? p.amountMinor : Math.round(p.amountMinor / rate);
    if (v > remaining + 1) throw new UserError(`${p.methodName} is more than the amount still due. Change can only come from cash.`);
    remaining -= Math.min(v, remaining);
    // BUG-14: the same check complete_sale makes, so an offline sale isn't refused later on sync.
    const ref = normaliseRef(p.reference);
    if (!ref) continue;
    const used = d.sales.some((s) => s.status !== "voided" && s.payments.some((x) => x.methodId === p.methodId && normaliseRef(x.reference) === ref));
    if (used) throw new UserError(`${p.methodName} reference ${ref} has already been used for another sale`);
    if (seen.has(`${p.methodId}|${ref}`)) throw new UserError(`${p.methodName} reference ${ref} is entered twice`);
    seen.add(`${p.methodId}|${ref}`);
  }
  for (const p of cash) {
    const v = p.currency === "USD" ? p.amountMinor : Math.round(p.amountMinor / rate);
    cashValue += v;
    remaining -= v;
  }
  let creditMinor = 0;
  if (remaining > 1) {
    if (!input.allowCredit || !input.customerId) throw new UserError("Payment is short. Add a payment or choose a customer to put the balance on credit.");
    const c = d.customers.find((x) => x.id === input.customerId)!;
    if (c.balanceMinor + remaining > c.creditLimitMinor) throw new UserError(`${c.name}'s credit limit would be exceeded`);
    creditMinor = remaining;
  }
  const changeUsd = Math.max(0, -remaining);
  if (changeUsd > cashValue) throw new UserError("Change exceeds the cash received");
  // Work change out in the change currency itself, so a ZiG note paying a USD price gives exact ZiG change.
  const changeMinor =
    changeUsd > 0
      ? Math.max(0, input.payments.reduce((t, p) => t + convert(p.amountMinor, p.currency, input.changeCurrency, rate), 0) - convert(total, "USD", input.changeCurrency, rate))
      : 0;

  d.counters.sale = (d.counters.sale ?? 0) + 1;
  const sale: Sale = {
    id: ctx.uid(),
    number: `MAIN-S-${pad(d.counters.sale)}`,
    at: ctx.now(),
    cashierId: me.id,
    customerId: input.customerId,
    items,
    discountMinor: input.discountMinor,
    totalMinor: total,
    payments: input.payments.map((p) => ({ methodId: p.methodId, methodName: p.methodName, kind: p.kind, currency: p.currency, amountMinor: p.amountMinor, ...(normaliseRef(p.reference) ? { reference: normaliseRef(p.reference) } : {}) })),
    changeMinor,
    changeCurrency: input.changeCurrency,
    creditMinor,
    rate,
    status: "completed",
  };
  d.sales.push(sale);
  for (const it of items) {
    const p = d.products.find((x) => x.id === it.productId)!;
    p.stock -= it.qty;
    d.movements.push({ id: ctx.uid(), productId: p.id, at: sale.at, type: "sale", qty: -it.qty, unitCostMinor: it.unitCostMinor, ref: sale.number, userId: me.id });
    if (p.stock <= p.reorderAt)
      d.notifications.unshift({ id: ctx.uid(), at: sale.at, kind: p.stock <= 0 ? "out_of_stock" : "low_stock", title: p.stock <= 0 ? `${p.name} is out of stock` : `${p.name} is running low`, body: `${Math.max(0, p.stock)} left (reorder at ${p.reorderAt}).`, read: false, href: "/stock" });
  }
  if (creditMinor && input.customerId) {
    d.customers.find((c) => c.id === input.customerId)!.balanceMinor += creditMinor;
    d.customerLedger.push({ id: ctx.uid(), customerId: input.customerId, at: sale.at, kind: "sale", ref: sale.number, amountMinor: creditMinor });
  }
  return sale;
}

export interface ReceiveStockInput {
  supplierId: string;
  invoiceRef: string;
  items: { productId: string; qty: number; unitCostMinor: number }[];
  paid: boolean;
  /** How it was paid, when `paid` (paid on delivery). */
  payment?: { methodId: string; reference: string | null };
}

/** Cashiers may void their own sale for this long after making it (BUG-26). Managers any time. */
export const CASHIER_VOID_MINUTES = 5;

export function canVoid(sale: Sale, me: User | null, now: number = Date.now()): boolean {
  if (!me || sale.status !== "completed") return false;
  if (me.role === "owner" || me.role === "manager") return true;
  return sale.cashierId === me.id && now - Date.parse(sale.at) <= CASHIER_VOID_MINUTES * 60_000;
}

/**
 * What Enter in the till's scan box means (BUG-17). Digits are a barcode (or SKU): it is found or it
 * isn't. Words are a name search: Enter adds the product only when exactly one matches.
 */
export type ScanResult =
  | { kind: "add"; product: Product }
  | { kind: "out"; product: Product }
  | { kind: "not_found"; message: string }
  | { kind: "many"; message: string };

export function scanLookup(products: Product[], typed: string): ScanResult {
  const q = typed.trim();
  const active = products.filter((p) => p.active);
  const exact = active.find((p) => (p.barcode && p.barcode === q) || p.sku.toLowerCase() === q.toLowerCase());
  const isCode = /^\d+$/.test(q);
  const matches = exact ? [exact] : isCode ? [] : active.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  if (matches.length === 1) return matches[0]!.stock > 0 ? { kind: "add", product: matches[0]! } : { kind: "out", product: matches[0]! };
  if (!matches.length) return { kind: "not_found", message: isCode ? `Barcode ${q} not found` : `No product matches “${q}”` };
  return { kind: "many", message: `${matches.length} products match “${q}”. Tap one.` };
}
