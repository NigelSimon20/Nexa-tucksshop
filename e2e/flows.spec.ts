// End-to-end walk through the main flows on the demo shop, in one browser session.
// Steps run in order and share state (the shop in the local Supabase), like a person using the app.
// Figures rely on the demo seed (src/lib/data/seed.ts), loaded fresh by e2e/global-setup.ts.

import { expect, test, type Page } from "@playwright/test";
import { ADMIN_EMAIL, adminPassword, fillSignIn, totp } from "./helpers";

test.describe.configure({ mode: "serial" });

let page: Page;
const errors: string[] = [];
const failed: string[] = [];

const signIn = (login: string) => fillSignIn(page, login);

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  // Failed requests are checked by address below, so the browser's own "Failed to load resource" line is skipped here.
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(`console: ${m.text()}`));
  page.on("response", (r) => r.status() >= 400 && failed.push(`${r.status()} ${new URL(r.url()).pathname}`));
});

test.afterAll(async () => {
  await page.close();
});

test("redirects to login and rejects a wrong password", async () => {
  await page.goto("/");
  await page.waitForURL("**/login");
  await fillSignIn(page, "chipo", "not-the-password");
  await expect(page.getByText("Sign-in name or password is incorrect")).toBeVisible();
});

test("owner signs in to a dashboard with figures", async () => {
  await signIn("chipo");
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("heading", { name: "Hello, Chipo" })).toBeVisible();
  await expect(page.locator("text=Sales >> xpath=following-sibling::div[1]").first()).toHaveText(/^US\$/);
});

test("every sidebar page renders", async () => {
  test.setTimeout(60_000); // twelve page loads
  for (const path of ["/sales", "/products", "/stock", "/buying", "/customers", "/cash", "/expenses", "/reports", "/subscription", "/staff", "/settings", "/notifications"]) {
    await page.goto(path);
    await expect(page.locator("h1").first(), path).toBeVisible();
  }
});

let saleNumber = "";
test("till: split EcoCash + cash payment gives US$2.20 change", async () => {
  await page.goto("/till");
  await page.getByRole("button", { name: /^Bread loaf/ }).click();
  await page.getByRole("button", { name: /^Bread loaf/ }).click();
  await page.getByRole("button", { name: /^Sugar 2kg/ }).click();
  await expect(page.getByRole("button", { name: /^Charge/ })).toContainText("US$4.80");
  await page.getByRole("button", { name: /^Charge/ }).click();
  const dialog = page.getByRole("dialog", { name: "Take payment" });
  await dialog.getByRole("button", { name: "EcoCash (USD)", exact: true }).click();
  await dialog.getByLabel("EcoCash (USD) amount").fill("2.00");
  await dialog.getByPlaceholder(/Transaction reference/).fill("MPTEST.0001.A11111");
  await dialog.getByRole("button", { name: "US$5.00", exact: true }).click();
  await expect(dialog.locator("text=Change >> xpath=..")).toContainText("US$2.20");
  await dialog.getByRole("button", { name: "Complete sale" }).click();
  const done = page.getByRole("dialog", { name: "Sale complete" });
  await expect(done.getByText("Give change")).toBeVisible();
  saleNumber = (await done.locator("text=/MAIN-S-\\d+/").first().innerText()).trim();
  await page.waitForTimeout(450); // BUG-18: the receipt ignores taps for its first 400 ms
  await done.getByRole("button", { name: "New sale" }).click();
});

test("the same EcoCash reference cannot be used twice", async () => {
  await page.getByRole("button", { name: /^Cola 500ml/ }).click();
  await page.getByRole("button", { name: /^Charge/ }).click();
  const dialog = page.getByRole("dialog", { name: "Take payment" });
  await dialog.getByRole("button", { name: "EcoCash (USD)", exact: true }).click();
  await dialog.getByPlaceholder(/Transaction reference/).fill("MPTEST.0001.A11111");
  await dialog.getByRole("button", { name: "Complete sale" }).click();
  await expect(dialog.getByText(/already been used/)).toBeVisible();
  await dialog.getByRole("button", { name: "Back" }).click();
});

