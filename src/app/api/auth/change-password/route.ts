// Change your own password: the current password is checked first (and counts towards the lockout).

import { checkNewPassword, LOCK_MINUTES } from "@/lib/auth";
import { HttpError, handle, json, readJson } from "@/lib/server/http";
import { getAdminSupabase, getServerSupabase, getStatelessSupabase } from "@/lib/supabase/server";

export async function POST(req: Request) {
  return handle(async () => {
    const { current = "", next = "" } = await readJson<{ current?: string; next?: string }>(req);
    const sb = await getServerSupabase();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user?.email) throw new HttpError(401, "Sign in first");
    const problem = checkNewPassword(next);
    if (problem) throw new HttpError(400, problem);

    const admin = getAdminSupabase();
    const key = `user/${user.id}`;
    const { data: locked } = await admin.rpc("login_locked_until", { p_key: key });
    if (locked) throw new HttpError(429, `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`);

    const { error } = await getStatelessSupabase().auth.signInWithPassword({ email: user.email, password: current });
    if (error) {
      await admin.rpc("record_login_failure", { p_key: key });
      throw new HttpError(400, "The current password is incorrect");
    }
    const { error: upd } = await admin.auth.admin.updateUserById(user.id, { password: next });
    if (upd) throw new HttpError(400, upd.message);
    await admin.from("memberships").update({ must_change_password: false }).eq("user_id", user.id);
    await admin.from("login_attempts").delete().eq("login_key", key);
    // A password change ends the old session, so sign in again with the new password: the fresh token
    // (must_change_password now false) goes into this response's cookies, which the route guard reads.
    const { error: again } = await sb.auth.signInWithPassword({ email: user.email, password: next });
    if (again) throw new HttpError(400, "Password changed. Sign in again with your new password.");
    return json({ ok: true });
  });
}
