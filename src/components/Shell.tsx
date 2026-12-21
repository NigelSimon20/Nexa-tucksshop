"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Icons } from "./icons";
import { can, useStore } from "@/lib/data/store";
import { daysLeft } from "@/lib/data/selectors";
import { cn } from "@/lib/format";
import type { Role } from "@/lib/types";

type NavItem = { href: string; label: string; icon: keyof typeof Icons; need?: "manage" | "owner" };
const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "home", need: "manage" },
  { href: "/sales", label: "Sales", icon: "receipt" },
  { href: "/returns", label: "Returns", icon: "receipt", need: "manage" },
  { href: "/products", label: "Products", icon: "box", need: "manage" },
  { href: "/stock", label: "Stock", icon: "chart", need: "manage" },
  { href: "/count", label: "Stock count", icon: "box" },
  { href: "/buying", label: "Buying", icon: "cart", need: "manage" },
  { href: "/customers", label: "Customers", icon: "users" },
  { href: "/cash", label: "Cash", icon: "cash" },
  { href: "/expenses", label: "Expenses", icon: "file", need: "manage" },
  { href: "/reports", label: "Reports", icon: "bars", need: "manage" },
  { href: "/audit", label: "Audit log", icon: "file", need: "manage" },
  { href: "/subscription", label: "Subscription", icon: "card", need: "owner" },
  { href: "/staff", label: "Staff", icon: "staff", need: "owner" },
  { href: "/settings", label: "Settings", icon: "cog", need: "owner" },
];

export function visibleNav(role: Role | undefined) {
  return NAV.filter((n) => !n.need || can(role, n.need));
}

export function AppShell({ children }: { children: ReactNode }) {
  const { ready, session, me, db, signOut } = useStore();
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

  const nav = visibleNav(me.role);
  const unread = db.notifications.filter((n) => !n.read).length;
  const left = daysLeft(db.shop.trialEndsAt);
  const active = (href: string) => path === href || path.startsWith(`${href}/`);

  const bell = (
    <Link href="/notifications" className="relative rounded-lg p-1.5 text-slate-200 hover:bg-white/10" aria-label={`Notifications, ${unread} unread`}>
      <Icons.bell />
      {unread > 0 && (
        <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>
      )}
    </Link>
  );

  const navList = (
    <nav className="space-y-0.5">
      {nav.map((n) => {
        const I = Icons[n.icon];
        return (
          <Link
            key={n.href}
            href={n.href}
            className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-[15px] transition", active(n.href) ? "bg-brand-900 text-white" : "text-slate-200 hover:bg-white/5 hover:text-white")}
          >
            <I />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  const userBlock = (
    <div className="border-t border-white/10 px-4 py-3 text-sm">
      <div className="font-medium text-white">{me.fullName}</div>
      <div className="text-xs capitalize text-slate-400">{me.role}</div>
      <div className="mt-2 flex gap-4 text-xs text-slate-300">
        <Link className="hover:text-white" href="/change-password">
          Change password
        </Link>
        <button className="hover:text-white" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-navy-950 lg:flex">
        <div className="px-4 pb-4 pt-5">
          <div className="text-lg font-bold text-white">Nexa Tuckshop</div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="truncate text-sm text-slate-300">{db.shop.name}</span>
            {bell}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-3">{navList}</div>
        <div className="p-3">
          <Link href="/till" className="flex h-12 items-center justify-center rounded-lg bg-brand-600 text-base font-semibold text-white hover:bg-brand-700">
            Open till
          </Link>
        </div>
        {userBlock}
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between bg-navy-950 px-4 py-3 lg:hidden">
        <div className="min-w-0">
          <div className="font-bold text-white">Nexa Tuckshop</div>
          <div className="truncate text-sm text-slate-300">{db.shop.name}</div>
        </div>
        <div className="flex items-center gap-2">
          {bell}
          <Link href="/till" className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">
            Till
          </Link>
          <button className="rounded-lg p-2 text-white hover:bg-white/10" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Icons.menu />
          </button>
        </div>
      </header>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setDrawer(false)}>
          <div className="absolute inset-0 bg-slate-900/50" />
          <div className="absolute inset-y-0 right-0 flex w-72 flex-col bg-navy-950" onClick={(e) => e.stopPropagation()}>
            <div className="flex-1 overflow-y-auto p-3 pt-5">{navList}</div>
            {userBlock}
          </div>
        </div>
      )}

      <div className="lg:pl-60">
        {db.shop.subscriptionStatus === "trial" && (
          <div className="bg-brand-50 px-4 py-2 text-sm text-navy-900 lg:px-8">
            Free trial: {left} days left on the Tuckshop plan (US$5/month).{" "}
            {can(me.role, "owner") && (
              <Link href="/subscription" className="font-semibold underline">
                Pay now
              </Link>
            )}
          </div>
        )}
        <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 lg:px-8 lg:pb-10">{children}</main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white lg:hidden">
        {nav.slice(0, 5).map((n) => {
          const I = Icons[n.icon];
          return (
            <Link key={n.href} href={n.href} className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px]", active(n.href) ? "text-brand-600" : "text-slate-500")}>
              <I />
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function FullScreenSpinner() {
  return (
    <div className="grid min-h-screen place-items-center bg-slate-50">
      <span className="h-8 w-8 animate-spin rounded-full border-4 border-brand-600 border-t-transparent" aria-label="Loading" />
    </div>
  );
}
