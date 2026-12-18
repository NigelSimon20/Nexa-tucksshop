// Put the demo shop back to its starting data. Exists only when NEXT_PUBLIC_DEMO_MODE=true, and only
// the demo shop's owner may call it. Signs the owner back in, because resetting recreates the users.

import { createSeed } from "@/lib/data/seed";
import { staffEmail } from "@/lib/auth";
import { HttpError, handle, json, requireMember } from "@/lib/server/http";
import { deleteShop, importShopDb } from "@/lib/server/import";
import { getServerSupabase } from "@/lib/supabase/server";

export async function POST() {
  return handle(async () => {
    const code = process.env.NEXT_PUBLIC_DEMO_SHOP;
    const password = process.env.DEMO_PASSWORD;
    if (process.env.NEXT_PUBLIC_DEMO_MODE !== "true" || !code || !password) throw new HttpError(404, "Not found");
    const { admin, membership } = await requireMember(["owner"]);
    if (membership.shops.code !== code || !membership.shops.is_demo) throw new HttpError(403, "Not allowed");

    await deleteShop(admin, code);
    await importShopDb(admin, createSeed(), { code, isDemo: true, passwordFor: () => password });
    const sb = await getServerSupabase();
    await sb.auth.signInWithPassword({ email: staffEmail(code, membership.login), password });
    return json({ ok: true });
  });
}
