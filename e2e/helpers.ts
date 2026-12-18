import { createHmac } from "node:crypto";
import type { Page } from "@playwright/test";

export const SHOP = "e2e";
export const ADMIN_EMAIL = "e2e-admin@nexa.test";
export const password = () => process.env.E2E_PASSWORD!;
export const adminPassword = () => process.env.E2E_ADMIN_PASSWORD!;

/** Fill the shop sign-in form (the page must be on /login). */
export async function fillSignIn(page: Page, login: string, pw = password(), shop = SHOP) {
  await page.fill("input[autocomplete=organization]", shop);
  await page.fill("input[autocomplete=username]", login);
  await page.fill("input[type=password]", pw);
  await page.click("button[type=submit]");
}

export async function signIn(page: Page, login: string) {
  await page.goto("/login");
  await fillSignIn(page, login);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** The current 6-digit code for a base32 TOTP key (RFC 6238, 30-second steps, SHA-1). */
export function totp(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
