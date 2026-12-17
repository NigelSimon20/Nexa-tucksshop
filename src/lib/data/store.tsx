"use client";

// The single data layer for the app. Today it keeps dummy data in the browser (localStorage).
// Every page reads and writes through useStore(), so connecting Supabase means replacing the
// bodies of the actions below with Supabase queries — the pages do not need to change.
// See README.md → "Connecting Supabase".

import { useSyncExternalStore, type ReactNode } from "react";
import type {
  Currency,
  Customer,
  DB,
  Expense,
  Product,
  Role,
  Sale,
  SalePayment,
  Settings,
  Shop,
  StockAdjustment,
  Supplier,
  User,
} from "../types";
import { createSeed, DB_VERSION, DEMO_PASSWORD } from "./seed";
import { convert, harareDate } from "../format";
import { isSupabaseConfigured } from "../supabase/client";

const DB_KEY = "nexa-demo-db";
const SESSION_KEY = "nexa-demo-session";

export type Session = { kind: "shop"; userId: string } | { kind: "platform"; name: string };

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

const pad = (n: number) => n.toString().padStart(6, "0");
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2));
const nowIso = () => new Date().toISOString();

export class UserError extends Error {}

// ---------- External store (browser only) ----------
// Kept outside React so every action reads the latest data synchronously, even several in one event.
type State = { db: DB | null; session: Session | null };
let state: State = { db: null, session: null };
let loaded = false;
const listeners = new Set<() => void>();
const SERVER_STATE: State = { db: null, session: null };

function loadOnce() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  let db: DB | null = null;
  let session: Session | null = null;
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DB;
      if (parsed.version === DB_VERSION) db = parsed;
    }
    const s = localStorage.getItem(SESSION_KEY);
    if (s) session = JSON.parse(s) as Session;
  } catch {
    /* fall through to a fresh seed */
  }
  state = { db: db ?? createSeed(), session };
}

