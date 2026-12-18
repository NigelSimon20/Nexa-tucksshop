// Money-moving actions as plain functions over a draft copy of the database.
// No React and no storage, so they run under Vitest. The store calls them inside commit(), which
// keeps the draft only if the function does not throw.
//
// Phase 0 moved these out of store.tsx without changing what they compute. Their tests in
// tests/domain describe today's behaviour, including the bugs the QA audit found.

import type { Currency, DB, Expense, Sale, SalePayment, StockAdjustment, User } from "../types";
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
  for (const p of electronic) {
    if (p.requiresRef && !p.reference?.trim()) throw new UserError(`Enter the ${p.methodName} reference`);
    const v = p.currency === "USD" ? p.amountMinor : Math.round(p.amountMinor / rate);
    if (v > remaining + 1) throw new UserError(`${p.methodName} is more than the amount still due. Change can only come from cash.`);
    remaining -= Math.min(v, remaining);
    if (p.reference && d.sales.some((s) => s.payments.some((x) => x.reference === p.reference)))
      throw new UserError(`Reference ${p.reference} has already been used for another sale`);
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
    payments: input.payments.map((p) => ({ methodId: p.methodId, methodName: p.methodName, kind: p.kind, currency: p.currency, amountMinor: p.amountMinor, ...(p.reference ? { reference: p.reference } : {}) })),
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
    d.movements.push({ id: ctx.uid(), productId: p.id, at: sale.at, type: "sale", qty: -it.qty, ref: sale.number, userId: me.id });
    if (p.stock <= p.reorderAt)
      d.notifications.unshift({ id: ctx.uid(), at: sale.at, kind: p.stock <= 0 ? "out_of_stock" : "low_stock", title: p.stock <= 0 ? `${p.name} is out of stock` : `${p.name} is running low`, body: `${Math.max(0, p.stock)} left (reorder at ${p.reorderAt}).`, read: false, href: "/stock" });
  }
  if (creditMinor && input.customerId) {
    d.customers.find((c) => c.id === input.customerId)!.balanceMinor += creditMinor;
    d.customerLedger.push({ id: ctx.uid(), customerId: input.customerId, at: sale.at, kind: "sale", ref: sale.number, amountMinor: creditMinor });
  }
  return sale;
}

export function voidSale(d: DB, ctx: Ctx, id: string, reason: string): void {
  const s = d.sales.find((x) => x.id === id);
  if (!s || s.status === "voided") throw new UserError("Sale not found");
  s.status = "voided";
  s.voidReason = reason;
  for (const it of s.items) {
    const p = d.products.find((x) => x.id === it.productId);
    if (p) p.stock += it.qty;
    d.movements.push({ id: ctx.uid(), productId: it.productId, at: ctx.now(), type: "void", qty: it.qty, ref: s.number, userId: ctx.me?.id ?? "" });
  }
  if (s.creditMinor && s.customerId) {
    d.customers.find((c) => c.id === s.customerId)!.balanceMinor -= s.creditMinor;
    d.customerLedger.push({ id: ctx.uid(), customerId: s.customerId, at: ctx.now(), kind: "payment", ref: `Void ${s.number}`, amountMinor: -s.creditMinor });
  }
}

// ---------- Stock ----------

export function adjustStock(d: DB, ctx: Ctx, a: Omit<StockAdjustment, "id" | "number" | "at" | "userId">): void {
  const p = d.products.find((x) => x.id === a.productId);
  if (!p) throw new UserError("Choose a product");
  if (!a.qty) throw new UserError("Quantity cannot be zero");
  if (p.stock + a.qty < 0) throw new UserError(`Only ${p.stock} in stock`);
  d.counters.adjustment = (d.counters.adjustment ?? 0) + 1;
  const number = `MAIN-ADJ-${pad(d.counters.adjustment)}`;
  p.stock += a.qty;
  d.adjustments.unshift({ ...a, id: ctx.uid(), number, at: ctx.now(), userId: ctx.me?.id ?? "" });
  d.movements.push({ id: ctx.uid(), productId: p.id, at: ctx.now(), type: "adjustment", qty: a.qty, ref: number, userId: ctx.me?.id ?? "" });
}

