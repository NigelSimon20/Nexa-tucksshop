// Sign in a shop member (shop code + sign-in name + password) or an Infinity Nexa admin (email +
// password; the second factor follows in the browser). Sets the session cookies.
// Every failure gives the same message, and five failures in 15 minutes lock the name for 15 minutes.

import { LOCK_MINUTES, SIGN_IN_ERROR, loginKey, normaliseCode, staffEmail } from "@/lib/auth";
import { HttpError, handle, json, readJson } from "@/lib/server/http";
import { getAdminSupabase, getServerSupabase } from "@/lib/supabase/server";

type Body = { shopCode?: string; login?: string; email?: string; password?: string };

export async function POST(req: Request) {
  return handle(async () => {
    const b = await readJson<Body>(req);
    const password = b.password ?? "";
    const platform = Boolean(b.email);
    if (!password || (platform ? !b.email : !b.shopCode || !b.login)) throw new HttpError(400, SIGN_IN_ERROR);

    const key = platform ? `platform/${normaliseCode(b.email!)}` : loginKey(b.shopCode!, b.login!);
    const email = platform ? normaliseCode(b.email!) : staffEmail(b.shopCode!, b.login!);
    const admin = getAdminSupabase();

    const { data: lockedUntil } = await admin.rpc("login_locked_until", { p_key: key });
    if (lockedUntil) throw new HttpError(429, lockedMessage(lockedUntil as string));

    const sb = await getServerSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      const { data: until } = await admin.rpc("record_login_failure", { p_key: key });
      throw new HttpError(until ? 429 : 401, until ? lockedMessage(until as string) : SIGN_IN_ERROR);
    }

    if (platform) {
      const { data: pa } = await admin.from("platform_admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
      if (!pa) {
        await sb.auth.signOut({ scope: "local" });
        throw new HttpError(401, SIGN_IN_ERROR);
      }
    } else {
      const { data: m } = await admin.from("memberships").select("id, status").eq("user_id", data.user.id).maybeSingle();
      if (!m) {
        await sb.auth.signOut({ scope: "local" });
        throw new HttpError(401, SIGN_IN_ERROR);
      }
      if (m.status !== "active") {
        await sb.auth.signOut({ scope: "local" });
        throw new HttpError(403, "This account has been disabled by the shop owner.");
      }
      await admin.from("memberships").update({ last_login_at: new Date().toISOString() }).eq("id", m.id);
    }
    await admin.from("login_attempts").delete().eq("login_key", key);
    return json({ ok: true });
  });
}

function lockedMessage(until: string): string {
  const minutes = Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 60_000));
  return `Too many wrong passwords. Try again in ${Math.min(minutes, LOCK_MINUTES)} minute${minutes === 1 ? "" : "s"}.`;
}
