// Round 2, Phase 6: product improvements, on screen. Leaves the e2e shop's data as it found it.
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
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

test("6.3 a product sold by weight asks how much; the bulk price shows from the pack size", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/products");
  await page.getByRole("button", { name: "Add product" }).click();
  let form = page.getByRole("dialog", { name: "Add product" });
  await form.getByLabel("Name").fill("Sugar loose");
  await form.getByRole("checkbox", { name: /Sold by weight or length/ }).check();
  await expect(form.getByLabel(/^Unit/)).toHaveValue("kg");
  await form.getByLabel("Selling price (USD)").fill("1.33");
  await form.getByLabel("Cost price (USD)").fill("1.00");
  await form.getByLabel(/^Opening stock/).fill("10.5");
  await form.getByRole("button", { name: "Save product" }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole("button", { name: "Add product" }).click();
  form = page.getByRole("dialog", { name: "Add product" });
  await form.getByLabel("Name").fill("Freezit 6-pack test");
  await form.getByLabel("Selling price (USD)").fill("0.50");
  await form.getByLabel("Cost price (USD)").fill("0.30");
  await form.getByLabel(/^Pack size/).fill("6");
  await form.getByLabel(/^Bulk price each/).fill("0.45");
  await form.getByLabel(/^Opening stock/).fill("12");
  await form.getByRole("button", { name: "Save product" }).click();
  await expect(form).toHaveCount(0);

  await page.goto("/till");
  await page.getByPlaceholder("Scan barcode or type product name").fill("Sugar loose");
  await page.getByRole("button", { name: /^Sugar loose/ }).click();
  const weigh = page.getByRole("dialog", { name: "How much Sugar loose?" });
  await weigh.getByLabel("Quantity in kg").fill("0.75");
  await expect(weigh.getByText("US$1.00")).toBeVisible(); // 0.75 × 1.33 = 0.9975 → 1.00
  await weigh.getByRole("button", { name: "Add to sale" }).click();
  await expect(page.getByLabel("Sugar loose quantity").first()).toHaveValue("0.75");

  await page.getByPlaceholder("Scan barcode or type product name").fill("Freezit");
  await page.getByRole("button", { name: /^Freezit 6-pack test/ }).click();
  await expect(page.getByText("6 or more: US$0.45 each").first()).toBeVisible();
  await page.getByLabel("Freezit 6-pack test quantity").first().fill("6");
  await expect(page.getByText("US$0.45 each").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Charge/ })).toContainText("US$3.70"); // 1.00 + 6 × 0.45
  await page.getByRole("button", { name: /^Charge/ }).click();
  const pay = page.getByRole("dialog", { name: "Take payment" });
  await pay.getByRole("button", { name: "US$5.00", exact: true }).click();
  await pay.getByRole("button", { name: "Complete sale" }).click();
  const done = page.getByRole("dialog", { name: "Sale complete" });
  await expect(done.getByText("US$1.30").first()).toBeVisible(); // change
  await expect(done.getByText("0.75 × US$1.33")).toBeVisible();
  await expect(done.getByText("6 × US$0.45")).toBeVisible();
  await page.waitForTimeout(450);
  await done.getByRole("button", { name: "New sale" }).click();
});

test("6.4 an expiry date on goods received shows on the stock page and as 'sell first' on the till", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/buying");
  await page.getByRole("button", { name: "Receive stock" }).first().click();
  const d = page.getByRole("dialog", { name: "Receive stock" });
  await d.getByRole("button", { name: "Add line" }).click();
  await d.getByLabel("Line 1 product").selectOption({ label: "Salt 1kg" });
  await d.getByLabel("Line 1 quantity").fill("4");
  await d.getByLabel("Line 1 unit cost (USD)").fill("0.45");
  const inThreeDays = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Harare" });
  await d.getByLabel("Line 1 expiry date").fill(inThreeDays);
  await d.getByRole("button", { name: "Receive stock" }).click();
  await expect(d).toHaveCount(0);

  const [, m, day] = inThreeDays.split("-").map(Number);
  const words = `expires ${day} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m! - 1]}`;
  await page.goto("/stock");
  const card = page.locator("section", { has: page.getByRole("heading", { name: "Expiring in 7 days" }) });
  await expect(card.locator("tr", { hasText: "Salt 1kg" })).toContainText(words);

  await page.goto("/till");
  await expect(page.getByRole("button", { name: /^Salt 1kg/ })).toContainText(`Sell first · ${words}`);
});

