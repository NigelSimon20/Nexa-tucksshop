// Sign-in and role checks (BUG-11, BUG-12/21).

import { expect, test } from "@playwright/test";
import { fillSignIn, signIn } from "./helpers";

test("a wrong password and an unknown name give the same message", async ({ page }) => {
  await page.goto("/login");
  await fillSignIn(page, "chipo", "not-the-password");
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toHaveText("Sign-in name or password is incorrect");
  await fillSignIn(page, "nobody-here", "not-the-password");
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toHaveText("Sign-in name or password is incorrect");
});

test("five wrong passwords lock the sign-in name for 15 minutes", async ({ page }) => {
  const name = `locktest-${Date.now()}`;
  await page.goto("/login");
  for (let i = 0; i < 4; i++) {
    await fillSignIn(page, name, "wrong-password");
    await expect(page.getByText("Sign-in name or password is incorrect")).toBeVisible();
  }
  await fillSignIn(page, name, "wrong-password");
  await expect(page.getByText(/Too many wrong passwords\. Try again in 15 minutes/)).toBeVisible();
});

test("there is no built-in admin shortcut", async ({ page }) => {
  await page.goto("/login");
  await fillSignIn(page, "admin", "rudo");
  await expect(page.getByText("Sign-in name or password is incorrect")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("a cashier is refused every owner and manager page with HTTP 403", async ({ page }) => {
  await signIn(page, "tatenda");
  for (const path of ["/dashboard", "/today", "/products", "/stock", "/buying", "/expenses", "/reports", "/audit", "/subscription", "/staff", "/settings", "/console"]) {
    const res = await page.goto(path);
    if (path === "/console") {
      // Not a platform admin: sent to the console's own sign-in.
      await expect(page, path).toHaveURL(/\/console\/login/);
      continue;
    }
    expect(res?.status(), path).toBe(403);
    await expect(page.getByRole("heading", { name: "Not allowed" }), path).toBeVisible();
  }
  for (const path of ["/till", "/sales", "/customers", "/cash", "/notifications"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
  }
});

test("editing the browser's storage or cookies cannot change who is signed in", async ({ page, context }) => {
  await signIn(page, "tatenda");
  // What the old demo build trusted: a session object in localStorage.
  await page.evaluate(() => localStorage.setItem("nexa-demo-session", JSON.stringify({ userId: "u-chipo", role: "owner" })));
  expect((await page.goto("/settings"))?.status()).toBe(403);

  // The session cookie holds a signed token: altering it signs the user out instead of granting more.
  const cookies = await context.cookies();
  const auth = cookies.filter((c) => c.name.includes("auth-token"));
  expect(auth.length).toBeGreaterThan(0);
  await context.addCookies(auth.map((c) => ({ ...c, value: c.value.replace(/.{12}$/, "AAAAAAAAAAAA") })));
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login/);
});
