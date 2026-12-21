import type { Currency } from "./types";

const SYMBOL: Record<Currency, string> = { USD: "US$", ZWG: "ZiG" };
export const CURRENCY_LABEL: Record<Currency, string> = { USD: "USD", ZWG: "ZiG" };

/** money(1050, "USD") → "US$10.50". Integer minor units in, never floats out. */
export function money(minor: number, currency: Currency = "USD"): string {
  const rounded = Math.round(minor);
  const neg = rounded < 0;
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (abs % 100).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${SYMBOL[currency]}${whole}.${cents}`;
}

/** Parse "10.5" into 1050. Returns NaN for bad input. */
export function parseMoney(value: string): number {
  const s = value.trim();
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return NaN;
  const [i, f = ""] = s.split(".");
  return Number(i) * 100 + Number(f.padEnd(2, "0"));
}

/** Convert USD cents to ZiG cents at a rate (ZiG per USD), rounded half away from zero. */
export function usdToZwg(usdMinor: number, rate: number): number {
  return Math.round(usdMinor * rate);
}
export function zwgToUsd(zwgMinor: number, rate: number): number {
  return Math.round(zwgMinor / rate);
}

/** Convert minor units between USD and ZiG at a rate (ZiG per 1 USD), rounding half away from zero. */
export function convert(minor: number, from: Currency, to: Currency, rate: number): number {
  if (from === to) return minor;
  return from === "USD" ? Math.round(minor * rate) : Math.round(minor / rate);
}

export function pct(n: number, digits = 1): string {
  return `${n.toFixed(digits)}%`;
}

const TZ = "Africa/Harare";

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function dateLong(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** YYYY-MM-DD in Harare time. */
export function harareDate(d: Date | string = new Date()): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("en-CA", { timeZone: TZ });
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const PERIODS = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This week"],
  ["month", "This month"],
  ["30d", "Last 30 days"],
  ["custom", "Custom"],
] as const;
export type Period = (typeof PERIODS)[number][0];

export function periodRange(p: Period, custom?: { from: string; to: string }): { from: string; to: string } {
  const today = harareDate();
  switch (p) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case "week": {
      const dow = new Date(`${today}T12:00:00Z`).getUTCDay() || 7; // Monday = 1
      return { from: addDays(today, 1 - dow), to: today };
    }
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
    case "custom":
      return custom ?? { from: addDays(today, -6), to: today };
    default:
      return { from: addDays(today, -29), to: today };
  }
}

export function inRange(iso: string, range: { from: string; to: string }): boolean {
  const d = harareDate(iso);
  return d >= range.from && d <= range.to;
}

export function firstName(full: string): string {
  return full.split(" ")[0] ?? full;
}

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Why Infinity Nexa rejected a subscription payment, as the shop reads it (BUG-30). */
export const REJECT_REASONS = {
  reference_not_found: "We could not find this reference on our statement",
  amount_wrong: "The amount received is different from the amount entered",
  duplicate: "This payment was already used",
  other: "Other",
} as const;

/** BUG-19/31: counts never include voided sales; voided ones are named beside them ("34 sales · 1 voided"). */
export function saleCount(completed: number, voided = 0): string {
  return `${completed} sale${completed === 1 ? "" : "s"}${voided ? ` · ${voided} voided` : ""}`;
}
