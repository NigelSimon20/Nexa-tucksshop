// Shared data (BUG-13): two devices see the same shop, and a sale made with no connection is kept
// and uploaded later.

import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a sale on one device appears on another without reloading", async ({ browser }) => {
  const owner = await (await browser.newContext()).newPage();
  const till = await (await browser.newContext()).newPage();
  await signIn(owner, "chipo");
  await signIn(till, "tatenda");
  await owner.goto("/sales");
  await till.goto("/till");

  await till.getByRole("button", { name: /^Cola 500ml/ }).click();
  await till.getByRole("button", { name: /^Charge/ }).click();
  const pay = till.getByRole("dialog", { name: "Take payment" });
  await pay.getByRole("button", { name: "Cash (USD)", exact: true }).click();
  await pay.getByRole("button", { name: "Complete sale" }).click();
  const done = till.getByRole("dialog", { name: "Sale complete" });
  const number = (await done.locator("text=/MAIN-S-\\d+/").first().innerText()).trim();

  await expect(owner.getByText(number)).toBeVisible({ timeout: 10_000 });
  await owner.context().close();
  await till.context().close();
});

test("a sale made offline waits in the outbox and uploads when the connection returns", async ({ page, context }) => {
  await signIn(page, "tatenda");
  const salesCount = async () => {
    await page.goto("/sales");
    return Number((await page.getByText(/^\d+ sales? ·/).innerText()).match(/^(\d+)/)![1]);
  };
  const before = await salesCount();
  await page.goto("/till");
  const badge = page.locator("header [role=status]");
  await expect(badge).toContainText("All saved");

  await context.setOffline(true);
  await page.getByRole("button", { name: /^Cola 500ml/ }).click();
  await page.getByRole("button", { name: /^Charge/ }).click();
  const pay = page.getByRole("dialog", { name: "Take payment" });
  await pay.getByRole("button", { name: "Cash (USD)", exact: true }).click();
  await pay.getByRole("button", { name: "Complete sale" }).click();
  const done = page.getByRole("dialog", { name: "Sale complete" });
  await expect(done.getByText(/not uploaded yet/i).first()).toBeVisible();
  await page.waitForTimeout(450); // BUG-18: the receipt ignores taps for its first 400 ms
  await done.getByRole("button", { name: "New sale" }).click();
  await expect(badge).toContainText("Offline · 1 sale waiting to upload");

  await context.setOffline(false);
  await expect(badge).toContainText("All saved", { timeout: 15_000 });

  // Uploaded exactly once.
  expect(await salesCount()).toBe(before + 1);
});
