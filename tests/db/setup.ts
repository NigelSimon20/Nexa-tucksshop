import { existsSync } from "node:fs";

for (const f of [".env.test.local", ".env.local"]) if (existsSync(f)) process.loadEnvFile(f);

for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"])
  if (!process.env[k]) throw new Error(`${k} is not set. Start Supabase (npx supabase start) and put its keys in .env.local.`);
