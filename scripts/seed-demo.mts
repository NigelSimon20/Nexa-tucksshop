// Create (or recreate) the demo shop from src/lib/data/seed.ts, and optionally an Infinity Nexa
// platform admin. Reads .env.local.
//
//   npm run seed:demo
//
// Needs: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_PASSWORD
// Optional: NEXT_PUBLIC_DEMO_SHOP (default "demo"), PLATFORM_ADMIN_EMAIL + PLATFORM_ADMIN_PASSWORD

import { createSeed } from "../src/lib/data/seed";
import { deleteShop, importShopDb } from "../src/lib/server/import";
import { adminClient, ensurePlatformAdmin, loadEnv } from "./lib.mts";

loadEnv();
const code = process.env.NEXT_PUBLIC_DEMO_SHOP || "demo";
const password = process.env.DEMO_PASSWORD;
if (!password || password.length < 8) throw new Error("Set DEMO_PASSWORD (at least 8 characters) in .env.local");

const admin = adminClient();
await deleteShop(admin, code);
const r = await importShopDb(admin, createSeed(), { code, isDemo: true, passwordFor: () => password });
console.log(`Demo shop "${code}" created with users: ${r.users.map((u) => `${u.login} (${u.role})`).join(", ")}`);

if (process.env.PLATFORM_ADMIN_EMAIL && process.env.PLATFORM_ADMIN_PASSWORD) {
  await ensurePlatformAdmin(admin, process.env.PLATFORM_ADMIN_EMAIL, process.env.PLATFORM_ADMIN_NAME || "Infinity Nexa admin", process.env.PLATFORM_ADMIN_PASSWORD);
  console.log(`Platform admin ${process.env.PLATFORM_ADMIN_EMAIL} is ready. They set up two-factor codes at /console/login.`);
}
