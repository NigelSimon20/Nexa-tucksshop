// Every input, select, textarea and button has an accessible name, on every page, as owner and as
// cashier, at phone width too. Placeholder text does not count as a name.

import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

async function unnamed(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = [];
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    for (const el of Array.from(document.querySelectorAll("input, select, textarea, button, [role=button], a[href]"))) {
      if (!visible(el) || (el as HTMLInputElement).type === "hidden") continue;
      const labelled = el.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join("").trim();
      const labels = "labels" in el ? Array.from((el as HTMLInputElement).labels ?? []).map((l) => l.textContent ?? "").join("").trim() : "";
      const name = el.getAttribute("aria-label")?.trim() || labelled || labels || el.getAttribute("title")?.trim() || (el.matches("button, a, [role=button]") ? el.textContent?.trim() : "");
      if (!name) bad.push(el.outerHTML.slice(0, 120));
    }
    return bad;
  });
}

const OWNER_PAGES = ["/dashboard", "/till", "/sales", "/returns", "/products", "/stock", "/count", "/buying", "/expenses", "/cash", "/customers", "/reports", "/audit", "/staff", "/settings", "/subscription"];
const CASHIER_PAGES = ["/till", "/sales", "/count", "/cash", "/customers"];

for (const [who, pages] of [["chipo", OWNER_PAGES], ["tatenda", CASHIER_PAGES]] as const) {
  for (const width of [1280, 390]) {
    test(`every control has an accessible name (${who}, ${width}px)`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 844 });
      await signIn(page, who);
      for (const path of pages) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        expect(await unnamed(page), path).toEqual([]);
      }
    });
  }
}
