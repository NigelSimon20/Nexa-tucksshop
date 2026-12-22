// Phase 4: dark mode. The theme applies before the first paint, switches every screen at once,
// survives a reload and follows the user to another device; receipts stay black on white; and text
// contrast is at least 4.5:1 (3:1 for large text) on the main pages in both themes.

import { expect, test, type Page } from "@playwright/test";
import { contrastFailures } from "./contrast";
import { signIn } from "./helpers";

const PAGES = ["/dashboard", "/till", "/sales", "/products", "/cash", "/reports", "/settings", "/customers", "/stock", "/notifications"];

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[aria-label=Loading]")).toHaveCount(0);
}

for (const theme of ["light", "dark"] as const) {
  test(`text contrast is at least 4.5:1 on the main pages (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("nexa-theme", t), theme);
    await signIn(page, "chipo");
    const failures: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await settle(page);
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      for (const f of await contrastFailures(page)) failures.push(`${path}: "${f.text}" ${f.ratio}:1 (needs ${f.need}) ${f.fg} on ${f.bg} — ${f.where}`);
    }
    // The payment dialog, whose red error line must stay readable.
    await page.goto("/till");
    await settle(page);
    await page.getByRole("button", { name: /^Eggs/ }).click();
    await page.getByRole("button", { name: /^Charge/ }).click();
    const pay = page.getByRole("dialog", { name: "Take payment" });
    await pay.getByRole("button", { name: "EcoCash (USD)", exact: true }).click();
    await pay.getByRole("button", { name: "Complete sale" }).click(); // no reference: an error
    await expect(pay.getByRole("alert")).toBeVisible();
    for (const f of await contrastFailures(page)) failures.push(`payment: "${f.text}" ${f.ratio}:1 (needs ${f.need}) ${f.fg} on ${f.bg} — ${f.where}`);
    expect([...new Set(failures)]).toEqual([]);
  });
}

test("the contrast check itself catches low contrast and passes good contrast", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => {
    document.body.innerHTML = `<div style="background:#888"><p id="bad" style="color:#777">Grey on grey</p></div>
      <div style="background:oklch(20% 0.03 260)"><p style="color:oklch(95% 0.01 260)">Light on dark</p></div>
      <p style="color:#999;font-size:30px;font-weight:700">Big</p>`;
  });
  const f = await contrastFailures(page);
  expect(f.map((x) => x.text)).toEqual(["Grey on grey", "Big"]);
  expect(f[1]!.need).toBe(3);
});

test("the theme is set before the first paint", async ({ page }) => {
  const res = await page.request.get("/login");
  const html = await res.text();
  const head = html.slice(0, html.indexOf("</head>"));
  expect(head).toContain('localStorage.getItem("nexa-theme")');
  await page.addInitScript(() => localStorage.setItem("nexa-theme", "dark"));
  // The attribute is there when the page's own scripts start, before React draws anything.
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => ((window as unknown as { themeAtLoad: string }).themeAtLoad = document.documentElement.dataset.theme ?? "")));
  await page.goto("/login");
  expect(await page.evaluate(() => (window as unknown as { themeAtLoad: string }).themeAtLoad)).toBe("dark");
});

test("Match my phone follows the phone's setting", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/login");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
});

test("the quick toggle switches at once, survives a reload, and follows the user to another device", async ({ page, browser }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page, "chipo");
  await page.goto("/settings");
  await settle(page);
  // Settings → Appearance
  await page.getByRole("tab", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  // Wait for the account to be updated before reloading.
  await Promise.all([page.waitForResponse((r) => r.url().includes("/rpc/set_theme") && (r.request().postData() ?? "").includes("dark")), page.getByRole("button", { name: "Dark mode" }).first().click()]);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("tab", { name: "Dark" })).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // Another device: a fresh browser with nothing saved, a light phone, the same account.
  const other = await (await browser.newContext({ colorScheme: "light" })).newPage();
  await signIn(other, "chipo");
  await expect(other.locator("html")).toHaveAttribute("data-theme", "dark", { timeout: 10_000 });
  await other.context().close();

  // Back to the default for the other tests.
  await page.getByRole("tab", { name: "Match my phone" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("a receipt printed from dark mode is black on white", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("nexa-theme", "dark"));
  await signIn(page, "chipo");
  await page.goto("/sales");
  await settle(page);
  await page.locator("a[href^='/sales/']").first().click();
  const receipt = page.locator("#receipt");
  await expect(receipt).toBeVisible();
  const colours = () => receipt.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(await colours()).toEqual(["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
  await page.emulateMedia({ media: "print" });
  expect(await colours()).toEqual(["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(248, 250, 252)");
});
