"use client";

import { setTheme, useTheme, type ThemeChoice } from "@/lib/theme";
import { Segmented } from "@/components/ui";
import { cn } from "@/lib/format";

/** Keeps the theme in step with the account and the phone on every page. Renders nothing. */
export function ThemeSync() {
  useTheme();
  return null;
}

/** Quick switch (sun/moon) for the top bar: flips between light and dark. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      aria-label="Dark mode"
      aria-pressed={dark}
      title={dark ? "Dark mode is on" : "Dark mode is off"}
      onClick={() => void setTheme(dark ? "light" : "dark")}
      className={cn("grid h-8 w-8 place-items-center rounded-lg hover:bg-white/10", className)}
    >
      {dark ? (
        // moon
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      ) : (
        // sun
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      )}
    </button>
  );
}

const OPTIONS = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "Match my phone"],
] as const satisfies readonly (readonly [ThemeChoice, string])[];

/** Settings → Appearance. */
export function AppearancePicker() {
  const { choice } = useTheme();
  return <Segmented options={OPTIONS} value={choice} onChange={(c) => void setTheme(c)} />;
}
