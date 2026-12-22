"use client";

// Phase 6.8: "Today so far", made for a phone: the owner away from the shop sees the day at a
// glance and can send the end-of-day summary on WhatsApp.

import Link from "next/link";
import { useMemo } from "react";
import { Card, PageHeader, StatCard } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { profitForPeriod } from "@/lib/domain/profit";
import { byMethod, cashOnHand, owedByCustomers } from "@/lib/data/selectors";
import { endOfDayMessage, waLink } from "@/lib/domain/owner";
import { dateTime, harareDate, money, periodRange } from "@/lib/format";

export default function TodayPage() {
  const { db } = useShop();
  const range = periodRange("today");
  const day = harareDate();
  const profit = useMemo(() => profitForPeriod(db, range), [db, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = profit.summary;
  const cash = cashOnHand(db);
  const methods = byMethod(s.sales);
  const voids = db.sales.filter((x) => x.status === "voided" && x.voidedAt && harareDate(x.voidedAt) === day);
  const discountMinor = s.sales.reduce((t, x) => t + x.discountMinor, 0);
  const low = db.products.filter((p) => p.active && p.stock <= p.reorderAt).map((p) => p.name);
  const openShifts = db.shifts.filter((x) => x.status === "open").length;
  const alerts = db.notifications.filter((n) => !n.read && (n.kind === "void" || n.kind === "discount" || n.kind === "shift") && harareDate(n.at) === day);
  const message = endOfDayMessage({
    shopName: db.shop.name, day, salesCount: s.count, revenueMinor: s.revenue, grossMinor: profit.gross, expensesMinor: profit.expenses, netMinor: profit.net,
    methods, voids: voids.length, discountMinor, cash, owedMinor: owedByCustomers(db), lowStock: low, openShifts,
  });
  const last = s.sales.reduce<string | null>((t, x) => (!t || x.at > t ? x.at : t), null);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader title="Today so far" subtitle={last ? `Last sale ${dateTime(last)}` : "No sales yet today"} />
      <div className="grid grid-cols-2 gap-3">
        <StatCard label="Sales" value={money(s.revenue)} sub={`${s.count} sale${s.count === 1 ? "" : "s"}`} />
        <StatCard label="Gross profit" value={money(profit.gross)} tone={profit.gross < 0 ? "red" : "green"} />
        <StatCard label="Cash USD" value={money(cash.USD)} />
        <StatCard label="Cash ZiG" value={money(cash.ZWG, "ZWG")} />
        <StatCard label="Expenses" value={money(profit.expenses)} />
        <StatCard label="Net" value={money(profit.net)} tone={profit.net < 0 ? "red" : undefined} />
      </div>

      {alerts.length > 0 && (
        <Card title="Needs a look">
          <ul className="divide-y divide-line text-sm">
            {alerts.map((n) => (
              <li key={n.id} className="py-2">
                <Link href={n.href ?? "/notifications"} className="font-semibold text-link hover:underline">
                  {n.title}
                </Link>
                <span className="block text-muted">{n.body}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="How customers paid">
        {methods.length ? (
          <ul className="divide-y divide-line text-sm">
            {methods.map((m) => (
              <li key={m.label} className="flex justify-between py-1.5">
                <span>{m.label}</span>
                <span className="tabular">{money(m.amount, m.currency)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Nothing yet.</p>
        )}
        <p className="mt-2 text-sm text-muted">
          {voids.length} voided · {money(discountMinor)} discounts · {openShifts} shift{openShifts === 1 ? "" : "s"} open · {low.length} running low
        </p>
      </Card>

      <a
        href={waLink(db.settings.ownerWhatsApp, message)}
        target="_blank"
        rel="noopener"
        className="block rounded-xl bg-emerald-700 py-3 text-center text-lg font-semibold text-white hover:bg-emerald-800"
      >
        Send end-of-day summary on WhatsApp
      </a>
      <p className="text-center text-xs text-subtle">Goes to the owner&apos;s WhatsApp number in Settings, or WhatsApp asks who to send it to.</p>
    </div>
  );
}
