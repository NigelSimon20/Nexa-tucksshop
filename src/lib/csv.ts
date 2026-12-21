import type { Currency } from "./types";

/** An amount in minor units: written to CSV as a plain number (268.00), its currency in the column header. */
export interface MoneyCell {
  minor: number;
  currency: Currency;
}
/** A percentage: written as a plain number, "(%)" in the column header. */
export interface PctCell {
  pct: number;
}
export type CsvCell = string | number | MoneyCell | PctCell | null | undefined;

export const isMoneyCell = (c: unknown): c is MoneyCell => typeof c === "object" && c !== null && "minor" in c;
export const isPctCell = (c: unknown): c is PctCell => typeof c === "object" && c !== null && "pct" in c;

/** Minor units to "1234.50" with integer arithmetic only (no float rounding, no thousands separator, no symbol). */
export function minorToPlain(minor: number): string {
  const m = Math.round(minor);
  const abs = Math.abs(m);
  return `${m < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

// BUG-23: a text cell that starts with one of these is read as a formula by Excel / Sheets / LibreOffice.
const FORMULA_START = /^[=+\-@\t\r]/;

/** Text cells that could run as a formula get a leading apostrophe. Numbers are written as they are. */
export function guardCell(c: string): string {
  return FORMULA_START.test(c) ? `'${c}` : c;
}

/** Undo guardCell when reading back a file we wrote. */
export function unguardCell(c: string): string {
  return c.length > 1 && c[0] === "'" && FORMULA_START.test(c.slice(1)) ? c.slice(1) : c;
}

function cellText(c: CsvCell): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "number") return String(c);
  if (isMoneyCell(c)) return minorToPlain(c.minor);
  if (isPctCell(c)) return c.pct.toFixed(1);
  return guardCell(c);
}

const quote = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/**
 * Rows to CSV text. The first row is the header: a column whose amounts are all in one currency gets
 * " (USD)" or " (ZiG)" added (BUG-22); a column with mixed currencies keeps its name, and the report must
 * then carry its own Currency column.
 */
export function toCsv(rows: CsvCell[][]): string {
  const [head, ...body] = rows;
  if (!head) return "";
  const header = head.map((h, i) => {
    const name = cellText(h);
    const cells = body.map((r) => r[i]);
    const money = new Set(cells.filter(isMoneyCell).map((c) => c.currency));
    if (money.size === 1) return `${name} (${[...money][0] === "ZWG" ? "ZiG" : "USD"})`;
    if (cells.some(isPctCell)) return `${name} (%)`;
    return name;
  });
  return [header, ...body.map((r) => r.map(cellText))].map((r) => r.map(quote).join(",")).join("\r\n");
}

/** Downloads a CSV with a UTF-8 byte order mark, so Excel shows "ZiG", names with accents and "−" correctly. */
export function downloadCsv(filename: string, rows: CsvCell[][]) {
  const blob = new Blob(["\uFEFF" + toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Minimal CSV parser (quoted fields, commas, newlines). */
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}
