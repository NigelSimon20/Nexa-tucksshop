// Checks the till's payment lines as they are typed (BUG-15), by the same rules as complete_sale():
// electronic payments (EcoCash, card, bank) are applied first and may not be more than what is still
// due, because change only ever comes out of the cash drawer; cash comes after, and any excess is
// change, worked out in the change currency.

import type { Currency, PaymentKind } from "../types";
import { convert, money } from "../format";

export interface PayLine {
  methodName: string;
  kind: PaymentKind;
  currency: Currency;
  /** In the line's currency; NaN when what was typed is not an amount. */
  amountMinor: number;
  requiresReference: boolean;
  reference: string;
}

export interface PaymentCheck {
  /** Per line: why it can't be used as typed, or null. */
  lineErrors: (string | null)[];
  /** Per line: a reference is still needed. */
  needsReference: boolean[];
  /** USD value of everything typed. */
  receivedMinor: number;
  /** USD still to pay (0 when paid in full). */
  dueMinor: number;
  /** Change to hand back, in the change currency. 0 whenever any line is invalid. */
  changeMinor: number;
  /** All lines are usable (the sale may still be short: see dueMinor). */
  ok: boolean;
}

export function checkPayments(lines: PayLine[], totalMinor: number, rate: number, changeCurrency: Currency): PaymentCheck {
  const toUsd = (l: PayLine) => (l.currency === "USD" ? l.amountMinor : Math.round(l.amountMinor / rate));
  const lineErrors: (string | null)[] = lines.map((l) => (Number.isNaN(l.amountMinor) || l.amountMinor < 0 ? "Enter an amount like 10 or 10.50" : null));
  const needsReference = lines.map((l) => l.kind !== "cash" && l.requiresReference && l.amountMinor > 0 && !l.reference.trim());

  let remaining = totalMinor;
  lines.forEach((l, i) => {
    if (l.kind === "cash" || lineErrors[i]) return;
    const v = toUsd(l);
    if (v > remaining + 1) {
      lineErrors[i] = `${l.methodName} is more than the amount still due (${money(Math.max(0, remaining))}). Change can only come from cash.`;
      return;
    }
    remaining -= Math.min(v, remaining);
  });
  lines.forEach((l, i) => {
    if (l.kind === "cash" && !lineErrors[i]) remaining -= toUsd(l);
  });

  const ok = lineErrors.every((e) => e === null);
  const receivedMinor = lines.reduce((t, l, i) => t + (lineErrors[i] && Number.isNaN(l.amountMinor) ? 0 : toUsd(l)), 0);
  let changeMinor = 0;
  if (ok && remaining < 0) {
    const tendered = lines.reduce((t, l) => t + convert(l.amountMinor, l.currency, changeCurrency, rate), 0);
    changeMinor = Math.max(0, tendered - convert(totalMinor, "USD", changeCurrency, rate));
  }
  return { lineErrors, needsReference, receivedMinor, dueMinor: Math.max(0, remaining), changeMinor, ok };
}
