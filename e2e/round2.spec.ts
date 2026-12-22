// Round 2 (retest of 22 Dec 2026): the fixes that are about screens rather than figures.
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("RT-06: saving a shift count doesn't pop up an Open shift dialog", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/cash");
  await page.getByRole("button", { name: "Open shift" }).click();
  const open = page.getByRole("dialog");
  await open.getByLabel("Float USD").fill("10");
  await open.getByRole("button", { name: "Open shift" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Close my shift" }).click();
  const close = page.getByRole("dialog");
  await close.getByLabel("Counted USD").fill("10");
  await close.getByRole("button", { name: "Save my count" }).click();
  // The count matched, so the dialog closes; before the fix it turned into "Open shift".
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(1000); // the shifts reload after the count
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open shift" })).toBeVisible();
});

test("RT-08: every till filter has a visible label and an accessible name", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/till");
  const chips = page.locator("button[aria-pressed][aria-label^='Show ']");
  await expect(chips.first()).toBeVisible();
  for (const chip of await chips.all()) {
    expect((await chip.innerText()).trim()).not.toBe("");
    expect(await chip.getAttribute("aria-label")).toMatch(/^Show \S/);
  }
});

test("RT-09: on a phone the till header keeps the shop name; shift and held sales are in a menu", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await signIn(page, "chipo");
  await page.goto("/till");
  await expect(page.locator("header .truncate .font-semibold")).toHaveText("E2E test shop");
  // Not cut off ("Sih Ma…" in the retest).
  expect(await page.locator("header .truncate").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(page.getByRole("button", { name: "Held sales" })).toBeHidden();
  await page.getByRole("button", { name: /^Till menu/ }).click();
  await expect(page.getByRole("menuitem", { name: /Held sales/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /shift/ })).toBeVisible();
});
