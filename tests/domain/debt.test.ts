import { describe, expect, it } from "vitest";
import { customerDebt, daysOwing, debtReminder } from "@/lib/domain/debt";
import type { CustomerLedgerEntry } from "@/lib/types";

const now = Date.parse("2026-12-22T12:00:00Z");
const at = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
const entry = (id: string, daysAgo: number, amountMinor: number): CustomerLedgerEntry => ({ id, customerId: "c", at: at(daysAgo), kind: amountMinor > 0 ? "sale" : "payment", ref: id, amountMinor });

describe("6.5 how old a debt is", () => {
  it("payments clear the oldest charges first, like the database", () => {
    const ledger = [entry("a", 45, 1000), entry("b", 40, 500), entry("c", 5, 300)];
    expect(customerDebt(ledger, "c", 30, now)).toEqual({ oldestUnpaidAt: at(45), overdueMinor: 1500 });
    ledger.push(entry("p1", 1, -1200));
    expect(customerDebt(ledger, "c", 30, now)).toEqual({ oldestUnpaidAt: at(40), overdueMinor: 300 });
    ledger.push(entry("p2", 0, -300));
    const d = customerDebt(ledger, "c", 30, now);
    expect(d).toEqual({ oldestUnpaidAt: at(5), overdueMinor: 0 });
    expect(daysOwing(d, now)).toBe(5);
    expect(customerDebt(ledger, "other", 30, now)).toEqual({ oldestUnpaidAt: null, overdueMinor: 0 });
  });
  it("writes a polite WhatsApp reminder", () => {
    expect(debtReminder({ shopName: "Mai Chipo Tuckshop", shopPhone: "0772 123 456", customerName: "Mai Ruvimbo", balanceMinor: 1850, days: 41 })).toBe(
      "Hello Mai Ruvimbo, this is Mai Chipo Tuckshop.\nYour account shows US$18.50 owing, some of it from 41 days ago.\nPlease pay at the shop or by EcoCash when you can. Thank you!\nMai Chipo Tuckshop · 0772 123 456",
    );
  });
});
