// After the browser tests: remove the "e2e" shop and the console admin made for the run, so a run
// against a hosted Supabase leaves nothing behind.

import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { deleteShop } from "../src/lib/server/import";
import { E2E_ADMIN_EMAIL, E2E_SHOP } from "./global-setup";

export default async function globalTeardown() {
  for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  await deleteShop(admin, E2E_SHOP);
  const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const u = list?.users.find((x) => x.email === E2E_ADMIN_EMAIL);
  if (u) await admin.auth.admin.deleteUser(u.id);
}
