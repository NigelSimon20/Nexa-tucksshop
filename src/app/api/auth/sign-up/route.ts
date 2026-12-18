// Create a new shop with its owner, then sign the owner in.

import { checkNewPassword, shopCodeFromName, staffEmail } from "@/lib/auth";
import { HttpError, handle, json, readJson } from "@/lib/server/http";
import { getAdminSupabase, getServerSupabase } from "@/lib/supabase/server";

type Body = { shopName?: string; ownerName?: string; phone?: string; login?: string; password?: string; rate?: number };

export async function POST(req: Request) {
  return handle(async () => {
    const b = await readJson<Body>(req);
    const shopName = b.shopName?.trim() ?? "";
    const ownerName = b.ownerName?.trim() ?? "";
    const login = b.login?.trim().toLowerCase() ?? "";
    const password = b.password ?? "";
    if (shopName.length < 2 || ownerName.length < 2) throw new HttpError(400, "Enter the shop name and your name");
    if (!/^[a-z0-9._-]{2,40}$/.test(login)) throw new HttpError(400, "Sign-in name: 2 to 40 letters, numbers, dots or dashes");
    const pw = checkNewPassword(password);
    if (pw) throw new HttpError(400, pw);
    if (!(Number(b.rate) > 0)) throw new HttpError(400, "Enter today's rate");

    const admin = getAdminSupabase();
    const base = shopCodeFromName(shopName);
    let code = base;
    for (let i = 2; ; i++) {
      const { data } = await admin.from("shops").select("id").eq("code", code).maybeSingle();
      if (!data) break;
      code = `${base.slice(0, 36)}-${i}`;
    }

    const email = staffEmail(code, login);
    const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: ownerName } });
    if (error || !created.user) throw new HttpError(400, error?.message ?? "Could not create the account");

    const { error: shopError } = await admin.rpc("create_shop", {
      p_owner: created.user.id,
      p: { name: shopName, code, phone: b.phone ?? "", owner_name: ownerName, login, rate: Number(b.rate) },
    });
    if (shopError) {
      await admin.auth.admin.deleteUser(created.user.id);
      throw new HttpError(400, shopError.message);
    }

    const sb = await getServerSupabase();
    await sb.auth.signInWithPassword({ email, password });
    return json({ shopCode: code });
  });
}