export function recordStockTake(d: DB, ctx: Ctx, lines: { productId: string; counted: number }[]): void {
  d.counters.stockTake = (d.counters.stockTake ?? 0) + 1;
  const number = `MAIN-ST-${pad(d.counters.stockTake)}`;
  const at = ctx.now();
  const out = lines.map((l) => {
    const p = d.products.find((x) => x.id === l.productId)!;
    const expected = p.stock;
    if (l.counted !== expected) {
      d.movements.push({ id: ctx.uid(), productId: p.id, at, type: "count", qty: l.counted - expected, ref: number, userId: ctx.me?.id ?? "" });
      p.stock = l.counted;
    }
    return { productId: p.id, expected, counted: l.counted };
  });
  d.stockTakes.unshift({ id: ctx.uid(), number, at, userId: ctx.me?.id ?? "", lines: out });
}

// ---------- Buying ----------

export interface ReceiveStockInput {
  supplierId: string;
  invoiceRef: string;
  items: { productId: string; qty: number; unitCostMinor: number }[];
  paid: boolean;
}

export function receiveStock(d: DB, ctx: Ctx, input: ReceiveStockInput): void {
  if (!input.items.length) throw new UserError("Add at least one item");
  d.counters.grn = (d.counters.grn ?? 0) + 1;
  const number = `MAIN-GRN-${pad(d.counters.grn)}`;
  const at = ctx.now();
  const total = input.items.reduce((s, i) => s + Math.round(i.qty * i.unitCostMinor), 0);
  for (const it of input.items) {
    const p = d.products.find((x) => x.id === it.productId)!;
    // Weighted-average cost: (old qty × old cost + new qty × new cost) / total qty
    const oldQty = Math.max(0, p.stock);
    p.avgCostMinor = oldQty + it.qty > 0 ? (oldQty * p.avgCostMinor + it.qty * it.unitCostMinor) / (oldQty + it.qty) : it.unitCostMinor;
    p.avgCostMinor = Math.round(p.avgCostMinor * 100) / 100;
    p.stock += it.qty;
    d.movements.push({ id: ctx.uid(), productId: p.id, at, type: "receipt", qty: it.qty, ref: number, userId: ctx.me?.id ?? "" });
  }
  d.receipts.unshift({ id: ctx.uid(), number, at, supplierId: input.supplierId, invoiceRef: input.invoiceRef, items: input.items, totalMinor: total, paid: input.paid });
  if (!input.paid) d.suppliers.find((s) => s.id === input.supplierId)!.balanceMinor += total;
}

export function paySupplier(d: DB, id: string, amountMinor: number): void {
  const s = d.suppliers.find((x) => x.id === id)!;
  if (amountMinor <= 0 || amountMinor > s.balanceMinor) throw new UserError("Amount must be more than zero and not more than you owe");
  s.balanceMinor -= amountMinor;
  if (s.balanceMinor === 0) d.receipts.filter((r) => r.supplierId === id).forEach((r) => (r.paid = true));
}

// ---------- Customers ----------

export function receiveCustomerPayment(d: DB, ctx: Ctx, id: string, amountMinor: number, method: string): void {
  const c = d.customers.find((x) => x.id === id)!;
  if (amountMinor <= 0 || amountMinor > c.balanceMinor) throw new UserError("Amount must be more than zero and not more than they owe");
  c.balanceMinor -= amountMinor;
  c.lastPaymentAt = ctx.now();
  d.customerLedger.push({ id: ctx.uid(), customerId: id, at: c.lastPaymentAt, kind: "payment", ref: method, amountMinor: -amountMinor });
}

// ---------- Money ----------

export function recordExpense(d: DB, ctx: Ctx, e: Omit<Expense, "id" | "number" | "status">): void {
  if (e.amountMinor <= 0) throw new UserError("Amount must be more than zero");
  d.counters.expense = (d.counters.expense ?? 0) + 1;
  d.expenses.unshift({ ...e, id: ctx.uid(), number: `MAIN-EX-${pad(d.counters.expense)}`, status: "recorded" });
}

export function setRate(d: DB, ctx: Ctx, rate: number): void {
  if (!(rate > 0)) throw new UserError("Enter a rate above zero");
  d.rates.unshift({ id: ctx.uid(), at: ctx.now(), rate, setBy: ctx.me?.fullName ?? "" });
}
