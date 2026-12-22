"use client";

// The app's data layer. Pages read `db` (the shop's data in the shape of src/lib/types.ts) and call
// actions. Since Phase 1 everything lives in Supabase:
// - Reads come from tables and views limited by Row Level Security to the user's shop and role.
// - Every write is a database function (RPC) that checks the role and runs in one transaction.
// - Realtime tells every open device which parts changed (shop_changes), and they reload those parts,
//   so a sale on one till shows on the owner's laptop within a second or two.
// - A sale made while the connection is down goes into an IndexedDB outbox and is uploaded later;
//   its client_tx_id makes the upload safe to repeat.

import { useSyncExternalStore, type ReactNode } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { CloseShiftResult, Currency, Customer, DB, Expense, PaymentEntry, Product, Role, Sale, Settings, Shop, StockAdjustment, Supplier, User } from "../types";
import * as domain from "../domain/actions";
import { UserError, type CartLine, type CompleteSaleInput } from "../domain/actions";
import { getSupabase, isSupabaseConfigured } from "../supabase/client";
import { pullTheme } from "../theme";
import { ALL_TOPICS, EMPTY_DB, loadTopics, type Topic } from "./remote";
import { addToOutbox, isNetworkError, listOutbox, removeFromOutbox, updateOutbox, type OutboxItem } from "./outbox";

export { UserError };
export type { CartLine, CompleteSaleInput } from "../domain/actions";

export type Session = { kind: "shop"; userId: string; shopId: string } | { kind: "platform"; userId: string; name: string };

interface State {
  db: DB | null;
  session: Session | null;
  ready: boolean;
  outbox: { pending: number; failed: OutboxItem[] };
}

const INITIAL: State = { db: null, session: null, ready: false, outbox: { pending: 0, failed: [] } };
let state: State = INITIAL;
const listeners = new Set<() => void>();

function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}
const getSnapshot = () => state;
const getServerSnapshot = () => INITIAL;

const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

// ---------- Errors ----------

function toUserError(e: unknown): UserError {
  if (e instanceof UserError) return e;
  if (isNetworkError(e)) return new UserError("No connection to the server. Check the internet and try again.");
  const err = e as { code?: string; message?: string };
  if (err?.code === "42501") return new UserError("You are not allowed to do that.");
  return new UserError(err?.message ?? String(e));
}

// ---------- Loading and live updates ----------

let started = false;
let booting: Promise<void> | null = null;
let channel: RealtimeChannel | null = null;
let currentUser: string | null = null;

function start() {
  if (started || typeof window === "undefined" || !isSupabaseConfigured()) return;
  started = true;
  const sb = getSupabase();
  void boot();
  sb.auth.onAuthStateChange((event, session) => {
    // Supabase advises not to await other Supabase calls inside this callback.
    setTimeout(() => {
      if (event === "SIGNED_OUT") {
        currentUser = null;
        void channel?.unsubscribe();
        channel = null;
        setState({ ...INITIAL, ready: true });
      } else if (session && session.user.id !== currentUser) {
        void boot();
      }
    }, 0);
  });
  window.addEventListener("online", () => void flushOutbox());
  window.setInterval(() => void flushOutbox(), 30_000);
}