test("ZiG cash gives ZiG change worked out in ZiG", async () => {
  await page.getByRole("button", { name: /^Charge/ }).click();
  const dialog = page.getByRole("dialog", { name: "Take payment" });
  await dialog.getByRole("button", { name: "ZiG50.00", exact: true }).click();
  // 50.00 − 0.80 × 26.75 = 28.60
  await expect(dialog.locator("text=Change >> xpath=..")).toContainText("ZiG28.60");
  await dialog.getByRole("button", { name: "Complete sale" }).click();
  const done = page.getByRole("dialog", { name: "Sale complete" });
  await expect(done.getByText("Give change")).toBeVisible();
  await page.waitForTimeout(450); // BUG-18: the receipt ignores taps for its first 400 ms
  await done.getByRole("button", { name: "New sale" }).click();
  await expect(done).toHaveCount(0);
});

test("credit sale goes on the customer's account", async () => {
  await page.getByRole("button", { name: /^Rice 2kg/ }).click();
  await page.getByRole("button", { name: "Choose (for credit)" }).click();
  await page.getByRole("dialog", { name: "Choose customer" }).getByText("Mai Ruvimbo").click();
  await page.getByRole("button", { name: /^Charge/ }).click();
  const dialog = page.getByRole("dialog", { name: "Take payment" });
  await expect(dialog.getByText(/Put on Mai Ruvimbo's account/)).toBeVisible();
  await dialog.getByRole("button", { name: "Complete sale" }).click();
  const done = page.getByRole("dialog", { name: "Sale complete" });
  await expect(done.getByText(/put on Mai Ruvimbo's account/)).toBeVisible();
  await page.waitForTimeout(450); // BUG-18: the receipt ignores taps for its first 400 ms
  await done.getByRole("button", { name: "New sale" }).click();
});

test("stock went down and the sale is in the history", async () => {
  await page.goto("/sales");
  await expect(page.getByText(saleNumber)).toBeVisible();
  await page.goto("/stock");
  await expect(page.locator("tr", { hasText: "Bread loaf" }).first()).toContainText("33 pcs");
});

test("receiving stock updates the average cost", async () => {
  await page.goto("/buying");
  await page.getByRole("button", { name: "Receive stock" }).first().click();
  const d = page.getByRole("dialog", { name: "Receive stock" });
  await d.getByRole("button", { name: "Add line" }).click();
  await d.locator("select").nth(1).selectOption({ label: "Salt 1kg" });
  await d.locator("input[inputmode=numeric]").first().fill("9");
  await d.locator("input[inputmode=decimal]").first().fill("0.55");
  await d.getByRole("button", { name: "Receive stock" }).click();
  await expect(d).toHaveCount(0); // saved before leaving the page
  await page.goto("/products");
  // (1 × 0.45 + 9 × 0.55) / 10 = 0.54
  const row = page.locator("tr", { hasText: "Salt 1kg" });
  await expect(row).toContainText("US$0.54");
  await expect(row).toContainText("10 pcs");
});

test("record an expense", async () => {
  await page.goto("/expenses");
  await page.getByRole("button", { name: "Record expense" }).click();
  const d = page.getByRole("dialog", { name: "Record expense" });
  await d.getByPlaceholder("e.g. ZESA tokens").fill("Airtime for EcoCash line");
  await d.locator("input[inputmode=decimal]").fill("1.50");
  await d.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByText("Airtime for EcoCash line")).toBeVisible();
});

test("profit and loss report renders", async () => {
  await page.goto("/reports");
  await expect(page.getByText("Net operating profit")).toBeVisible();
});

test("BUG-03: the Dashboard and the P&L show the same net profit", async () => {
  // Both default to the last 30 days.
  await page.goto("/reports");
  const onReport = (await page.locator("tr", { hasText: "Net operating profit" }).locator("td").last().innerText()).trim();
  expect(onReport).toMatch(/US\$/);
  await page.goto("/dashboard");
  const card = page.locator("div.rounded-xl", { has: page.getByText("Net operating profit", { exact: true }) });
  await expect(card.locator("div.text-2xl")).toHaveText(onReport);
});

test("BUG-05: a supplier statement closes at the balance owed", async () => {
  await page.goto("/buying");
  await page.getByRole("tab", { name: "Suppliers" }).click();
  const row = page.locator("tr", { has: page.getByText("Statement") }).first();
  const rowText = await row.innerText();
  await row.getByText("Statement").click();
  const closing = page.locator("div.rounded-xl", { has: page.getByText("Closing balance", { exact: true }) }).locator("div.text-2xl");
  await expect(closing).toHaveText(/US\$/);
  expect(rowText).toContain(await closing.innerText());
});

test("customer statement shows the credit sale", async () => {
  await page.goto("/customers");
  await page.locator("tr", { hasText: "Mai Ruvimbo" }).getByText("Statement").click();
  await expect(page.getByText("Account history")).toBeVisible();
  await expect(page.getByText(/Rice 2kg/).first()).toBeVisible();
});

test("owner sets the exchange rate", async () => {
  await page.goto("/settings");
  await page.getByPlaceholder("e.g. 26.75").fill("27.10");
  await page.getByRole("button", { name: "Set rate" }).click();
  await expect(page.getByText("1 USD = 27.1 ZiG").first()).toBeVisible();
});

test("cashier sees a limited menu", async () => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  await signIn("tatenda");
  await page.waitForURL("**/till");
  await page.goto("/sales");
  // Cashiers get the bottom bar, not the owner sidebar (nav.spec checks its four jobs).
  await expect(page.getByRole("heading", { name: "Sales" })).toBeVisible();
  await expect(page.locator("aside nav")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Reports/ })).toHaveCount(0);
});

