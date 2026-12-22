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

/** A cost in USD cents (may be fractional) as dollars to 4 decimals: 88.3333 → "0.8833". */
export function costText(costMinor: number): string {
  return (Math.round(costMinor * 100) / 10000).toFixed(4);
}

/** A cost typed in dollars, up to 4 decimals ("0.8833"), as USD cents (88.33); NaN if it isn't one. */
export function parseCost(value: string): number {
  const s = value.trim();
  if (!/^\d+(\.\d{0,4})?$/.test(s)) return NaN;
  const [i, f = ""] = s.split(".");
  return (Number(i) * 10000 + Number(f.padEnd(4, "0"))) / 100;
}

/**
 * RT-03: what a cost correction does to profit, in USD cents: the stock on hand times the change.
 * 0 until a cost has been typed, and 0 when it equals the stored cost.
 */
export function costCorrectionEffect(stock: number, oldCostMinor: number, typed: string): number {
  const c = parseCost(typed);
  if (typed.trim() === "" || Number.isNaN(c)) return 0;
  return Math.round(Math.max(0, stock) * (c - oldCostMinor));
}
