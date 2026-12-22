// Round 2, Phase 5.3: the owner resets a cashier's password; the cashier must choose a new one.
// Ends with tatenda back on the usual e2e password so later specs still sign in.

import { expect, test } from "@playwright/test";
import { fillSignIn, password, signIn } from "./helpers";

test("an owner reset lifts a lockout, forces a new password, and the old one stops working", async ({ browser }) => {
  // 1. Tatenda is locked out after five wrong passwords.
  const cashier = await (await browser.newContext()).newPage();
  await cashier.goto("/login");
  for (let i = 0; i < 5; i++) await fillSignIn(cashier, "tatenda", "wrong-password");
  await expect(cashier.getByText(/Too many wrong passwords/)).toBeVisible();

  // 2. The owner gives a temporary password (shown once).
  const owner = await (await browser.newContext()).newPage();
  await signIn(owner, "chipo");
  await owner.goto("/staff");
  owner.on("dialog", (d) => void d.accept());
  const reset = owner.waitForResponse((r) => r.url().endsWith("/api/staff"));
  await owner.getByRole("row").filter({ hasText: "tatenda" }).getByRole("button", { name: "Reset password" }).click();
  expect((await reset).status(), await (await reset).text()).toBe(200);
  const box = owner.getByText(/Temporary password: /);
  await expect(box).toBeVisible();
  const temp = (await box.innerText()).match(/Temporary password: (\S+)/)![1];

  // 3. The reset lifted the lock: the temporary password signs in, straight to Change password.
  await cashier.goto("/login");
  await fillSignIn(cashier, "tatenda", temp);
  await cashier.waitForURL(/\/change-password/);
  // Any other page sends them back until they change it.
  await cashier.goto("/till");
  await expect(cashier).toHaveURL(/\/change-password/);

  await cashier.locator("input[autocomplete=current-password]").fill("not-it");
  await cashier.locator("input[autocomplete=new-password]").nth(0).fill(password());
  await cashier.locator("input[autocomplete=new-password]").nth(1).fill(password());
  await cashier.getByRole("button", { name: "Change password" }).click();
  await expect(cashier.getByText("The current password is incorrect")).toBeVisible();

  await cashier.locator("input[autocomplete=current-password]").fill(temp);
  await cashier.getByRole("button", { name: "Change password" }).click();
  await expect(cashier.getByRole("heading", { name: "Password changed" })).toBeVisible();
  await cashier.getByRole("link", { name: "Continue" }).click();
  await cashier.waitForURL((u) => !u.pathname.startsWith("/change-password"));
  await cashier.goto("/till");
  await expect(cashier).toHaveURL(/\/till/);

  // 4. The temporary password no longer works; the new one does.
  const again = await (await browser.newContext()).newPage();
  await again.goto("/login");
  await fillSignIn(again, "tatenda", temp);
  await expect(again.getByText("Sign-in name or password is incorrect")).toBeVisible();
  await fillSignIn(again, "tatenda", password());
  await again.waitForURL((u) => !u.pathname.startsWith("/login"));
});
