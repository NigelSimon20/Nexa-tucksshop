// Staff management for shop owners: add a member, change role or status, reset a password.
// Done here rather than in SQL because it creates and changes Supabase Auth users.

import { loginKey, staffEmail } from "@/lib/auth";
import { HttpError, handle, json, readJson, requireMember, tempPassword } from "@/lib/server/http";

const PLAN_USERS = 2;
const ROLES = ["owner", "manager", "cashier"];

type Body = { action: "add" | "update" | "reset"; userId?: string; fullName?: string; login?: string; phone?: string; role?: string; status?: string };

export async function POST(req: Request) {
  return handle(async () => {
    const b = await readJson<Body>(req);
    const { admin, membership: me } = await requireMember(["owner"]);

    const activeCount = async () => {
      const { count } = await admin.from("memberships").select("id", { count: "exact", head: true }).eq("shop_id", me.shop_id).eq("status", "active");
      return count ?? 0;
    };
    // Tell the shop's other open devices to reload the staff list.
    const touchStaff = () => admin.rpc("_touch", { p_shop: me.shop_id, topics: ["staff"] });
    const target = async () => {
      if (!b.userId) throw new HttpError(400, "Choose a staff member");
      if (b.userId === me.user_id) throw new HttpError(400, "You cannot change your own account here");
      const { data } = await admin.from("memberships").select("*").eq("user_id", b.userId).eq("shop_id", me.shop_id).maybeSingle();
      if (!data) throw new HttpError(404, "Staff member not found");
      return data as { id: string; user_id: string; status: string; login: string };
    };

    if (b.action === "add") {
      const fullName = b.fullName?.trim() ?? "";
      const login = b.login?.trim().toLowerCase() ?? "";
      if (fullName.length < 2) throw new HttpError(400, "Enter the staff member's name");
      if (!/^[a-z0-9._-]{3,40}$/.test(login)) throw new HttpError(400, "Sign-in name: 3 to 40 letters, numbers, dots or dashes");
      if (!["manager", "cashier"].includes(b.role ?? "")) throw new HttpError(400, "Choose a role");
      if ((await activeCount()) >= PLAN_USERS) throw new HttpError(400, `The Tuckshop plan allows ${PLAN_USERS} users. Disable someone first.`);
      const { data: taken } = await admin.from("memberships").select("id").eq("shop_id", me.shop_id).eq("login", login).maybeSingle();
      if (taken) throw new HttpError(400, "That sign-in name is taken");

      const password = tempPassword();
      const { data: u, error } = await admin.auth.admin.createUser({ email: staffEmail(me.shops.code, login), password, email_confirm: true, user_metadata: { full_name: fullName } });
      if (error || !u.user) throw new HttpError(400, error?.message ?? "Could not create the sign-in");
      const { error: mErr } = await admin.from("memberships").insert({
        shop_id: me.shop_id, user_id: u.user.id, full_name: fullName, login, phone: b.phone?.trim() || null, role: b.role, must_change_password: true, created_by: me.user_id,
      });
      if (mErr) {
        await admin.auth.admin.deleteUser(u.user.id);
        throw new HttpError(400, mErr.message);
      }
      await touchStaff();
      return json({ tempPassword: password });
    }

    if (b.action === "update") {
      const t = await target();
      // updated_by tells the audit log who made the change (this route uses the service role).
      const patch: Record<string, unknown> = { updated_by: me.user_id };
      if (b.role !== undefined) {
        if (!ROLES.includes(b.role)) throw new HttpError(400, "Choose a role");
        patch.role = b.role;
      }
      if (b.status !== undefined) {
        if (!["active", "disabled"].includes(b.status)) throw new HttpError(400, "Bad status");
        if (b.status === "active" && t.status !== "active" && (await activeCount()) >= PLAN_USERS)
          throw new HttpError(400, `The Tuckshop plan allows ${PLAN_USERS} users.`);
        patch.status = b.status;
        // A ban stops their session from being refreshed; Row Level Security already ignores disabled members.
        await admin.auth.admin.updateUserById(t.user_id, { ban_duration: b.status === "disabled" ? "876000h" : "none" });
      }
      const { error } = await admin.from("memberships").update(patch).eq("id", t.id);
      if (error) throw new HttpError(400, error.message);
      await touchStaff();
      return json({ ok: true });
    }

    if (b.action === "reset") {
      const t = await target();
      const password = tempPassword();
      const { error } = await admin.auth.admin.updateUserById(t.user_id, { password });
      if (error) throw new HttpError(400, error.message);
      await admin.from("memberships").update({ must_change_password: true, updated_by: me.user_id }).eq("id", t.id);
      // A reset is how a locked-out person gets back in: clear their wrong-password count.
      await admin.from("login_attempts").delete().in("login_key", [loginKey(me.shops.code, t.login), `user/${t.user_id}`]);
      return json({ tempPassword: password });
    }

    throw new HttpError(400, "Unknown action");
  });
}