function boot(): Promise<void> {
  booting ??= (async () => {
    try {
      const sb = getSupabase();
      const {
        data: { session },
      } = await sb.auth.getSession();
      if (!session) {
        setState({ ...INITIAL, ready: true });
        return;
      }
      currentUser = session.user.id;
      const { data: m } = await sb.from("memberships").select("shop_id, role").eq("user_id", session.user.id).eq("status", "active").maybeSingle();
      if (m) {
        const shopId = String(m.shop_id);
        const parts = await loadTopics(sb, shopId);
        setState({ db: { ...EMPTY_DB, ...parts } as DB, session: { kind: "shop", userId: session.user.id, shopId }, ready: true });
        void pullTheme(); // the theme saved with this account (Phase 4)
        // Phase 6.5: the week's "Debts over 30 days" notification, made once a week by whoever opens the app first.
        if (m.role === "owner" || m.role === "manager") void sb.rpc("weekly_debt_notice").then(({ error }) => error && console.warn("weekly_debt_notice", error.message));
        listen(shopId);
        await refreshOutbox();
        void flushOutbox();
        return;
      }
      const { data: admin } = await sb.from("platform_admins").select("full_name").eq("user_id", session.user.id).maybeSingle();
      setState({ db: null, session: admin ? { kind: "platform", userId: session.user.id, name: String(admin.full_name) } : null, ready: true });
      void pullTheme();
    } catch (e) {
      console.error("Loading the shop failed", e);
      setState({ ready: true });
    } finally {
      booting = null;
    }
  })();
  return booting;
}

