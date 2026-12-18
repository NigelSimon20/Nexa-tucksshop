// Before the browser tests: build a fresh copy of the demo shop (src/lib/data/seed.ts) in the local
// Supabase under the code "e2e", and a fresh Infinity Nexa console admin. Passwords are made up
// for each run and handed to the tests through environment variables, so none is written down.

import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { createSeed } from "../src/lib/data/seed";
import { deleteShop, importShopDb } from "../src/lib/server/import";

export const E2E_SHOP = "e2e";
export const E2E_ADMIN_EMAIL = "e2e-admin@nexa.test";

const randomPassword = () => `e2e-${crypto.randomUUID()}`;

export default async function globalSetup() {
  for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Browser tests need a running Supabase: set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see README)");
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const password = randomPassword();
  await deleteShop(admin, E2E_SHOP);
  await importShopDb(admin, createSeed(), { code: E2E_SHOP, name: "E2E test shop", isDemo: true, passwordFor: () => password });
  await admin.from("login_attempts").delete().like("login_key", `${E2E_SHOP}/%`);

  // A new console admin each run, so the authenticator is set up from scratch and the test knows its key.
  const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const old = list?.users.find((u) => u.email === E2E_ADMIN_EMAIL);
  if (old) await admin.auth.admin.deleteUser(old.id);
  const adminPassword = randomPassword();
  const { data: u, error } = await admin.auth.admin.createUser({ email: E2E_ADMIN_EMAIL, password: adminPassword, email_confirm: true });
  if (error || !u.user) throw error ?? new Error("createUser failed");
  await admin.from("platform_admins").insert({ user_id: u.user.id, full_name: "E2E admin" });
  await admin.from("login_attempts").delete().eq("login_key", `platform/${E2E_ADMIN_EMAIL}`);

  process.env.E2E_PASSWORD = password;
  process.env.E2E_ADMIN_PASSWORD = adminPassword;
}
