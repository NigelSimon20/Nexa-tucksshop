// Runs before every page request (Next.js 16 "proxy", formerly middleware).
// - Refreshes the Supabase session cookies.
// - Sends signed-out visitors to the right sign-in page.
// - Shows "Not allowed" (HTTP 403) when the user's role may not open the page.
// - Signs out after 12 hours without a request.
// The role comes from the verified access token (see custom_access_token_hook). This only decides
// which pages to show; the database checks the role again on every read and write.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { IDLE_LIMIT_MS, rolesFor } from "@/lib/auth";

const SEEN_COOKIE = "nexa_seen";
const PUBLIC_PATHS = ["/login", "/signup", "/console/login", "/not-allowed"];

export async function proxy(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });

  const path = req.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.includes(path) || path.startsWith("/api/auth/");
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims as
    | { sub: string; aal?: string; app_role?: "owner" | "manager" | "cashier" | null; platform_admin?: boolean; must_change_password?: boolean }
    | undefined;

  // Carry any refreshed session cookies onto a redirect or rewrite.
  const withCookies = (out: NextResponse) => {
    res.cookies.getAll().forEach((c) => out.cookies.set(c));
    return out;
  };
  const redirect = (to: string) => withCookies(NextResponse.redirect(new URL(to, req.url)));

  if (!claims) {
    if (isPublic || path.startsWith("/api/")) return res;
    return redirect(path.startsWith("/console") ? "/console/login" : `/login${path === "/" ? "" : `?next=${encodeURIComponent(path)}`}`);
  }

  // Idle timeout
  const now = Date.now();
  const seen = Number(req.cookies.get(SEEN_COOKIE)?.value ?? now);
  if (now - seen > IDLE_LIMIT_MS) {
    await supabase.auth.signOut({ scope: "local" });
    const out = redirect(path.startsWith("/console") ? "/console/login?reason=idle" : "/login?reason=idle");
    out.cookies.delete(SEEN_COOKIE);
    return out;
  }
  if (now - seen > 60_000 || !req.cookies.has(SEEN_COOKIE)) {
    res.cookies.set(SEEN_COOKIE, String(now), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  }

  if (path.startsWith("/api/")) return res;

  // Infinity Nexa console: platform admins who signed in with their second factor
  if (path.startsWith("/console")) {
    if (path === "/console/login") return res;
    if (!claims.platform_admin || claims.aal !== "aal2") return redirect("/console/login");
    return res;
  }

  const role = claims.app_role ?? null;
  if (!role) {
    // Signed in but not an active member of a shop: a platform admin, or a disabled user.
    if (claims.platform_admin) return redirect("/console");
    if (path === "/not-allowed" || path === "/login") return res;
    await supabase.auth.signOut({ scope: "local" });
    return redirect("/login?reason=disabled");
  }

  if (claims.must_change_password && path !== "/change-password") return redirect("/change-password");
  if (path === "/login" || path === "/signup" || path === "/") return redirect(role === "cashier" ? "/till" : "/dashboard");

  const allowed = rolesFor(path);
  if (allowed && !allowed.includes(role)) {
    return withCookies(new NextResponse(NOT_ALLOWED_HTML, { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }));
  }
  return res;
}

// Served by the proxy itself so the status is really 403 (a rewrite to a prerendered page would be
// sent as 200). Same text as src/app/not-allowed/page.tsx; plain styles, no scripts.
const NOT_ALLOWED_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Not allowed · Nexa Tuckshop</title>
<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#f8fafc;font-family:system-ui,sans-serif;text-align:center;padding:0 16px}h1{color:#0f2444;font-size:1.5rem;margin:0}p{color:#475569;max-width:24rem}a{margin-top:1.5rem;background:#1d4ed8;color:#fff;font-weight:600;padding:.75rem 1.25rem;border-radius:.5rem;text-decoration:none}</style></head>
<body><h1>Not allowed</h1><p>Your role in this shop does not include this page. Ask the shop owner if you need it.</p><a href="/">Back to my pages</a></body></html>`;

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webmanifest)$).*)"],
};
