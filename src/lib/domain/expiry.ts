// Round 2, Phase 6.4: expiry dates. The database works out which batches are still on the shelf
// (expiring_soon); these turn that into words for the till and the stock page.

import type { ExpiringBatch } from "@/lib/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "24 Dec" from "2026-12-24". */
export function dayMonth(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]}`;
}

export function expiryText(daysLeft: number, ymd: string): string {
  if (daysLeft < 0) return `expired ${dayMonth(ymd)}`;
  if (daysLeft === 0) return "expires today";
  if (daysLeft === 1) return "expires tomorrow";
  return `expires ${dayMonth(ymd)}`;
}

/** The batch of this product to sell first: the one that expires soonest (already sorted by the database). */
export function sellFirst(expiring: ExpiringBatch[] | undefined, productId: string): ExpiringBatch | null {
  return expiring?.find((b) => b.productId === productId) ?? null;
}
