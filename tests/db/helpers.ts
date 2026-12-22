// Helpers for tests that run against a real Supabase. Each test file makes its own shop with an
// owner and a cashier who are really signed in, so every call goes through the same Row Level
// Security and role checks as the app.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll } from "vitest";
import { staffEmail } from "@/lib/auth";
import { deleteShop } from "@/lib/server/import";
import { harareDate } from "@/lib/format";
import { EMPTY_DB, loadTopics } from "@/lib/data/remote";
import type { DB } from "@/lib/types";

export const PASSWORD = "test-password-123";
const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;

export function adminClient(): SupabaseClient {
  return createClient(url(), process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function anonClient(): SupabaseClient {
  return createClient(url(), process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function signedIn(email: string, password = PASSWORD): Promise<SupabaseClient> {
  const c = anonClient();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return c;
}

export interface TestShop {
  shopId: string;
  code: string;
  admin: SupabaseClient;
  owner: SupabaseClient;
  cashier: SupabaseClient;
  ownerId: string;
  cashierId: string;
  /** payment method id by code: cash-usd, cash-zwg, eco-usd, eco-zwg, card, bank */
  method: Record<string, string>;
  supplierId: string;
  today: string;
}

const shops: string[] = [];
afterAll(async () => {
  const admin = adminClient();
  // BUG-07: after everything this file did, every product's stock still equals the sum of its movements.
  const problems: string[] = [];
  for (const code of shops) {
    const { data: shop } = await admin.from("shops").select("id").eq("code", code).maybeSingle();
    if (!shop) continue;
    const { data, error } = await admin.rpc("stock_ledger_mismatches", { p_shop: shop.id });
    if (error) problems.push(`${code}: ${error.message}`);
    else if (data?.length) problems.push(`Stock ledger does not reconcile in ${code}: ${JSON.stringify(data)}`);
  }
  // Delete the shops whatever the check found, then report it.
  for (const code of shops) await deleteShop(admin, code);
  if (problems.length) throw new Error(problems.join("\n"));
});

/**
 * A fresh shop at rate 26.75 with an owner, a cashier and a supplier. Deleted after the file's tests.
 * New shops require an open shift to sell (BUG-09); most tests are about something else, so this
 * turns that off unless `requireShift` is asked for. With `cash`, the shop starts with US$1,000 and
 * ZiG10,000 outside any shift.
 */
export async function makeShop(opts: { requireShift?: boolean; cash?: boolean } = {}): Promise<TestShop> {
  const admin = adminClient();
  const code = `t-${crypto.randomUUID().slice(0, 8)}`;
  shops.push(code);
  const { data: o, error: oErr } = await admin.auth.admin.createUser({ email: staffEmail(code, "owner"), password: PASSWORD, email_confirm: true });
  if (oErr) throw oErr;
  const { data: shopId, error } = await admin.rpc("create_shop", { p_owner: o.user!.id, p: { name: `Test ${code}`, code, owner_name: "Chipo Moyo", login: "owner", rate: 26.75 } });
  if (error) throw error;
  if (!opts.requireShift) {
    const { data: shop } = await admin.from("shops").select("settings").eq("id", shopId).single();
    await admin.from("shops").update({ settings: { ...shop!.settings, requireShift: false } }).eq("id", shopId);
  }
  const { data: c } = await admin.auth.admin.createUser({ email: staffEmail(code, "cashier"), password: PASSWORD, email_confirm: true });
  await admin.from("memberships").insert({ shop_id: shopId, user_id: c.user!.id, full_name: "Tatenda Chikwanha", login: "cashier", role: "cashier" });
  // RT-02: cash can't be paid out that the shop doesn't have. Tests about something else start with some.
  if (opts.cash)
    await admin.from("cash_movements").insert([
      { shop_id: shopId, currency: "USD", amount_minor: 100000, kind: "float", ref: "Opening cash" },
      { shop_id: shopId, currency: "ZWG", amount_minor: 1000000, kind: "float", ref: "Opening cash" },
    ]);
  const { data: methods } = await admin.from("payment_methods").select("id, code").eq("shop_id", shopId);
  const { data: sup } = await admin.from("suppliers").insert({ shop_id: shopId, name: "Gift's Wholesale" }).select("id").single();
  return {
    shopId: shopId as string,
    code,
    admin,
    owner: await signedIn(staffEmail(code, "owner")),
    cashier: await signedIn(staffEmail(code, "cashier")),
    ownerId: o.user!.id,
    cashierId: c.user!.id,
    method: Object.fromEntries((methods ?? []).map((m) => [m.code, m.id])),
    supplierId: sup!.id as string,
    today: harareDate(),
  };
}

/**
 * Insert a product directly (service role) with its opening stock movement, as backfill_shop()
 * does for imported shops. Allows set-ups the app would refuse, such as negative stock.
 */
export async function addProduct(s: TestShop, name: string, priceMinor: number, avgCostMinor: number, stock: number, extra: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await s.admin
    .from("products")
    .insert({ shop_id: s.shopId, sku: `${name}-${crypto.randomUUID().slice(0, 4)}`, name, category: "Groceries", price_minor: priceMinor, avg_cost_minor: avgCostMinor, stock, ...extra })
    .select("id")
    .single();
  if (error) throw error;
  if (stock !== 0) {
    const { error: mvError } = await s.admin
      .from("stock_movements")
      .insert({ shop_id: s.shopId, product_id: data.id, type: "opening", qty: stock, unit_cost_minor: avgCostMinor, ref: "Opening stock", at: new Date(Date.now() - 60_000).toISOString() });
    if (mvError) throw mvError;
  }
  return data.id as string;
}

/** Add a manager to a test shop and sign them in. */
export async function addManager(s: TestShop) {
  const { data: u } = await s.admin.auth.admin.createUser({ email: staffEmail(s.code, "manager"), password: PASSWORD, email_confirm: true });
  await s.admin.from("memberships").insert({ shop_id: s.shopId, user_id: u.user!.id, full_name: "Rudo Manager", login: "manager", role: "manager" });
  return { id: u.user!.id, client: await signedIn(staffEmail(s.code, "manager")) };
}

export async function addCustomer(s: TestShop, balanceMinor = 0, creditLimitMinor = 3000): Promise<string> {
  const { data, error } = await s.admin.from("customers").insert({ shop_id: s.shopId, name: "Mai Ruvimbo", credit_limit_minor: creditLimitMinor, balance_minor: balanceMinor }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

export type Pay = { method_id: string; amount_minor: number; reference?: string };

export function saleInput(lines: [productId: string, qty: number][], payments: Pay[], extra: Record<string, unknown> = {}) {
  return {
    client_tx_id: crypto.randomUUID(),
    lines: lines.map(([product_id, qty]) => ({ product_id, qty })),
    customer_id: null,
    discount_minor: 0,
    payments,
    change_currency: "USD",
    allow_credit: false,
    ...extra,
  };
}

/** Call an RPC and return its data, or throw its error message. */
export async function call<T = unknown>(c: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as T;
}

/** RT-02: call an RPC as an owner or manager overriding a cash shortage, with a reason. */
export async function callOverride<T = unknown>(c: SupabaseClient, fn: string, args: Record<string, unknown>, reason: string): Promise<T> {
  const { data, error } = await c.rpc(fn, args).setHeader("x-cash-override", Buffer.from(reason, "utf8").toString("base64"));
  if (error) throw Object.assign(new Error(error.message), { code: error.code, hint: error.hint });
  return data as T;
}

/** Put US$ cash in the shop with a cash sale of a throwaway product (no shift). */
export async function addCash(s: TestShop, amountMinor: number) {
  const id = await addProduct(s, `Cash in ${crypto.randomUUID().slice(0, 4)}`, amountMinor, 0, 1);
  await call(s.owner, "complete_sale", { p: saleInput([[id, 1]], [{ method_id: s.method["cash-usd"]!, amount_minor: amountMinor }]) });
}

export async function product(s: TestShop, id: string) {
  const { data } = await s.admin.from("products").select("*").eq("id", id).single();
  return { ...data, avg_cost_minor: Number(data!.avg_cost_minor) } as { stock: number; avg_cost_minor: number; price_minor: number };
}

/** The shop's data as the owner's app loads it. */
export async function loadDb(s: TestShop): Promise<DB> {
  return { ...EMPTY_DB, ...(await loadTopics(s.owner, s.shopId)) } as DB;
}

/** A stock take submitted and approved by the owner (BUG-25: stock changes only on approval). */
export async function stockTake(s: TestShop, lines: { product_id: string; counted: number }[]) {
  const id = await call<string>(s.owner, "submit_stock_take", { p_lines: lines });
  await call(s.owner, "approve_stock_take", { p_id: id, p_ok: true });
}
