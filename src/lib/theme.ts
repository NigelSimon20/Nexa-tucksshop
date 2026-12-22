"use client";

// Dark mode (Phase 4). The choice is "light", "dark" or "system" (match my phone).
// - Saved with the user's account (user_prefs), so it follows them to another device.
// - Cached in localStorage, so the inline script in the root layout can set <html data-theme>
//   before the first paint: no white flash.
// - "system" follows prefers-color-scheme, also when the phone switches while the app is open.

import { useSyncExternalStore } from "react";
import { getSupabase, isSupabaseConfigured } from "./supabase/client";
import { THEME_KEY } from "./themeScript";

export type ThemeChoice = "light" | "dark" | "system";

const listeners = new Set<() => void>();
let choice: ThemeChoice = "system";
let started = false;

function read(): ThemeChoice {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

const systemDark = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;

export function resolvedTheme(c: ThemeChoice = choice): "light" | "dark" {
  return c === "dark" || (c === "system" && systemDark()) ? "dark" : "light";
}

function apply() {
  document.documentElement.dataset.theme = resolvedTheme();
  listeners.forEach((l) => l());
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  choice = read();
  apply();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => choice === "system" && apply());
  // Another tab changed it.
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY) {
      choice = read();
      apply();
    }
  });
  if (isSupabaseConfigured()) {
    void pullTheme();
    getSupabase().auth.onAuthStateChange((event) => (event === "SIGNED_IN" || event === "INITIAL_SESSION") && setTimeout(() => void pullTheme(), 0));
  }
}

const AT_KEY = `${THEME_KEY}-at`;
const localAt = () => {
  try {
    return Number(localStorage.getItem(AT_KEY) ?? 0);
  } catch {
    return 0;
  }
};

/**
 * Bring in the choice saved with the account (another device may have changed it). A choice made
 * here more recently wins, so a save still on its way is not undone.
 */
export async function pullTheme(): Promise<void> {
  if (typeof window === "undefined" || !isSupabaseConfigured()) return;
  const sb = getSupabase();
  const { data: s } = await sb.auth.getSession();
  if (!s.session) return;
  const { data } = await sb.from("user_prefs").select("theme, updated_at").eq("user_id", s.session.user.id).maybeSingle();
  if (!data) return;
  const savedAt = Date.parse(String(data.updated_at));
  if (savedAt <= localAt()) return;
  setLocal(data.theme as ThemeChoice, savedAt);
}

function setLocal(c: ThemeChoice, at = Date.now()) {
  choice = c;
  try {
    if (c === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, c);
    localStorage.setItem(AT_KEY, String(at));
  } catch {
    /* private mode: the choice lasts for this page only */
  }
  apply();
}

/** Change the theme now, and save it with the account when signed in. */
export function setTheme(c: ThemeChoice): Promise<void> {
  setLocal(c);
  if (!isSupabaseConfigured()) return Promise.resolve();
  // One save at a time, in order: two quick changes sent side by side could reach the server
  // the wrong way round and leave the account on the older choice.
  saving = saving.catch(() => undefined).then(async () => {
    const sb = getSupabase();
    const { data } = await sb.auth.getSession();
    if (data.session) await sb.rpc("set_theme", { p_theme: c });
  });
  return saving;
}
let saving: Promise<void> = Promise.resolve();

function subscribe(l: () => void) {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The user's choice and what it resolves to now. */
export function useTheme(): { choice: ThemeChoice; theme: "light" | "dark" } {
  const snap = useSyncExternalStore(
    subscribe,
    () => `${choice}|${resolvedTheme()}`,
    () => "system|light",
  );
  const [c, t] = snap.split("|") as [ThemeChoice, "light" | "dark"];
  return { choice: c, theme: t };
}
