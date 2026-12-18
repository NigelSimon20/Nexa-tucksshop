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
  for (const code of shops) await deleteShop(admin, code);
});

/** A fresh shop at rate 26.75 with an owner, a cashier and a supplier. Deleted after the file's tests. */
export async function makeShop(): Promise<TestShop> {
  const admin = adminClient();
  const code = `t-${crypto.randomUUID().slice(0, 8)}`;
  shops.push(code);
  const { data: o, error: oErr } = await admin.auth.admin.createUser({ email: staffEmail(code, "owner"), password: PASSWORD, email_confirm: true });
  if (oErr) throw oErr;
  const { data: shopId, error } = await admin.rpc("create_shop", { p_owner: o.user!.id, p: { name: `Test ${code}`, code, owner_name: "Chipo Moyo", login: "owner", rate: 26.75 } });
  if (error) throw error;
  const { data: c } = await admin.auth.admin.createUser({ email: staffEmail(code, "cashier"), password: PASSWORD, email_confirm: true });
  await admin.from("memberships").insert({ shop_id: shopId, user_id: c.user!.id, full_name: "Tatenda Chikwanha", login: "cashier", role: "cashier" });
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

/** Insert a product directly (service role). Returns its id. */
export async function addProduct(s: TestShop, name: string, priceMinor: number, avgCostMinor: number, stock: number, extra: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await s.admin
    .from("products")
    .insert({ shop_id: s.shopId, sku: `${name}-${crypto.randomUUID().slice(0, 4)}`, name, category: "Groceries", price_minor: priceMinor, avg_cost_minor: avgCostMinor, stock, ...extra })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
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

export async function product(s: TestShop, id: string) {
  const { data } = await s.admin.from("products").select("*").eq("id", id).single();
  return { ...data, avg_cost_minor: Number(data!.avg_cost_minor) } as { stock: number; avg_cost_minor: number; price_minor: number };
}

/** The shop's data as the owner's app loads it. */
export async function loadDb(s: TestShop): Promise<DB> {
  return { ...EMPTY_DB, ...(await loadTopics(s.owner, s.shopId)) } as DB;
}
