// End-to-end walk through the main flows on the demo data, in one browser session.
// Steps run in order and share state (the browser's localStorage), like a person using the app.
// Figures rely on the demo seed (src/lib/data/seed.ts).

import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

let page: Page;
const errors: string[] = [];
const DEMO_PASSWORD = "demo1234"; // the demo seed's password; removed from production builds in Phase 1

async function signIn(login: string) {
  await page.fill("input[autocomplete=username]", login);
  await page.fill("input[type=password]", DEMO_PASSWORD);
  await page.click("button[type=submit]");
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
});

test.afterAll(async () => {
  await page.close();
});

test("redirects to login and rejects a wrong password", async () => {
  await page.goto("/");
  await page.waitForURL("**/login");
  await page.fill("input[autocomplete=username]", "chipo");
  await page.fill("input[type=password]", "nope");
  await page.click("button[type=submit]");
  await expect(page.getByText("Wrong sign-in name or password")).toBeVisible();
});

test("owner signs in to a dashboard with figures", async () => {
  await signIn("chipo");
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("heading", { name: "Hello, Chipo" })).toBeVisible();
  await expect(page.locator("text=Sales >> xpath=following-sibling::div[1]").first()).toHaveText(/^US\$/);
});

test("every sidebar page renders", async () => {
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
  await page.getByRole("dialog", { name: "Sale complete" }).getByRole("button", { name: "New sale" }).click();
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
  const nav = page.locator("aside nav");
  await expect(nav).not.toContainText("Settings");
  await expect(nav).not.toContainText("Reports");
});

test("today (BUG-11): a cashier who types /settings gets the page", async () => {
  await page.goto("/settings");
  await expect(page.getByPlaceholder("e.g. 26.75")).toBeVisible();
});

test("admin console confirms a subscription payment", async () => {
  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn("admin");
  await page.waitForURL("**/console");
  const row = page.locator("tr", { hasText: "MP261215.0912.C48213" });
  await row.getByRole("button", { name: "Confirm" }).click();
  await expect(row.getByText("confirmed")).toBeVisible();
});

test("phone layout: dashboard and till cart", async () => {
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn("chipo");
  await page.waitForURL("**/dashboard");
  await page.goto("/till");
  await page.getByRole("button", { name: /^Eggs/ }).click();
  await page.getByRole("button", { name: /View sale/ }).click();
});

test("no browser errors during the walk", () => {
  expect(errors).toEqual([]);
});
