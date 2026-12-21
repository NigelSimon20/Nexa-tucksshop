// Phase 5 navigation: the owner's sidebar in five groups, the cashier's bottom bar, the status strip.

import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("the owner's sidebar has the five groups, in order", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/dashboard");
  const main = page.getByRole("navigation", { name: "Main" });
  for (const label of ["Till", "Sales and receipts", "Held sales", "Returns", "Products", "Receive goods", "Adjust and count", "Suppliers", "Cash and shifts", "Expenses", "Customer credit", "Supplier ledger", "Dashboard", "Profit and loss", "Stock value", "Audit log", "Exports", "Shop", "Staff and roles", "ZiG rate", "Payment methods", "Subscription"])
    await expect(main.getByRole("link", { name: label, exact: true })).toBeVisible();
  await expect(main.getByText(/^(Sell|Stock|Money|Reports|Settings)$/)).toHaveText(["Sell", "Stock", "Money", "Reports", "Settings"]);

  await main.getByRole("link", { name: "Stock value" }).click();
  await expect(page.getByRole("heading", { name: "Stock valuation" })).toBeVisible();
  await main.getByRole("link", { name: "Profit and loss" }).click();
  await expect(page.getByRole("heading", { name: "Profit and loss" })).toBeVisible();
});

test("the status strip shows the shop, the rate and who set it, the shift and the sync state", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/dashboard");
  const strip = page.getByRole("status", { name: "Shop status" });
  await expect(strip).toContainText("1 USD = ZiG");
  await expect(strip).toContainText(/by \w+/);
  await expect(strip).toContainText(/Shift open since|No shift open/);
  await expect(strip).toContainText("All saved");
});

test("a cashier gets the bottom bar with their four jobs and no owner sidebar", async ({ page }) => {
  await signIn(page, "tatenda");
  await page.goto("/sales?period=today");
  const bar = page.getByRole("navigation", { name: "Quick" });
  await expect(bar.getByRole("link")).toHaveText(["Till", "My sales today", "Take debt payment", "My shift"]);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
});