function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  if (patch.db) localStorage.setItem(DB_KEY, JSON.stringify(patch.db));
  if ("session" in patch) {
    if (patch.session) localStorage.setItem(SESSION_KEY, JSON.stringify(patch.session));
    else localStorage.removeItem(SESSION_KEY);
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function getSnapshot() {
  loadOnce();
  return state;
}
const getServerSnapshot = () => SERVER_STATE;

/**
 * Apply a change to a copy of the database and keep it only if fn does not throw.
 * Throw UserError inside fn to reject the change with a message for the user.
 */
function commit<T>(fn: (draft: DB) => T): T {
  if (!state.db) throw new UserError("Still loading");
  const draft = structuredClone(state.db);
  const result = fn(draft);
  setState({ db: draft });
  return result;
}
const mutate = commit;
const setDb = (db: DB) => setState({ db });
const saveSession = (session: Session | null) => setState({ session });

function useStoreValue() {
  const { db, session } = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const me: User | null = db && session?.kind === "shop" ? db.users.find((u) => u.id === session.userId) ?? null : null;

  const actions = {
    // ---------- Auth ----------
    signIn(login: string, password: string): Session {
      if (!db) throw new UserError("Still loading");
      const l = login.trim().toLowerCase();
      if (password !== DEMO_PASSWORD) throw new UserError(`Wrong sign-in name or password. Demo password is "${DEMO_PASSWORD}".`);
      if (l === "admin" || l === "rudo") {
        const s: Session = { kind: "platform", name: "Rudo Admin" };
        saveSession(s);
        return s;
      }
      const u = db.users.find((x) => x.login === l || x.phone?.replace(/\s/g, "") === l.replace(/\s/g, ""));
      if (!u) throw new UserError("Wrong sign-in name or password.");
      if (u.status !== "active") throw new UserError("This account has been disabled by the shop owner.");
      commit((d) => {
        d.users.find((x) => x.id === u.id)!.lastLoginAt = nowIso();
      });
      const s: Session = { kind: "shop", userId: u.id };
      saveSession(s);
      return s;
    },
    signOut() {
      saveSession(null);
    },
    signUp(input: { shopName: string; ownerName: string; phone: string; login: string }) {
      const fresh = createSeed();
      fresh.shop = { ...fresh.shop, name: input.shopName, phone: input.phone, code: input.shopName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24) + "-demo", address: "" };
      fresh.users = [{ id: "u-owner", fullName: input.ownerName, login: input.login.toLowerCase(), phone: input.phone, role: "owner", status: "active", lastLoginAt: nowIso() }];
      fresh.sales = [];
      fresh.movements = [];
      fresh.customerLedger = [];
      fresh.customers = fresh.customers.map((c) => ({ ...c, balanceMinor: 0 }));
      fresh.receipts = [];
      fresh.suppliers = fresh.suppliers.map((s) => ({ ...s, balanceMinor: 0 }));
      fresh.expenses = [];
      fresh.shifts = [];
      fresh.subscriptionPayments = fresh.subscriptionPayments.filter((p) => p.shopId !== "shop-1");
      fresh.counters = { sale: 0, grn: 0, expense: 0, shift: 0, adjustment: 0, stockTake: 0 };
      setDb(fresh);
      saveSession({ kind: "shop", userId: "u-owner" });
    },
    resetDemo() {
      setDb(createSeed());
    },

    // ---------- Till ----------
    completeSale(input: CompleteSaleInput): Sale {
      return commit((d) => {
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
          if (c.balanceMinor + remaining > c.creditLimitMinor)
            throw new UserError(`${c.name}'s credit limit would be exceeded`);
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
          id: uid(),
          number: `MAIN-S-${pad(d.counters.sale)}`,
          at: nowIso(),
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
          d.movements.push({ id: uid(), productId: p.id, at: sale.at, type: "sale", qty: -it.qty, ref: sale.number, userId: me.id });
          if (p.stock <= p.reorderAt)
            d.notifications.unshift({ id: uid(), at: sale.at, kind: p.stock <= 0 ? "out_of_stock" : "low_stock", title: p.stock <= 0 ? `${p.name} is out of stock` : `${p.name} is running low`, body: `${Math.max(0, p.stock)} left (reorder at ${p.reorderAt}).`, read: false, href: "/stock" });
        }
        if (creditMinor && input.customerId) {
          d.customers.find((c) => c.id === input.customerId)!.balanceMinor += creditMinor;
          d.customerLedger.push({ id: uid(), customerId: input.customerId, at: sale.at, kind: "sale", ref: sale.number, amountMinor: creditMinor });
        }
        return sale;
      });
    },
    voidSale(id: string, reason: string) {
      commit((d) => {
        const s = d.sales.find((x) => x.id === id);
        if (!s || s.status === "voided") throw new UserError("Sale not found");
        s.status = "voided";
        s.voidReason = reason;
        for (const it of s.items) {
          const p = d.products.find((x) => x.id === it.productId);
          if (p) p.stock += it.qty;
          d.movements.push({ id: uid(), productId: it.productId, at: nowIso(), type: "void", qty: it.qty, ref: s.number, userId: me?.id ?? "" });
        }
        if (s.creditMinor && s.customerId) {
          d.customers.find((c) => c.id === s.customerId)!.balanceMinor -= s.creditMinor;
          d.customerLedger.push({ id: uid(), customerId: s.customerId, at: nowIso(), kind: "payment", ref: `Void ${s.number}`, amountMinor: -s.creditMinor });
        }
      });
    },
    holdCart(lines: CartLine[], label: string) {
      mutate((d) => {
        d.held.push({ id: uid(), at: nowIso(), label, lines });
      });
    },
    takeHeld(id: string): CartLine[] {
      return commit((d) => {
        const h = d.held.find((x) => x.id === id);
        d.held = d.held.filter((x) => x.id !== id);
        return h?.lines ?? [];
      });
    },

    // ---------- Products & stock ----------
    saveProduct(p: Omit<Product, "id" | "sku"> & { id?: string }) {
      commit((d) => {
        if (d.products.some((x) => x.barcode && x.barcode === p.barcode && x.id !== p.id)) throw new UserError("Another product already has this barcode");
        if (p.id) {
          const i = d.products.findIndex((x) => x.id === p.id);
          d.products[i] = { ...d.products[i]!, ...p, id: p.id };
        } else {
          const n = d.products.length + 1;
          d.products.push({ ...p, id: uid(), sku: `P-${n.toString().padStart(5, "0")}` });
        }
        if (!d.categories.includes(p.category)) d.categories.push(p.category);
      });
    },
    toggleFavourite(id: string) {
      mutate((d) => {
        const p = d.products.find((x) => x.id === id);
        if (p) p.favourite = !p.favourite;
      });
    },
    adjustStock(a: Omit<StockAdjustment, "id" | "number" | "at" | "userId">) {
      commit((d) => {
        const p = d.products.find((x) => x.id === a.productId);
        if (!p) throw new UserError("Choose a product");
        if (!a.qty) throw new UserError("Quantity cannot be zero");
        if (p.stock + a.qty < 0) throw new UserError(`Only ${p.stock} in stock`);
        d.counters.adjustment = (d.counters.adjustment ?? 0) + 1;
        const number = `MAIN-ADJ-${pad(d.counters.adjustment)}`;
        p.stock += a.qty;
        d.adjustments.unshift({ ...a, id: uid(), number, at: nowIso(), userId: me?.id ?? "" });
        d.movements.push({ id: uid(), productId: p.id, at: nowIso(), type: "adjustment", qty: a.qty, ref: number, userId: me?.id ?? "" });
      });
    },
    recordStockTake(lines: { productId: string; counted: number }[]) {
      commit((d) => {
        d.counters.stockTake = (d.counters.stockTake ?? 0) + 1;
        const number = `MAIN-ST-${pad(d.counters.stockTake)}`;
        const at = nowIso();
        const out = lines.map((l) => {
          const p = d.products.find((x) => x.id === l.productId)!;
          const expected = p.stock;
          if (l.counted !== expected) {
            d.movements.push({ id: uid(), productId: p.id, at, type: "count", qty: l.counted - expected, ref: number, userId: me?.id ?? "" });
            p.stock = l.counted;
          }
          return { productId: p.id, expected, counted: l.counted };
        });
        d.stockTakes.unshift({ id: uid(), number, at, userId: me?.id ?? "", lines: out });
      });
    },

    // ---------- Buying ----------
    receiveStock(input: { supplierId: string; invoiceRef: string; items: { productId: string; qty: number; unitCostMinor: number }[]; paid: boolean }) {
      commit((d) => {
        if (!input.items.length) throw new UserError("Add at least one item");
        d.counters.grn = (d.counters.grn ?? 0) + 1;
        const number = `MAIN-GRN-${pad(d.counters.grn)}`;
        const at = nowIso();
        const total = input.items.reduce((s, i) => s + Math.round(i.qty * i.unitCostMinor), 0);
        for (const it of input.items) {
          const p = d.products.find((x) => x.id === it.productId)!;
          // Weighted-average cost: (old qty × old cost + new qty × new cost) / total qty
          const oldQty = Math.max(0, p.stock);
          p.avgCostMinor = oldQty + it.qty > 0 ? (oldQty * p.avgCostMinor + it.qty * it.unitCostMinor) / (oldQty + it.qty) : it.unitCostMinor;
          p.avgCostMinor = Math.round(p.avgCostMinor * 100) / 100;
          p.stock += it.qty;
          d.movements.push({ id: uid(), productId: p.id, at, type: "receipt", qty: it.qty, ref: number, userId: me?.id ?? "" });
        }
        d.receipts.unshift({ id: uid(), number, at, supplierId: input.supplierId, invoiceRef: input.invoiceRef, items: input.items, totalMinor: total, paid: input.paid });
        if (!input.paid) d.suppliers.find((s) => s.id === input.supplierId)!.balanceMinor += total;
      });
    },
    saveSupplier(s: Omit<Supplier, "id" | "balanceMinor"> & { id?: string }) {
      commit((d) => {
        if (s.id) Object.assign(d.suppliers.find((x) => x.id === s.id)!, s);
        else d.suppliers.push({ ...s, id: uid(), balanceMinor: 0 });
      });
    },
    paySupplier(id: string, amountMinor: number) {
      commit((d) => {
        const s = d.suppliers.find((x) => x.id === id)!;
        if (amountMinor <= 0 || amountMinor > s.balanceMinor) throw new UserError("Amount must be more than zero and not more than you owe");
        s.balanceMinor -= amountMinor;
        if (s.balanceMinor === 0) d.receipts.filter((r) => r.supplierId === id).forEach((r) => (r.paid = true));
      });
    },

    // ---------- Customers ----------
    saveCustomer(c: Omit<Customer, "id" | "balanceMinor" | "lastPaymentAt"> & { id?: string }) {
      commit((d) => {
        if (c.id) Object.assign(d.customers.find((x) => x.id === c.id)!, c);
        else d.customers.push({ ...c, id: uid(), balanceMinor: 0, lastPaymentAt: null });
      });
    },
    receiveCustomerPayment(id: string, amountMinor: number, method: string) {
      commit((d) => {
        const c = d.customers.find((x) => x.id === id)!;
        if (amountMinor <= 0 || amountMinor > c.balanceMinor) throw new UserError("Amount must be more than zero and not more than they owe");
        c.balanceMinor -= amountMinor;
        c.lastPaymentAt = nowIso();
        d.customerLedger.push({ id: uid(), customerId: id, at: c.lastPaymentAt, kind: "payment", ref: method, amountMinor: -amountMinor });
      });
    },

    // ---------- Money ----------
    recordExpense(e: Omit<Expense, "id" | "number" | "status">) {
      commit((d) => {
        if (e.amountMinor <= 0) throw new UserError("Amount must be more than zero");
        d.counters.expense = (d.counters.expense ?? 0) + 1;
        d.expenses.unshift({ ...e, id: uid(), number: `MAIN-EX-${pad(d.counters.expense)}`, status: "recorded" });
      });
    },
    voidExpense(id: string, reason: string) {
      mutate((d) => {
        const e = d.expenses.find((x) => x.id === id);
        if (e) {
          e.status = "voided";
          e.voidReason = reason;
        }
      });
    },
    openShift(float: Record<Currency, number>) {
      commit((d) => {
        if (!me) throw new UserError("Sign in first");
        if (d.shifts.some((s) => s.status === "open" && s.cashierId === me.id)) throw new UserError("You already have an open shift");
        d.counters.shift = (d.counters.shift ?? 0) + 1;
        d.shifts.unshift({ id: uid(), number: `MAIN-SH-${pad(d.counters.shift)}`, cashierId: me.id, openedAt: nowIso(), closedAt: null, float, counted: null, expected: null, status: "open" });
      });
    },
    closeShift(id: string, counted: Record<Currency, number>, expected: Record<Currency, number>) {
      commit((d) => {
        const s = d.shifts.find((x) => x.id === id)!;
        s.status = "closed";
        s.closedAt = nowIso();
        s.counted = counted;
        s.expected = expected;
      });
    },

    // ---------- Settings ----------
    setRate(rate: number) {
      commit((d) => {
        if (!(rate > 0)) throw new UserError("Enter a rate above zero");
        d.rates.unshift({ id: uid(), at: nowIso(), rate, setBy: me?.fullName ?? "" });
      });
    },
    saveShop(s: Pick<Shop, "name" | "phone" | "address">) {
      mutate((d) => Object.assign(d.shop, s));
    },
    saveSettings(s: Settings) {
      mutate((d) => {
        d.settings = s;
      });
    },
    markRead(id?: string) {
      mutate((d) => d.notifications.forEach((n) => (!id || n.id === id) && (n.read = true)));
    },

    // ---------- Staff ----------
    addUser(u: { fullName: string; login: string; phone: string; role: Role }) {
      commit((d) => {
        if (d.users.some((x) => x.login === u.login)) throw new UserError("That sign-in name is taken");
        if (d.users.filter((x) => x.status === "active").length >= 2) throw new UserError("The Tuckshop plan allows 2 users. Disable someone first.");
        d.users.push({ ...u, phone: u.phone || null, id: uid(), status: "active", lastLoginAt: null });
      });
    },
    updateUser(id: string, patch: Partial<Pick<User, "role" | "status">>) {
      commit((d) => {
        const u = d.users.find((x) => x.id === id)!;
        if (patch.status === "active" && u.status !== "active" && d.users.filter((x) => x.status === "active").length >= 2)
          throw new UserError("The Tuckshop plan allows 2 users.");
        Object.assign(u, patch);
      });
    },

    // ---------- Subscription ----------
    submitSubscriptionPayment(p: { method: string; reference: string; months: number; currency: Currency; amountMinor: number }) {
      commit((d) => {
        if (!p.reference.trim()) throw new UserError("Enter the payment reference");
        if (d.subscriptionPayments.some((x) => x.reference === p.reference.trim())) throw new UserError("That reference has already been sent");
        d.subscriptionPayments.unshift({ ...p, reference: p.reference.trim(), id: uid(), shopId: d.shop.id, at: nowIso(), status: "pending" });
      });
    },
    reviewSubscriptionPayment(id: string, ok: boolean) {
      commit((d) => {
        const p = d.subscriptionPayments.find((x) => x.id === id)!;
        p.status = ok ? "confirmed" : "rejected";
        if (ok && p.shopId === d.shop.id) {
          const base = d.shop.trialEndsAt > harareDate() ? d.shop.trialEndsAt : harareDate();
          const end = new Date(`${base}T12:00:00Z`);
          end.setUTCMonth(end.getUTCMonth() + p.months);
          d.shop.trialEndsAt = end.toISOString().slice(0, 10);
          d.shop.subscriptionStatus = "active";
        }
        const shop = d.platformShops.find((s) => s.id === p.shopId);
        if (ok && shop) shop.subscriptionStatus = "active";
      });
    },
  };

  return { db, session, me, ready: db !== null, supabase: isSupabaseConfigured(), ...actions };
}

type Store = ReturnType<typeof useStoreValue>;

/**
 * Kept so the app has one place to add Supabase auth listeners later. The store itself lives outside
 * React; each component subscribes on its own (see useStore), so it hydrates against the server
 * snapshot and never mismatches the prerendered HTML.
 */
export function StoreProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useStore(): Store {
  return useStoreValue();
}

/** For pages inside the signed-in app: db and me are guaranteed. */
export function useShop() {
  const s = useStore();
  if (!s.db) throw new Error("Data not loaded");
  return { ...s, db: s.db };
}

export function can(role: Role | undefined, action: "manage" | "sell" | "owner"): boolean {
  if (!role) return false;
  if (action === "sell") return true;
  if (action === "owner") return role === "owner";
  return role === "owner" || role === "manager";
}