test("6.5 customers who owe get a WhatsApp reminder; the overdue list opens from the weekly link", async ({ page }) => {
  await signIn(page, "chipo");
  await page.goto("/customers");
  const row = page.locator("tr", { hasText: "Mai Ruvimbo" });
  await expect(row.getByRole("link", { name: "Remind Mai Ruvimbo on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/263\d+\?text=Hello%20Mai%20Ruvimbo.*owing/);
  await expect(row).toContainText(/\d+ days?/);

  await page.goto("/customers?overdue=1");
  await expect(page.getByRole("checkbox", { name: "Owing for more than 30 days" })).toBeChecked();

  await page.goto("/settings");
  await page.getByLabel(/^Block new credit after/).fill("45");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/^Block new credit after/)).toHaveValue("45");
  await page.getByLabel(/^Block new credit after/).fill("");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

test("6.6 sidebar pages load only when about to be used; an offline banner; WhatsApp-only receipts", async ({ page, context }) => {
  await signIn(page, "chipo");
  const background: string[] = [];
  page.on("request", (r) => {
    const h = r.headers();
    if (h["next-router-prefetch"] || (h["rsc"] && r.resourceType() === "fetch" && h["next-router-state-tree"] === undefined)) background.push(new URL(r.url()).pathname);
  });
  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  // Only the till (the main job, kept ready on purpose) loads in the background.
  expect(background.filter((p) => p !== "/dashboard" && p !== "/till")).toEqual([]);
  await page.locator("aside nav").getByRole("link", { name: "Products" }).hover();
  await expect.poll(() => background.includes("/products")).toBe(true);

  await context.setOffline(true);
  await expect(page.getByRole("status", { name: "Offline" })).toContainText("No internet. Keep selling");
  await context.setOffline(false);
  await expect(page.getByRole("status", { name: "Offline" })).toHaveCount(0);

  await page.goto("/settings");
  await page.getByLabel(/^Receipts/).selectOption("whatsapp");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const done = await sell(page, /^Cola 500ml/);
  await expect(done.getByRole("link", { name: "WhatsApp receipt" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=%60%60%60%0A.*TOTAL/);
  await expect(done.getByRole("button", { name: "Print receipt" })).toHaveCount(0);
  await page.waitForTimeout(450);
  await done.getByRole("button", { name: "New sale" }).click();

  await page.goto("/settings");
  await page.getByLabel(/^Receipts/).selectOption("print");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

test("6.7 first-day checklist on the dashboard; products from the starter list", async ({ page }) => {
  // By now the earlier tests have done all six steps, and a finished checklist hides itself. Move
  // today's ZiG rates back a day (the latest rate stays the same) so one step is open again.
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { data: shop } = await admin.from("shops").select("id").eq("code", SHOP).single();
  const since = new Date(Date.now() - 36 * 3600_000).toISOString();
  const { data: recent } = await admin.from("rates").select("id, at").eq("shop_id", shop!.id).gte("at", since);
  for (const r of recent ?? []) await admin.from("rates").update({ at: new Date(Date.parse(r.at) - 36 * 3600_000).toISOString() }).eq("id", r.id);
  try {
  await signIn(page, "chipo");
  await page.goto("/dashboard");
  const card = page.locator("section", { has: page.getByRole("heading", { name: /^First day: \d of 6 done$/ }) });
  await expect(card).toBeVisible();
  await expect(card.getByText("Add your products (done)")).toBeAttached(); // the e2e shop has products
  await expect(card.getByRole("link", { name: "Set today's ZiG rate" })).toBeVisible();

  await page.goto("/products?starter=1");
  const list = page.getByRole("dialog", { name: "Starter list" });
  await list.getByRole("button", { name: "Select none" }).click();
  await list.getByRole("checkbox", { name: "Kapenta 100g" }).check();
  await list.getByLabel("Kapenta 100g price (USD)").fill("1.60");
  await list.getByRole("button", { name: "Add 1 product", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Products added" })).toContainText("1 product added");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("tr", { hasText: "Kapenta 100g" })).toContainText("US$1.60");

  await page.goto("/dashboard");
  await card.getByRole("button", { name: "Hide" }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: /^First day/ })).toHaveCount(0);
  } finally {
    for (const r of recent ?? []) await admin.from("rates").update({ at: r.at }).eq("id", r.id);
  }
});

test("6.8 on a phone the owner starts from 'Today so far' and can send the day on WhatsApp", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "chipo");
  await page.goto("/sales");
  await page.getByRole("navigation", { name: "Quick" }).getByRole("link", { name: "Today" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole("heading", { name: "Today so far" })).toBeVisible();
  for (const label of ["Sales", "Gross profit", "Cash USD", "Cash ZiG", "Expenses", "Net"]) await expect(page.locator("main").getByText(label, { exact: true }).first()).toBeVisible();
  const wa = page.getByRole("link", { name: "Send end-of-day summary on WhatsApp" });
  await expect(wa).toHaveAttribute("href", /^https:\/\/wa\.me\/\d*\?text=E2E%20test%20shop%20%C2%B7%20\d{4}-\d{2}-\d{2}%0ASales%3A%20US%24/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.goto("/settings");
  await page.getByRole("checkbox", { name: /Tell me when someone else voids a sale/ }).check();
  await page.getByRole("checkbox", { name: /Tell me about discounts above the cashier limit/ }).check();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: /Tell me when someone else voids a sale/ })).toBeChecked();
});