let queued = new Set<Topic>();
let waiting: (() => void)[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let loading = false;

/**
 * Reload some parts of the shop's data. Calls within 150 ms are combined, and only one load runs at
 * a time: a load that started before a change could otherwise finish after a newer one and put the
 * old rows back. Resolves once a load that started after this call has finished.
 */
function reload(topics: Topic[]): Promise<void> {
  topics.forEach((t) => queued.add(t));
  return new Promise((resolve) => {
    waiting.push(resolve);
    scheduleReload();
  });
}

function scheduleReload() {
  if (timer || loading || !queued.size) return;
  timer = setTimeout(() => void runReload(), 150);
}

async function runReload() {
  timer = null;
  loading = true;
  const want = [...queued];
  const done = waiting;
  queued = new Set();
  waiting = [];
  const s = state.session;
  try {
    if (s?.kind === "shop" && state.db) {
      const parts = await loadTopics(getSupabase(), s.shopId, want);
      if (state.db) setState({ db: { ...state.db, ...parts } });
    }
  } catch (e) {
    console.warn("Reload failed", e);
  } finally {
    loading = false;
    done.forEach((r) => r());
    scheduleReload();
  }
}

function listen(shopId: string) {
  void channel?.unsubscribe();
  channel = getSupabase()
    .channel(`shop-${shopId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "shop_changes", filter: `shop_id=eq.${shopId}` }, (payload) => {
      const topic = (payload.new as { topic?: Topic })?.topic;
      if (topic) void reload([topic]);
    })
    .subscribe((status) => {
      // After a reconnect we may have missed changes: reload everything once.
      if (status === "SUBSCRIBED" && state.db) void reload(ALL_TOPICS);
    });
}

// ---------- Outbox ----------

async function refreshOutbox() {
  const s = state.session;
  if (s?.kind !== "shop") return;
  const items = await listOutbox(s.shopId);
  setState({ outbox: { pending: items.filter((i) => !i.error).length, failed: items.filter((i) => i.error) } });
}

let flushing = false;
async function flushOutbox() {
  const s = state.session;
  if (flushing || s?.kind !== "shop" || (typeof navigator !== "undefined" && !navigator.onLine)) return;
  flushing = true;
  try {
    for (const item of await listOutbox(s.shopId)) {
      if (item.error) continue;
      const { error } = await getSupabase().rpc("complete_sale", { p: item.payload });
      if (!error) await removeFromOutbox(item.clientTxId);
      else if (isNetworkError(error)) break;
      else await updateOutbox({ ...item, attempts: item.attempts + 1, error: toUserError(error).message });
    }
  } finally {
    flushing = false;
    await refreshOutbox();
    void reload(["sales", "products", "customers", "notifications", "cash"]);
  }
}

// ---------- Calling the database ----------

// ---------- RT-02: paying out more cash than the drawer holds ----------
// The database refuses it (hint "cash_short"). An owner or manager is asked for a reason, and the
// call is made again with the reason in the x-cash-override header; the database logs it.

type OverrideAsk = (message: string) => Promise<string | null>;
let askOverride: OverrideAsk | null = null;
/** Registered by the CashOverrideDialog mounted in the root layout. */
export function setCashOverrideHandler(fn: OverrideAsk | null) {
  askOverride = fn;
}

/** Base64 of the UTF-8 text: headers must be ASCII. */
export function headerText(s: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function canOverrideCash(): boolean {
  const s = state.session;
  const role = s?.kind === "shop" ? state.db?.users.find((u) => u.id === s.userId)?.role : undefined;
  return role === "owner" || role === "manager";
}

async function callRpc(fn: string, args: Record<string, unknown>) {
  const res = await getSupabase().rpc(fn, args);
  if (res.error?.hint !== "cash_short" || !askOverride || !canOverrideCash()) return res;
  const reason = await askOverride(res.error.message);
  if (!reason) return res;
  return getSupabase().rpc(fn, args).setHeader("x-cash-override", headerText(reason));
}

async function rpc<T = void>(fn: string, args: Record<string, unknown>, topics: Topic[]): Promise<T> {
  let res;
  try {
    res = await callRpc(fn, args);
  } catch (e) {
    throw toUserError(e);
  }
  if (res.error) throw toUserError(res.error);
  if (topics.length) await reload(topics); // an empty reload would never resolve
  return res.data as T;
}

async function post<T = Record<string, unknown>>(url: string, body: Record<string, unknown>): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    throw toUserError(e);
  }
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new UserError(data.error ?? "Something went wrong. Try again.");
  return data;
}

function saleFromJson(j: Record<string, unknown>): Sale {
  const sale = j as unknown as Sale;
  return { ...sale, rate: Number(sale.rate), items: sale.items.map((i) => ({ ...i, unitCostMinor: Number(i.unitCostMinor ?? 0) })) };
}

/** Upload an expense's receipt photo to <shop>/<expense>.jpg, then link it (BUG-27). */
async function attachExpensePhoto(expenseId: string, photo: Blob) {
  const s = state.session;
  if (s?.kind !== "shop") throw new UserError("Sign in first");
  const { error } = await getSupabase().storage.from("expense-photos").upload(`${s.shopId}/${expenseId}.jpg`, photo, { contentType: "image/jpeg", upsert: true });
  if (error) throw new UserError(`The expense is saved, but the photo did not upload (${error.message}). Use "Add photo" to try again.`);
  await rpc("attach_expense_photo", { p_id: expenseId }, ["expenses"]);
}

function useStoreValue() {
  const { db, session, ready, outbox } = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const me: User | null = db && session?.kind === "shop" ? (db.users.find((u) => u.id === session.userId) ?? null) : null;

  const actions = {
    // ---------- Auth ----------
    async signIn(shopCode: string, login: string, password: string): Promise<void> {
      await post("/api/auth/sign-in", { shopCode, login, password });
    },
    async signOut() {
      await getSupabase().auth.signOut();
      // A full page load, not router.push: it clears every bit of the previous user's data from memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/login";
    },
    async signUp(input: { shopName: string; ownerName: string; phone: string; login: string; password: string; rate: number }): Promise<{ shopCode: string }> {
      return post<{ shopCode: string }>("/api/auth/sign-up", input);
    },
    async changePassword(current: string, next: string) {
      // The route refreshes the session cookie itself; the page then does a full load.
      await post("/api/auth/change-password", { current, next });
    },
    async resetDemo() {
      await post("/api/demo/reset", {});
      await reload(ALL_TOPICS);
    },

    // ---------- Till ----------
    async completeSale(input: CompleteSaleInput): Promise<Sale & { pending?: boolean }> {
      if (session?.kind !== "shop" || !db) throw new UserError("Sign in first");
      const clientTxId = uid();
      const payload = {
        client_tx_id: clientTxId,
        lines: input.lines.map((l) => ({ product_id: l.productId, qty: l.qty })),
        customer_id: input.customerId,
        discount_minor: input.discountMinor,
        payments: input.payments.map((p) => ({ method_id: p.methodId, amount_minor: p.amountMinor, reference: p.reference ?? null })),
        change_currency: input.changeCurrency,
        allow_credit: input.allowCredit,
      };
      try {
        const { data, error } = await callRpc("complete_sale", { p: payload });
        if (error) throw error;
        void reload(["sales", "products", "customers", "notifications", "cash"]);
        return saleFromJson(data as Record<string, unknown>);
      } catch (e) {
        if (!isNetworkError(e)) throw toUserError(e);
        // Offline: check the sale against the data we have, keep it in the outbox, show a provisional receipt.
        const draft = structuredClone(db);
        const sale = domain.completeSale(draft, { me, now: nowIso, uid }, input);
        await addToOutbox({ clientTxId, shopId: session.shopId, payload, createdAt: nowIso(), attempts: 0 });
        setState({ db: draft });
        await refreshOutbox();
        return { ...sale, id: clientTxId, number: "Not uploaded yet", pending: true };
      }
    },
    async retryOutbox(clientTxId?: string) {
      if (session?.kind !== "shop") return;
      for (const item of await listOutbox(session.shopId))
        if (!clientTxId || item.clientTxId === clientTxId) await updateOutbox({ ...item, error: undefined });
      await flushOutbox();
    },
    async discardOutbox(clientTxId: string) {
      await removeFromOutbox(clientTxId);
      await refreshOutbox();
    },
    async voidSale(id: string, reason: string) {
      await rpc("void_sale", { p_id: id, p_reason: reason }, ["sales", "products", "customers", "cash"]);
    },
    /** Take back some of a sale's items; refundMethodId null = take it off the customer's account. */
    async returnSale(saleId: string, lines: { line: number; qty: number }[], reason: string, refundMethodId: string | null) {
      await rpc("return_sale", { p: { sale_id: saleId, lines, reason, refund_method_id: refundMethodId } }, ["sales", "products", "stock", "customers", "cash"]);
    },
    async holdCart(lines: CartLine[], label: string) {
      await rpc("hold_cart", { p_lines: lines, p_label: label }, ["held"]);
    },
    async takeHeld(id: string): Promise<CartLine[]> {
      return rpc<CartLine[]>("take_held", { p_id: id }, ["held"]);
    },

    // ---------- Products & stock ----------
    /** `sku` and `openingRef` apply to a new product only (RT-10/13: the product import). */
    async saveProduct(p: Omit<Product, "id" | "sku"> & { id?: string }, opts: { sku?: string; openingRef?: string; reload?: boolean } = {}) {
      await rpc(
        "save_product",
        {
          p: {
            id: p.id ?? null, barcode: p.barcode, name: p.name, category: p.category, price_minor: p.priceMinor,
            // Cost and stock are only set when a product is created. After that, goods received and
            // cost corrections change the cost; adjustments, stock takes and sales change the stock.
            ...(p.id ? {} : { avg_cost_minor: p.avgCostMinor, stock: p.stock, sku: opts.sku || null, opening_ref: opts.openingRef ?? null }),
            reorder_at: p.reorderAt, unit: p.unit, favourite: p.favourite, active: p.active,
            // Phase 6.3: sent only when the form knows them, so an older screen never clears them.
            ...(p.decimalQty !== undefined ? { decimal_qty: p.decimalQty } : {}),
            ...(p.packSize !== undefined ? { pack_size: p.packSize } : {}),
            ...(p.bulkPriceMinor !== undefined ? { bulk_price_minor: p.bulkPriceMinor } : {}),
          },
        },
        opts.reload === false ? [] : ["products", "stock"],
      );
    },
    /** Reload parts of the data, e.g. once after a batch of writes made with reload: false. */
    async refresh(topics: Topic[]) {
      if (topics.length) await reload(topics);
    },
    async correctCost(productId: string, newCostMinor: number, note: string) {
      await rpc("correct_cost", { p: { product_id: productId, new_cost_minor: newCostMinor, note } }, ["products", "stock"]);
    },
    async toggleFavourite(id: string) {
      await rpc("toggle_favourite", { p_id: id }, ["products"]);
    },
    async adjustStock(a: Omit<StockAdjustment, "id" | "number" | "at" | "userId">) {
      await rpc("adjust_stock", { p: { product_id: a.productId, qty: a.qty, reason: a.reason, note: a.note } }, ["products", "stock"]);
    },
    /** Submit a count (BUG-25). Stock changes only when an owner or manager approves it. */
    async submitStockTake(lines: { productId: string; counted: number }[]) {
      await rpc("submit_stock_take", { p_lines: lines.map((l) => ({ product_id: l.productId, counted: l.counted })) }, ["stock", "notifications"]);
    },
    async decideStockTake(id: string, ok: boolean, note: string) {
      await rpc("approve_stock_take", { p_id: id, p_ok: ok, p_note: note }, ["products", "stock", "notifications"]);
    },

    // ---------- Buying ----------
    async receiveStock(input: domain.ReceiveStockInput) {
      await rpc(
        "receive_stock",
        {
          p: {
            supplier_id: input.supplierId, invoice_ref: input.invoiceRef, paid: input.paid,
            payment: input.payment ? { method_id: input.payment.methodId, reference: input.payment.reference } : null,
            items: input.items.map((i) => ({ product_id: i.productId, qty: i.qty, unit_cost_minor: i.unitCostMinor, expiry_date: i.expiryDate || null })),
          },
        },
        ["products", "stock", "buying", "cash"],
      );
    },
    /** Send goods back to a supplier: stock out at average cost, that value off what you owe them. */
    async returnToSupplier(supplierId: string, items: { productId: string; qty: number }[], creditNote: string, note: string) {
      await rpc("return_to_supplier", { p: { supplier_id: supplierId, credit_note: creditNote, note, items: items.map((i) => ({ product_id: i.productId, qty: i.qty })) } }, ["products", "stock", "buying"]);
    },
    async saveSupplier(s: Omit<Supplier, "id" | "balanceMinor"> & { id?: string }) {
      await rpc("save_supplier", { p: { id: s.id ?? null, name: s.name, phone: s.phone } }, ["buying"]);
    },
    async paySupplier(id: string, p: PaymentEntry) {
      await rpc("pay_supplier", { p: { supplier_id: id, method_id: p.methodId, amount_minor: p.amountMinor, reference: p.reference, date: p.date } }, ["buying", "cash"]);
    },

    // ---------- Customers ----------
    async saveCustomer(c: Omit<Customer, "id" | "balanceMinor" | "lastPaymentAt"> & { id?: string }) {
      await rpc("save_customer", { p: { id: c.id ?? null, name: c.name, phone: c.phone, credit_limit_minor: c.creditLimitMinor } }, ["customers"]);
    },
    async receiveCustomerPayment(id: string, p: PaymentEntry) {
      await rpc(
        "receive_customer_payment",
        { p: { customer_id: id, method_id: p.methodId, amount_minor: p.amountMinor, reference: p.reference, record_as_credit: p.recordAsCredit } },
        ["customers", "cash"],
      );
    },

    // ---------- Money ----------
    /** Record an expense, then upload its receipt photo if there is one (BUG-27). */
    async recordExpense(e: Omit<Expense, "id" | "number" | "status" | "rate" | "amountUsdMinor" | "attachmentPath">, photo?: Blob | null) {
      const id = await rpc<string>(
        "record_expense",
        { p: { date: e.date, category: e.category, description: e.description, currency: e.currency, amount_minor: e.amountMinor, method: e.method, reference: e.reference } },
        ["expenses", "cash"],
      );
      if (photo) await attachExpensePhoto(id, photo);
    },
    attachExpensePhoto,
    /** A link to an expense's photo that works for 5 minutes. */
    async expensePhotoUrl(path: string): Promise<string> {
      const { data, error } = await getSupabase().storage.from("expense-photos").createSignedUrl(path, 300);
      if (error || !data) throw toUserError(error);
      return data.signedUrl;
    },
    async voidExpense(id: string, reason: string) {
      await rpc("void_expense", { p_id: id, p_reason: reason }, ["expenses", "cash"]);
    },
    /** Cash put into the drawer (float), taken out (drop) or paid out as petty cash. */
    async cashDrawer(kind: "float" | "drop" | "petty_cash", currency: Currency, amountMinor: number, note: string) {
      await rpc("cash_drawer", { p: { kind, currency, amount_minor: amountMinor, note } }, ["cash", "shifts"]);
    },
    async openShift(float: Record<Currency, number>) {
      await rpc("open_shift", { p_float_usd: float.USD, p_float_zwg: float.ZWG }, ["shifts"]);
    },
    /** Blind cash-up: only the count is sent; the database works out what was expected. */
    async closeShift(id: string, counted: Record<Currency, number>): Promise<CloseShiftResult> {
      const r = await rpc<Record<string, number | string>>("close_shift", { p: { shift_id: id, counted_usd: counted.USD, counted_zwg: counted.ZWG } }, ["shifts", "notifications"]);
      return {
        status: r.status as CloseShiftResult["status"],
        expected: { USD: Number(r.expected_usd), ZWG: Number(r.expected_zwg) },
        difference: { USD: Number(r.difference_usd), ZWG: Number(r.difference_zwg) },
      };
    },
    async explainShift(id: string, reason: string) {
      await rpc("explain_shift", { p_id: id, p_reason: reason }, ["shifts"]);
    },
    async approveShift(id: string, note: string) {
      await rpc("approve_shift", { p_id: id, p_note: note }, ["shifts", "cash"]);
    },

    // ---------- Settings ----------
    async setRate(rate: number) {
      await rpc("set_rate", { p_rate: rate }, ["rates"]);
    },
    async saveShop(s: Pick<Shop, "name" | "phone" | "address">) {
      await rpc("save_shop", { p: s }, ["shop"]);
    },
    async saveSettings(s: Settings) {
      // Training mode has its own switch, saved at once; a settings form opened earlier must not undo it.
      const { trainingMode: _skip, ...rest } = s;
      void _skip;
      await rpc("save_settings", { p: rest }, ["shop"]);
    },
    async setTrainingMode(on: boolean) {
      await rpc("save_settings", { p: { trainingMode: on } }, ["shop"]);
    },
    /** Phase 6.1: remove the practice; the owner types the shop code to confirm. */
    async startFresh(code: string) {
      await rpc("start_fresh", { p_code: code }, ALL_TOPICS);
    },
    async markRead(id?: string) {
      await rpc("mark_read", { p_id: id ?? null }, ["notifications"]);
    },

    // ---------- Staff (server routes: they create sign-ins) ----------
    async addUser(u: { fullName: string; login: string; phone: string; role: Role }): Promise<{ tempPassword: string }> {
      const r = await post<{ tempPassword: string }>("/api/staff", { action: "add", ...u });
      await reload(["staff"]);
      return r;
    },
    async updateUser(id: string, patch: Partial<Pick<User, "role" | "status">>) {
      await post("/api/staff", { action: "update", userId: id, ...patch });
      await reload(["staff"]);
    },
    async resetPassword(id: string): Promise<{ tempPassword: string }> {
      return post<{ tempPassword: string }>("/api/staff", { action: "reset", userId: id });
    },

    // ---------- Subscription ----------
    async submitSubscriptionPayment(p: { method: string; reference: string; months: number; currency: Currency; amountMinor: number }) {
      await rpc("submit_subscription_payment", { p: { method: p.method, reference: p.reference, months: p.months, currency: p.currency, amount_minor: p.amountMinor } }, ["subscription"]);
    },
  };

  return { db, session, me, ready, outbox, supabase: isSupabaseConfigured(), ...actions };
}

type Store = ReturnType<typeof useStoreValue>;

/** Kept so the root layout does not change; the store lives outside React. */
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
