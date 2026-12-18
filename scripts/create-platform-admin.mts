// Add an Infinity Nexa platform admin (console user).
//
//   npm run create:admin -- --email admin@example.com --name "Console admin"
//
// Prints a temporary password. At first sign-in at /console/login they set up two-factor codes.

import { adminClient, arg, ensurePlatformAdmin, loadEnv, tempPassword } from "./lib.mts";

loadEnv();
const email = arg("--email");
if (!email) throw new Error('Usage: npm run create:admin -- --email <email> --name "<name>"');
const password = arg("--password") ?? tempPassword();
await ensurePlatformAdmin(adminClient(), email, arg("--name") ?? email, password);
console.log(`Platform admin ${email} is ready.${arg("--password") ? "" : ` Temporary password: ${password}`}`);
