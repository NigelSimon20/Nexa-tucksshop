"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Icons } from "./icons";
import { can, useStore } from "@/lib/data/store";
import { daysLeft } from "@/lib/data/selectors";
import { cn, dateTime, harareDate } from "@/lib/format";
import { useOnline } from "@/lib/data/online";
import { syncStatus } from "@/lib/domain/sync";
import type { Role } from "@/lib/types";

type NavItem = { href: string; label: string; icon: keyof typeof Icons; need?: "manage" | "owner" };
type NavGroup = { title: string; items: NavItem[] };

// The owner/manager sidebar: five groups. Items a role may not open are left out (and the server refuses
// them anyway: ROUTE_ROLES in src/lib/auth.ts).
export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Sell",
    items: [
      { href: "/till", label: "Till", icon: "cart" },
      { href: "/sales", label: "Sales and receipts", icon: "receipt" },
      { href: "/till?held=1", label: "Held sales", icon: "receipt" },
      { href: "/returns", label: "Returns", icon: "receipt", need: "manage" },
    ],
  },
  {
    title: "Stock",
    items: [
      { href: "/products", label: "Products", icon: "box", need: "manage" },
      { href: "/buying?receive=1", label: "Receive goods", icon: "cart", need: "manage" },
      { href: "/stock", label: "Adjust and count", icon: "chart", need: "manage" },
      { href: "/buying?tab=suppliers", label: "Suppliers", icon: "users", need: "manage" },
    ],
  },
  {
    title: "Money",
    items: [
      { href: "/cash", label: "Cash and shifts", icon: "cash" },
      { href: "/expenses", label: "Expenses", icon: "file", need: "manage" },
      { href: "/customers", label: "Customer credit", icon: "users" },
      { href: "/reports?r=creditors", label: "Supplier ledger", icon: "file", need: "manage" },
    ],
  },
  {
    title: "Reports",
    items: [
      { href: "/today", label: "Today so far", icon: "bars", need: "manage" },
      { href: "/dashboard", label: "Dashboard", icon: "home", need: "manage" },
      { href: "/reports?r=pl", label: "Profit and loss", icon: "bars", need: "manage" },
      { href: "/reports?r=valuation", label: "Stock value", icon: "bars", need: "manage" },
      { href: "/audit", label: "Audit log", icon: "file", need: "manage" },
      { href: "/reports", label: "Exports", icon: "file", need: "manage" },
    ],
  },
  {
    title: "Settings",
    items: [
      { href: "/settings", label: "Shop", icon: "cog", need: "owner" },
      { href: "/staff", label: "Staff and roles", icon: "staff", need: "owner" },
      { href: "/settings#rate", label: "ZiG rate", icon: "cash", need: "owner" },
      { href: "/settings#methods", label: "Payment methods", icon: "card", need: "owner" },
      { href: "/subscription", label: "Subscription", icon: "card", need: "owner" },
    ],
  },
];

// The cashier's bottom bar, on every screen size.
export const CASHIER_BAR: NavItem[] = [
  { href: "/till", label: "Till", icon: "cart" },
  { href: "/sales?period=today", label: "My sales today", icon: "receipt" },
  { href: "/customers", label: "Take debt payment", icon: "users" },
  { href: "/cash", label: "My shift", icon: "cash" },
];
// Also reachable by a cashier, from the menu.
const CASHIER_MORE: NavItem[] = [
  { href: "/count", label: "Stock count", icon: "box" },
  { href: "/notifications", label: "Notifications", icon: "bell" },
];

export function visibleNav(role: Role | undefined): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((n) => !n.need || can(role, n.need)) })).filter((g) => g.items.length);
}

