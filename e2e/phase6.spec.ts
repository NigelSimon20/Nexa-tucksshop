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

test("6.2 drawer limit warns on the till; a shift difference offers a WhatsApp message to the owner", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/settings");
  await page.getByLabel("Drawer limit USD").fill("1.00");
  await page.getByLabel("Owner's WhatsApp number").fill("0772 000 111");
  await page.getByRole("checkbox", { name: /WhatsApp me when a shift closes/ }).check();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // Open a shift with a US$10 float: over the US$1 limit.
  await page.goto("/cash");
  await page.getByRole("button", { name: "Open shift" }).click();
  await page.getByRole("dialog").getByLabel("Float USD").fill("10");
  await page.getByRole("dialog").getByRole("button", { name: "Open shift" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/till");
  await expect(page.getByRole("alert").filter({ hasText: "Drawer over limit: US$10.00 (limit US$1.00)" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Make a cash drop" })).toHaveAttribute("href", "/cash");

  // Close it US$2 short.
  await page.goto("/cash");
  await page.getByRole("button", { name: "Close my shift" }).click();
  await page.getByRole("dialog").getByLabel("Counted USD").fill("8");
  await page.getByRole("dialog").getByRole("button", { name: "Save my count" }).click();
  await page.getByRole("dialog").getByLabel("Why is it different?").fill("Gave too much change");
  await page.getByRole("dialog").getByRole("button", { name: "Send for approval" }).click();
  const wa = page.getByRole("link", { name: "Tell the owner on WhatsApp" });
  await expect(wa).toHaveAttribute("href", /^https:\/\/wa\.me\/263772000111\?text=.*Short%20US%242\.00.*Gave%20too%20much%20change/);
  await page.getByRole("button", { name: "Done" }).click();

  // Put the settings back.
  await page.goto("/settings");
  await page.getByLabel("Drawer limit USD").fill("");
  await page.getByRole("checkbox", { name: /WhatsApp me when a shift closes/ }).uncheck();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});
