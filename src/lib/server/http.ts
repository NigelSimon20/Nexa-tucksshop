// Small helpers for the Route Handlers under src/app/api. Server only.

import { getAdminSupabase, getServerSupabase } from "@/lib/supabase/server";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** Run a handler; HttpError becomes its status and message, anything else a generic 500. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "Bad request");
  }
}

/** The signed-in user and their active membership, or a 401/403. */
export async function requireMember(roles?: ("owner" | "manager" | "cashier")[]) {
  const sb = await getServerSupabase();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) throw new HttpError(401, "Sign in first");
  const admin = getAdminSupabase();
  const { data: m } = await admin.from("memberships").select("*, shops(code, is_demo)").eq("user_id", user.id).eq("status", "active").maybeSingle();
  if (!m) throw new HttpError(403, "Not allowed");
  if (roles && !roles.includes(m.role)) throw new HttpError(403, "Not allowed");
  return { sb, admin, user, membership: m as { id: string; shop_id: string; user_id: string; role: string; full_name: string; login: string; shops: { code: string; is_demo: boolean } } };
}

/** A temporary password that is easy to read out and type on a phone (no 0/O, 1/l/I). */
export function tempPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const s = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
