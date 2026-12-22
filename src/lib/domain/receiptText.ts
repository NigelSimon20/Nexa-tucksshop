// Round 2, Phase 6.6: the receipt as plain text, for WhatsApp receipts and 58/80 mm Bluetooth
// printers (ESC/POS). Same content as the on-screen receipt (src/components/Receipt.tsx).

import { dateLong, money } from "@/lib/format";
import { userName } from "@/lib/data/selectors";
import type { DB, Sale } from "@/lib/types";
import { lineTotal, qtyText } from "./units";

/** Characters per line: 32 on 58 mm paper, 48 on 80 mm. */
export function receiptColumns(width: "58" | "80"): number {
  return width === "80" ? 48 : 32;
}

/** Left text and right text on one line, the right side flush with the edge. */
function row(l: string, r: string, cols: number): string {
  const space = cols - l.length - r.length;
  if (space >= 1) return l + " ".repeat(space) + r;
  return `${l.slice(0, Math.max(0, cols - r.length - 1))} ${r}`;
}

function center(t: string, cols: number): string {
  if (t.length >= cols) return t;
  return " ".repeat(Math.floor((cols - t.length) / 2)) + t;
}

export function receiptLines(db: DB, sale: Sale, cols = receiptColumns(db.settings.receiptWidth)): string[] {
  const hr = "-".repeat(cols);
  const out: string[] = [center(db.shop.name, cols)];
  if (db.shop.address) out.push(center(db.shop.address, cols));
  out.push(center(`Tel ${db.shop.phone}`, cols));
  if (db.settings.vatRegistered) out.push(center(`TAX INVOICE${db.settings.tin ? ` TIN ${db.settings.tin}` : ""}`, cols));
  if (db.settings.trainingMode) out.push(center("*** TRAINING - NOT A RECEIPT ***", cols));
  out.push(hr, sale.number, dateLong(sale.at), `Served by ${userName(db, sale.cashierId)}`);
  const customer = sale.customerId ? db.customers.find((c) => c.id === sale.customerId) : null;
  if (customer) out.push(`Customer: ${customer.name}`);
  if (sale.status === "voided") out.push("*** VOIDED ***");
  out.push(hr);
  for (const i of sale.items) {
    out.push(i.name.slice(0, cols));
    out.push(row(`  ${qtyText(i.qty)} x ${money(i.unitPriceMinor)}`, money(lineTotal(i.qty, i.unitPriceMinor)), cols));
  }
  out.push(hr);
  if (sale.discountMinor > 0) out.push(row("Discount", `-${money(sale.discountMinor)}`, cols));
  out.push(row("TOTAL", money(sale.totalMinor), cols));
  for (const p of sale.payments) {
    out.push(row(p.methodName, money(p.amountMinor, p.currency), cols));
    if (p.reference) out.push(`  Ref ${p.reference}`);
  }
  if (sale.creditMinor > 0) out.push(row("On account", money(sale.creditMinor), cols));
  if (sale.changeMinor > 0) out.push(row("CHANGE", money(sale.changeMinor, sale.changeCurrency), cols));
  out.push(hr);
  if (db.settings.receiptFooter) out.push(db.settings.receiptFooter);
  out.push(center("Thank you", cols));
  if (!db.settings.vatRegistered) out.push("Not a fiscal tax invoice.");
  return out;
}

/** For WhatsApp: monospace, so the columns line up. */
export function receiptMessage(db: DB, sale: Sale): string {
  return "```\n" + receiptLines(db, sale).join("\n") + "\n```";
}

/** Printers speak a single-byte code page: keep to plain ASCII. */
export function asciiOnly(t: string): string {
  return t
    .replace(/[×]/g, "x")
    .replace(/[–—]/g, "-")
    .replace(/[·•]/g, ".")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "");
}

/** ESC/POS bytes: reset, the lines, feed, cut. */
export function escpos(lines: string[]): Uint8Array {
  const text = lines.map(asciiOnly).join("\n") + "\n";
  const body = new TextEncoder().encode(text);
  const init = [0x1b, 0x40]; // ESC @
  const tail = [0x1b, 0x64, 0x04, 0x1d, 0x56, 0x01]; // feed 4 lines, partial cut
  const out = new Uint8Array(init.length + body.length + tail.length);
  out.set(init, 0);
  out.set(body, init.length);
  out.set(tail, init.length + body.length);
  return out;
}
