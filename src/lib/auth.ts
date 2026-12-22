// Sign-in names. Staff sign in with shop code + sign-in name + password; Supabase Auth needs an
// email, so each staff member has a hidden one that is never shown and never receives mail.

export const SIGN_IN_ERROR = "Sign-in name or password is incorrect";
export const LOCK_AFTER_FAILURES = 5;
export const LOCK_MINUTES = 15;
export const IDLE_LIMIT_MS = 12 * 60 * 60 * 1000;
export const MIN_PASSWORD = 8;

export function normaliseCode(s: string): string {
  return s.trim().toLowerCase();
}

export function staffEmail(shopCode: string, login: string): string {
  return `${normaliseCode(login)}@${normaliseCode(shopCode)}.staff.invalid`;
}

export function loginKey(shopCode: string, login: string): string {
  return `${normaliseCode(shopCode)}/${normaliseCode(login)}`;
}

export function shopCodeFromName(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "shop";
  return base.length >= 2 ? base : `${base}-shop`;
}

export function checkNewPassword(pw: string): string | null {
  if (pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters`;
  return null;
}

/** Which roles may open a page. Pages not listed are open to every signed-in shop member. */
export const ROUTE_ROLES: [prefix: string, roles: ("owner" | "manager" | "cashier")[]][] = [
  ["/dashboard", ["owner", "manager"]],
  ["/today", ["owner", "manager"]],
  ["/products", ["owner", "manager"]],
  ["/stock", ["owner", "manager"]],
  ["/buying", ["owner", "manager"]],
  ["/expenses", ["owner", "manager"]],
  ["/reports", ["owner", "manager"]],
  ["/audit", ["owner", "manager"]],
  ["/returns", ["owner", "manager"]],
  ["/subscription", ["owner"]],
  ["/staff", ["owner"]],
  ["/settings", ["owner"]],
];

export function rolesFor(path: string) {
  return ROUTE_ROLES.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1] ?? null;
}
