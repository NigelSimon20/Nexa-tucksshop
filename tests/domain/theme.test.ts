// Phase 4: the script that sets the theme before the first paint.
import { describe, expect, it } from "vitest";
import { THEME_BOOT_SCRIPT } from "@/lib/themeScript";

function boot(saved: string | null, phoneDark: boolean): string | undefined {
  const html = { dataset: {} as Record<string, string> };
  const run = new Function("localStorage", "matchMedia", "document", THEME_BOOT_SCRIPT);
  run({ getItem: () => saved }, () => ({ matches: phoneDark }), { documentElement: html });
  return html.dataset.theme;
}

describe("theme boot script", () => {
  it("uses the saved choice", () => {
    expect(boot("dark", false)).toBe("dark");
    expect(boot("light", true)).toBe("light");
  });
  it("matches the phone when nothing is saved (the default)", () => {
    expect(boot(null, true)).toBe("dark");
    expect(boot(null, false)).toBe("light");
  });
  it("never throws, e.g. when storage is blocked", () => {
    const run = new Function("localStorage", "matchMedia", "document", THEME_BOOT_SCRIPT);
    expect(() => run({ getItem: () => { throw new Error("blocked"); } }, () => ({ matches: false }), { documentElement: { dataset: {} } })).not.toThrow();
  });
});
