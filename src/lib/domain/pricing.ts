/** Margin as a share of the selling price, in percent (the same figure as the Products table's Margin column). */
export function marginPct(priceMinor: number, costMinor: number): number | null {
  if (!priceMinor) return null;
  return ((priceMinor - costMinor) / priceMinor) * 100;
}

/**
 * BUG-20: the warning shown when a price is set below cost, or null when it isn't.
 * Uses a proper minus sign: "Price is below cost (−33% margin)".
 */
export function belowCostWarning(priceMinor: number, costMinor: number): string | null {
  if (!(costMinor > 0) || !(priceMinor < costMinor)) return null;
  const m = marginPct(priceMinor, costMinor);
  if (m === null) return "Price is below cost (sold for nothing)";
  return `Price is below cost (−${Math.round(Math.abs(m))}% margin)`;
}
