// Round 2, Phase 6.5: debt collection. Payments and returns clear the oldest charges first (as in
// the database's _customer_debt), so what is still owed is the newest charges.

import { money } from "@/lib/format";
import type { CustomerLedgerEntry } from "@/lib/types";

const DAY = 86_400_000;

export interface Debt {
  /** When the oldest charge still (partly) unpaid was made; null when nothing is owed. */
  oldestUnpaidAt: string | null;
  /** How much of the balance comes from charges older than `days`. */
  overdueMinor: number;
}

export function customerDebt(ledger: CustomerLedgerEntry[], customerId: string, days: number, now = Date.now()): Debt {
  const rows = ledger.filter((e) => e.customerId === customerId);
  let credits = -rows.filter((e) => e.amountMinor < 0).reduce((t, e) => t + e.amountMinor, 0);
  const charges = rows.filter((e) => e.amountMinor > 0).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  let oldestUnpaidAt: string | null = null;
  let overdueMinor = 0;
  for (const c of charges) {
    const paid = Math.min(c.amountMinor, credits);
    credits -= paid;
    const left = c.amountMinor - paid;
    if (left <= 0) continue;
    oldestUnpaidAt ??= c.at;
    if (Date.parse(c.at) < now - days * DAY) overdueMinor += left;
  }
  return { oldestUnpaidAt, overdueMinor };
}

/** Whole days since the oldest unpaid charge. */
export function daysOwing(debt: Debt, now = Date.now()): number | null {
  return debt.oldestUnpaidAt ? Math.floor((now - Date.parse(debt.oldestUnpaidAt)) / DAY) : null;
}

export function debtReminder(p: { shopName: string; shopPhone: string; customerName: string; balanceMinor: number; days: number | null }): string {
  const since = p.days && p.days > 0 ? `, some of it from ${p.days} days ago` : "";
  return [
    `Hello ${p.customerName}, this is ${p.shopName}.`,
    `Your account shows ${money(p.balanceMinor)} owing${since}.`,
    "Please pay at the shop or by EcoCash when you can. Thank you!",
    p.shopPhone ? `${p.shopName} · ${p.shopPhone}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
