// Round 2, Phase 6.3: units and packs. The database applies the same rules (see migration 031);
// these let the till show the price before the sale is sent.

import type { Product } from "@/lib/types";

type Priced = Pick<Product, "priceMinor" | "packSize" | "bulkPriceMinor">;

/** The price of one unit on a line of this many: the bulk price from the pack size up. */
export function unitPrice(p: Priced, qty: number): number {
  return p.packSize && p.bulkPriceMinor != null && qty >= p.packSize ? p.bulkPriceMinor : p.priceMinor;
}

/**
 * A line's total in whole cents: qty (to thousandths) × unit price, rounded half away from zero
 * like Postgres round(numeric). Integer arithmetic, so 0.75 × 133 is exactly 99.75 → 100.
 */
export function lineTotal(qty: number, unitPriceMinor: number): number {
  const n = Math.round(qty * 1000) * unitPriceMinor;
  const r = Math.floor((Math.abs(n) + 500) / 1000);
  return n < 0 ? -r : r;
}

/** "0.75 kg", "3", "3 kg"; whole numbers without decimals, at most three decimals. */
export function qtyText(qty: number, unit?: string): string {
  const t = Number.isInteger(qty) ? String(qty) : qty.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return unit && unit !== "pcs" ? `${t} ${unit}` : t;
}

/** A typed quantity: whole numbers, or up to three decimals for products sold by weight or length. NaN if not valid. */
export function parseQty(text: string, decimal: boolean): number {
  const s = text.trim().replace(",", ".");
  if (!(decimal ? /^\d+(\.\d{0,3})?$/ : /^\d+$/).test(s)) return NaN;
  return Number(s);
}

/** The words for the bulk price, e.g. "24 or more: US$0.45 each". */
export function bulkText(p: Priced, money: (minor: number) => string): string | null {
  return p.packSize && p.bulkPriceMinor != null ? `${p.packSize} or more: ${money(p.bulkPriceMinor)} each` : null;
}

/** Stock arithmetic without floating-point dust: 9.75 + 2.25 is 12, not 12.000000001. */
export function roundQty(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** What a quantity box keeps while typing: digits, and a decimal point for products sold by weight or length. */
export function qtyChars(text: string, decimal: boolean | undefined): string {
  return decimal ? text.replace(",", ".").replace(/[^\d.]/g, "") : text.replace(/\D/g, "");
}
