// Import a pilot shop's data from the browser-only build into Supabase.
//
// 1. On the shop's device, open the old app, then the browser console, and run:
//      copy(localStorage.getItem("nexa-demo-db"))
//    Paste into a file, e.g. mai-chipo.json.
// 2. npm run import:shop -- mai-chipo.json --code mai-chipo [--name "Mai Chipo's Tuckshop"]
//
// Every user gets a temporary password (printed once) and must choose their own at first sign-in.

import { readFileSync } from "node:fs";
import type { DB } from "../src/lib/types";
import { importShopDb } from "../src/lib/server/import";
import { adminClient, arg, loadEnv, tempPassword } from "./lib.mts";

loadEnv();
const file = process.argv[2];
const code = arg("--code");
if (!file || !code) throw new Error('Usage: npm run import:shop -- <file.json> --code <shop-code> [--name "Shop name"]');

const db = JSON.parse(readFileSync(file, "utf8")) as DB;
if (!db.shop || !Array.isArray(db.users) || !Array.isArray(db.sales)) throw new Error(`${file} does not look like a nexa-demo-db export`);

const passwords = new Map(db.users.map((u) => [u.login, tempPassword()]));
const r = await importShopDb(adminClient(), db, { code, name: arg("--name"), passwordFor: (l) => passwords.get(l)!, mustChangePassword: true });

console.log(`Imported "${db.shop.name}" as shop code "${code}": ${db.products.length} products, ${db.sales.length} sales, ${db.customers.length} customers.`);
console.log("Temporary passwords (shown once):");
for (const u of r.users) console.log(`  ${u.login} (${u.role}): ${passwords.get(u.login)}`);