export function AppShell({ children }: { children: ReactNode }) {
  const store = useStore();
  const { ready, session, me, db, signOut } = store;
  const router = useRouter();
  const path = usePathname();
  // The drawer is open only for the page it was opened on, so navigating closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawer = drawerPath === path;
  const setDrawer = (open: boolean) => setDrawerPath(open ? path : null);

  useEffect(() => {
    if (!ready) return;
    if (!session) router.replace("/login");
    else if (session.kind === "platform") router.replace("/console");
  }, [ready, session, router]);

  if (!ready || !db || !me) return <FullScreenSpinner />;

  const cashier = me.role === "cashier";
  const groups = visibleNav(me.role);
  const unread = db.notifications.filter((n) => !n.read).length;
  const left = daysLeft(db.shop.trialEndsAt);
  // Items that share a page (/reports?r=pl, /reports) light up by page; the base item wins when several match.
  const base = (href: string) => href.split(/[?#]/)[0]!;
  const active = (href: string) => {
    const b = base(href);
    return (path === b || path.startsWith(`${b}/`)) && (href === b || !groups.some((g) => g.items.some((i) => i.href === b)));
  };

  const bell = (
    <NavLink href="/notifications" className="relative rounded-lg p-1.5 text-slate-200 hover:bg-white/10" aria-label={`Notifications, ${unread} unread`}>
      <Icons.bell />
      {unread > 0 && (
        <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>
      )}
    </NavLink>
  );

  const link = (n: NavItem) => {
    const I = Icons[n.icon];
    return (
      <NavLink
        key={n.href}
        href={n.href}
        aria-current={active(n.href) ? "page" : undefined}
        className={cn("flex items-center gap-3 rounded-lg px-3 py-1.5 text-[15px]", active(n.href) ? "bg-brand-900 text-white" : "text-slate-200 hover:bg-white/5 hover:text-white")}
      >
        <I />
        {n.label}
      </NavLink>
    );
  };

  const navList = cashier ? (
    <nav className="space-y-0.5" aria-label="More">
      {CASHIER_MORE.map(link)}
    </nav>
  ) : (
    <nav className="space-y-4" aria-label="Main">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</div>
          <div className="space-y-0.5">{g.items.map(link)}</div>
        </div>
      ))}
    </nav>
  );

  const userBlock = (
    <div className="border-t border-white/10 px-4 py-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-medium text-white">{me.fullName}</div>
          <div className="text-xs capitalize text-slate-400">{me.role}</div>
        </div>
        <ThemeToggle className="text-slate-200" />
      </div>
      <div className="mt-2 flex gap-4 text-xs text-slate-300">
        <NavLink className="hover:text-white" href="/change-password">
          Change password
        </NavLink>
        <button className="hover:text-white" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas">
      {/* Desktop sidebar (owners and managers) */}
      {!cashier && (
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-navy-950 lg:flex">
          <div className="px-4 pb-3 pt-5">
            <div className="text-lg font-bold text-white">Nexa Tuckshop</div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="truncate text-sm text-slate-300">{db.shop.name}</span>
              {bell}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-3 pb-3">{navList}</div>
          {userBlock}
        </aside>
      )}

      {/* Top bar: phones for owners and managers; every size for cashiers */}
      <header className={cn("sticky top-0 z-30 flex items-center justify-between bg-navy-950 px-4 py-3", !cashier && "lg:hidden")}>
        <div className="min-w-0">
          <div className="font-bold text-white">Nexa Tuckshop</div>
          <div className="truncate text-sm text-slate-300">{db.shop.name}</div>
        </div>
        <div className="flex items-center gap-2">
          {bell}
          {/* The till stays prefetched on purpose: it is the main job and must open at once. */}
          {!cashier && (
            <Link href="/till" className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">
              Till
            </Link>
          )}
          <button className="rounded-lg p-2 text-white hover:bg-white/10" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Icons.menu />
          </button>
        </div>
      </header>

      {/* Menu drawer */}
      {drawer && (
        <div className={cn("fixed inset-0 z-40", !cashier && "lg:hidden")} onClick={() => setDrawer(false)}>
          <div className="absolute inset-0 bg-slate-900/50" />
          <div className="absolute inset-y-0 right-0 flex w-72 flex-col bg-navy-950" onClick={(e) => e.stopPropagation()}>
            <div className="flex-1 overflow-y-auto p-3 pt-5">{navList}</div>
            {userBlock}
          </div>
        </div>
      )}

      <div className={cn(!cashier && "lg:pl-60")}>
        <TrainingBanner />
        <OfflineBanner />
        <StatusStrip />
        {db.shop.subscriptionStatus === "trial" && (
          <div className="bg-brand-50 px-4 py-2 text-sm text-fg lg:px-8">
            Free trial: {left} days left on the Tuckshop plan (US$5/month).{" "}
            {can(me.role, "owner") && (
              <NavLink href="/subscription" className="font-semibold underline">
                Pay now
              </NavLink>
            )}
          </div>
        )}
        <main className={cn("mx-auto max-w-7xl px-4 pb-24 pt-6 lg:px-8", !cashier && "lg:pb-10")}>{children}</main>
      </div>

      {/* Bottom bar: the cashier's four jobs, on every size; owners and managers on phones */}
      <nav aria-label="Quick" className={cn("fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-surface", cashier ? "grid-cols-4" : "grid-cols-5 lg:hidden")}>
        {(cashier ? CASHIER_BAR : OWNER_BAR.filter((n) => !n.need || can(me.role, n.need))).map((n) => {
          const I = Icons[n.icon];
          const on = path === base(n.href);
          return (
            <NavLink key={n.href} href={n.href} aria-current={on ? "page" : undefined} className={cn("flex flex-col items-center gap-0.5 py-2 text-center text-[11px] leading-tight", on ? "text-link" : "text-subtle")}>
              <I />
              {n.label}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

// Phase 6.8: on a phone the owner starts from "Today so far"; the dashboard is in the menu.
const OWNER_BAR: NavItem[] = [
  { href: "/today", label: "Today", icon: "home", need: "manage" },
  { href: "/till", label: "Till", icon: "cart" },
  { href: "/sales", label: "Sales", icon: "receipt" },
  { href: "/products", label: "Products", icon: "box", need: "manage" },
  { href: "/cash", label: "Cash", icon: "cash" },
];

/** Shop, today's rate and who set it, the open shift, and whether every sale is uploaded. */
export function StatusStrip() {
  const store = useStore();
  const online = useOnline();
  const { db, me } = store;
  if (!db || !me) return null;
  const rate = [...db.rates].sort((a, b) => b.at.localeCompare(a.at))[0];
  const rateToday = rate && harareDate(rate.at) === harareDate();
  const shift = db.shifts.find((s) => s.status === "open" && s.cashierId === me.id);
  const sync = syncStatus({ pending: store.outbox.pending, failed: store.outbox.failed.length, online, remote: store.supabase });
  const sep = <span className="text-slate-300" aria-hidden="true">·</span>;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface px-4 py-2 text-xs text-muted lg:px-8" role="status" aria-label="Shop status">
      <span className="font-semibold text-fg">{db.shop.name}</span>
      {sep}
      {rate ? (
        <span className={cn(!rateToday && "font-semibold text-amber-700")}>
          1 USD = ZiG {rate.rate.toFixed(2)} · {rateToday ? "set today" : `not set today (last ${dateTime(rate.at)})`} by {rate.setBy}
        </span>
      ) : (
        <span className="font-semibold text-amber-700">No ZiG rate set</span>
      )}
      {sep}
      <NavLink href="/cash" className={cn("hover:underline", !shift && "text-subtle")}>
        {shift ? `Shift open since ${dateTime(shift.openedAt)}` : "No shift open"}
      </NavLink>
      {sep}
      <span className={cn(sync.tone === "error" ? "font-semibold text-red-700" : sync.tone === "waiting" ? "font-semibold text-amber-700" : "text-emerald-700")}>{sync.label}</span>
    </div>
  );
}

export function FullScreenSpinner() {
  return (
    <div className="grid min-h-screen place-items-center bg-surface-2">
      <span className="h-8 w-8 animate-spin rounded-full border-4 border-brand-600 border-t-transparent" aria-label="Loading" />
    </div>
  );
}

/** Phase 6.1: on every screen while the shop is in training mode. */
export function TrainingBanner() {
  const { db, me } = useStore();
  if (!db?.settings.trainingMode || !me) return null;
  return (
    <div role="note" aria-label="Training mode" className="bg-amber-400 px-4 py-1.5 text-center text-sm font-semibold text-black lg:px-8">
      Training mode: sales here are practice.{" "}
      {can(me.role, "owner") ? (
        <NavLink href="/settings#training" className="underline">
          Start fresh when you are ready
        </NavLink>
      ) : (
        "The owner clears them before the shop goes live."
      )}
    </div>
  );
}

/** Phase 6.6: when the connection drops, say so plainly; selling carries on. */
export function OfflineBanner() {
  const store = useStore();
  const online = useOnline();
  if (online || !store.supabase) return null;
  const n = store.outbox.pending;
  return (
    <div role="status" aria-label="Offline" className="bg-slate-800 px-4 py-1.5 text-center text-sm text-white lg:px-8">
      No internet. Keep selling: sales are saved on this device and upload by themselves when the connection is back
      {n > 0 ? ` (${n} waiting)` : ""}.
    </div>
  );
}

/**
 * Phase 6.6: sidebar and bottom-bar links load a page in the background only when the user is
 * about to use it (pointer over it, keyboard focus, or a finger touching it), not all twenty at
 * every page load; never with the phone's data saver on.
 */
export function NavLink(props: ComponentProps<typeof Link>) {
  const router = useRouter();
  const warm = () => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!saveData && navigator.onLine) router.prefetch(String(props.href));
  };
  return <Link {...props} prefetch={false} onMouseEnter={warm} onFocus={warm} onTouchStart={warm} />;
}
