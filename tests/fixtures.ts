// Small, fully controlled databases for the domain tests. Nothing here depends on today's date.

import type { DB, PaymentMethod, Product, SalePayment, User } from "@/lib/types";
import type { Ctx } from "@/lib/domain/actions";

export const DAY = "2026-12-10";
/** 10:00 in Harare (UTC+2), so the Harare date is DAY. */
export const AT = `${DAY}T08:00:00.000Z`;
export const RANGE = { from: DAY, to: DAY };

export const OWNER: User = { id: "u-owner", fullName: "Chipo Moyo", login: "chipo", phone: null, role: "owner", status: "active", lastLoginAt: null };
export const CASHIER: User = { id: "u-cashier", fullName: "Tatenda Chikwanha", login: "tatenda", phone: null, role: "cashier", status: "active", lastLoginAt: null };

export const METHODS: Record<string, PaymentMethod> = {
  cashUsd: { id: "pm-cash-usd", name: "Cash (USD)", kind: "cash", currency: "USD", requiresReference: false },
  cashZwg: { id: "pm-cash-zwg", name: "Cash (ZiG)", kind: "cash", currency: "ZWG", requiresReference: false },
  ecoUsd: { id: "pm-eco-usd", name: "EcoCash (USD)", kind: "mobile_money", currency: "USD", requiresReference: true },
  ecoZwg: { id: "pm-eco-zwg", name: "EcoCash (ZiG)", kind: "mobile_money", currency: "ZWG", requiresReference: true },
};

export function pay(method: keyof typeof METHODS, amountMinor: number, reference?: string): SalePayment & { requiresRef?: boolean } {
  const m = METHODS[method]!;
  return { methodId: m.id, methodName: m.name, kind: m.kind, currency: m.currency!, amountMinor, requiresRef: m.requiresReference, ...(reference ? { reference } : {}) };
}

export function product(id: string, priceMinor: number, avgCostMinor: number, stock: number, extra: Partial<Product> = {}): Product {
  return { id, sku: id, barcode: "", name: id, category: "Groceries", priceMinor, avgCostMinor, stock, reorderAt: 0, unit: "pcs", favourite: false, active: true, ...extra };
}

export function makeDb(over: Partial<DB> = {}): DB {
  return {
    version: 0,
    shop: { id: "shop-1", name: "Test shop", code: "test", phone: "", address: "", plan: "tuckshop", subscriptionStatus: "active", trialEndsAt: "2027-01-01", createdAt: AT },
    users: [OWNER, CASHIER],
    products: [],
    categories: ["Groceries"],
    customers: [],
    customerLedger: [],
    suppliers: [{ id: "sup-1", name: "Gift's Wholesale", phone: "", balanceMinor: 0 }],
    supplierLedger: [],
    receipts: [],
    paymentMethods: Object.values(METHODS),
    sales: [],
    returns: [],
    expenses: [],
    expenseCategories: ["Rent", "Transport", "Electricity"],
    shifts: [],
    movements: [],
    cashMovements: [],
    adjustments: [],
    costCorrections: [],
    priceHistory: [],
    stockTakes: [],
    rates: [{ id: "r-1", at: AT, rate: 26.75, setBy: OWNER.fullName }],
    notifications: [],
    subscriptionPayments: [],
    settings: { receiptWidth: "58", maxDiscountPct: 0, requireShift: false, receiptFooter: "", vatRegistered: false, tin: "" },
    held: [],
    platformShops: [],
    audit: [],
    counters: {},
    ...over,
  };
}

export function makeCtx(me: User | null = OWNER, at: string = AT): Ctx {
  let n = 0;
  return { me, now: () => at, uid: () => `id-${++n}` };
}