test("BUG-11: a cashier who types /settings gets Not allowed (HTTP 403)", async () => {
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(403);
  await expect(page.getByRole("heading", { name: "Not allowed" })).toBeVisible();
  await expect(page.getByPlaceholder("e.g. 26.75")).toHaveCount(0);
});

test("admin console: password, then a two-factor code, then confirm a subscription payment", async () => {
  await page.context().clearCookies();
  await page.goto("/console/login");
  await page.getByLabel("Email").fill(ADMIN_EMAIL);
  await page.getByLabel("Password").fill(adminPassword());
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Set up two-factor codes" })).toBeVisible();
  const secret = (await page.locator(".font-mono").innerText()).trim();
  await page.getByLabel("6-digit code").fill(totp(secret));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/console");
  const row = page.locator("tr", { hasText: "MP261215.0912.C48213" }).filter({ hasText: "E2E test shop" });
  await row.getByRole("button", { name: "Confirm" }).click();
  // BUG-29: a dialog repeats the shop, amount and reference before anything changes.
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("MP261215.0912.C48213")).toBeVisible();
  await expect(dialog.getByText("E2E test shop")).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm payment" }).click();
  await expect(row.getByText("confirmed")).toBeVisible();
  await expect(row.getByText("E2E admin")).toBeVisible();
  // BUG-30: who decided and when, shown on the row.
  await expect(row.getByText(/E2E admin, \d{1,2} \w{3}/)).toBeVisible();

  // BUG-31: pending payments first, then newest first; and usable on a phone (no sideways scroll of the page).
  const dates = await page.locator("tbody tr").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.at ?? ""));
  const statuses = await page.locator("tbody tr").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.status ?? ""));
  const pendingCount = statuses.filter((s) => s === "pending").length;
  expect(statuses.slice(0, pendingCount).every((s) => s === "pending")).toBe(true);
  const rest = dates.slice(pendingCount);
  expect(rest).toEqual([...rest].sort().reverse());
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("phone layout: dashboard and till cart", async () => {
  await page.context().clearCookies();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await signIn("chipo");
  await page.waitForURL("**/dashboard");
  await page.goto("/till");
  await page.getByRole("button", { name: /^Eggs/ }).click();
  await page.getByRole("button", { name: /View sale/ }).click();
});

test("no browser errors during the walk", () => {
  expect(errors).toEqual([]);
  // Only the refusals the walk asks for: the wrong password, the reused EcoCash reference, the cashier on /settings.
  expect([...new Set(failed)].sort()).toEqual(["400 /rest/v1/rpc/complete_sale", "401 /api/auth/sign-in", "403 /settings"]);
});
