// Round 2, Phase 6: product improvements, on screen. Leaves the e2e shop's data as it found it.
import { expect, test, type Page } from "@playwright/test";
import { SHOP, signIn } from "./helpers";

async function sell(page: Page, product: RegExp) {
  await page.goto("/till");
  await page.getByRole("button", { name: product }).click();
  await page.getByRole("button", { name: /^Charge/ }).click();
  const pay = page.getByRole("dialog", { name: "Take payment" });
  await pay.getByRole("button", { name: "US$5.00", exact: true }).click();
  await pay.getByRole("button", { name: "Complete sale" }).click();
  return page.getByRole("dialog", { name: "Sale complete" });
}

test("6.1 training mode: banner on every screen, TRAINING on the receipt, Start fresh needs the shop code", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/settings");
  const training = page.getByRole("checkbox", { name: /Training mode/ });
  await training.check();
  await expect(page.getByRole("note", { name: "Training mode" })).toBeVisible();

  const done = await sell(page, /^Cola 500ml/);
  await expect(done.getByText("*** TRAINING – NOT A RECEIPT ***")).toBeVisible();
  await expect(page.getByRole("note", { name: "Training mode" })).toBeVisible();
  await page.waitForTimeout(450);
  await done.getByRole("button", { name: "New sale" }).click();

  await page.goto("/settings");
  await page.getByRole("button", { name: "Start fresh…" }).click();
  const dialog = page.getByRole("dialog", { name: "Start fresh?" });
  const go = dialog.getByRole("button", { name: "Remove the practice" });
  await dialog.getByLabel(/Type the shop code/).fill("not-the-code");
  await expect(go).toBeDisabled();
  await dialog.getByLabel(/Type the shop code/).fill(SHOP.toUpperCase());
  await expect(go).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("checkbox", { name: /Training mode/ }).uncheck();
  await expect(page.getByRole("note", { name: "Training mode" })).toHaveCount(0);
});
