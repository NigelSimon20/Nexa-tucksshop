// Round 2, Phase 6: messages for an owner who is away from the shop, and cash drawer limits.
// WhatsApp needs no API: a wa.me link opens WhatsApp with the message written; a person presses Send.

import { money } from "@/lib/format";
import type { CloseShiftResult, Currency, Settings } from "@/lib/types";

/** A Zimbabwe phone number in the international form wa.me needs: "0772 123 456" → "263772123456". */
export function waNumber(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/[^\d+]/g, "").replace(/^\+/, "");
  if (!digits) return "";
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `263${digits.slice(1)}`;
  return digits;
}

/** A wa.me link; with no number WhatsApp asks who to send it to. */
export function waLink(phone: string | null | undefined, text: string): string {
  return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
}

export function drawerLimit(settings: Settings, currency: Currency): number {
  return Math.max(0, Math.round(Number((currency === "USD" ? settings.drawerLimitUsd : settings.drawerLimitZwg) ?? 0)));
}

/** The currencies whose drawer holds more than the shop's limit (a limit of 0 is off). */
export function overDrawerLimit(drawer: Record<Currency, number>, settings: Settings): { currency: Currency; inDrawer: number; limit: number }[] {
  return (["USD", "ZWG"] as Currency[])
    .map((currency) => ({ currency, inDrawer: drawer[currency], limit: drawerLimit(settings, currency) }))
    .filter((x) => x.limit > 0 && x.inDrawer > x.limit);
}

export function shiftDifferenceMessage(p: { shopName: string; shiftNumber: string; cashier: string; result: CloseShiftResult; reason: string }): string {
  const lines = (["USD", "ZWG"] as Currency[])
    .filter((c) => p.result.difference[c] !== 0)
    .map((c) => {
      const d = p.result.difference[c];
      return `${d < 0 ? "Short" : "Over"} ${money(Math.abs(d), c)} (expected ${money(p.result.expected[c], c)}, counted ${money(p.result.expected[c] + d, c)})`;
    });
  return [`${p.shopName}: shift ${p.shiftNumber} closed by ${p.cashier} with a difference.`, ...lines, `Reason: ${p.reason}`, "Approve it in Nexa Tuckshop → Cash."].join("\n");
}
