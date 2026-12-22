// Plain-language lines for the audit log page (SEC-8). Each entry keeps the row before and after;
// this says what changed in a sentence a shop owner can read.

import type { AuditEntry, DB } from "./types";
import { money } from "./format";

export const AUDIT_GROUPS = {
  sales: ["sale.void", "expense.void"],
  stock: ["product.create", "product.price", "product.cost_correction", "stock.adjust", "stock_take.approve", "stock_take.reject"],
  money: ["shift.approve", "customer.payment", "supplier.payment", "rate.set", "cash.drawer", "cash.override", "sale.return", "supplier.return"],
  staff: ["staff.add", "staff.update", "staff.remove", "shop.settings", "shop.start_fresh"],
  subscription: ["subscription.confirm", "subscription.reject", "subscription.reverse"],
} as const;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => Number(v ?? 0);

/** What changed between two rows, for the fields that matter, as "field: old → new". */
function changes(before: Row | null, after: Row | null, fields: string[]): string {
  return fields
    .filter((f) => JSON.stringify(before?.[f]) !== JSON.stringify(after?.[f]))
    .map((f) => `${f.replace(/_/g, " ")}: ${str(before?.[f]) || "—"} → ${str(after?.[f]) || "—"}`)
    .join("; ");
}

export function describeAudit(e: AuditEntry, db: Pick<DB, "products" | "customers" | "suppliers"> & Partial<Pick<DB, "returns">>): string {
  const a = (e.after ?? {}) as Row;
  const b = (e.before ?? {}) as Row;
  const product = (id: unknown) => db.products.find((p) => p.id === id)?.name ?? "a product";
  switch (e.action) {
    case "sale.void":
      return `Voided sale ${str(a.number)} (${money(num(a.total_minor))}): ${str(a.void_reason)}`;
    case "expense.void":
      return `Cancelled expense ${str(a.number)} (${money(num(a.amount_minor), a.currency === "ZWG" ? "ZWG" : "USD")}): ${str(a.void_reason)}`;
    case "product.create":
      return `Added product ${str(a.name)} at ${money(num(a.price_minor))}`;
    case "product.price":
      return `Price of ${str(a.name)}: ${money(num(b.price_minor))} → ${money(num(a.price_minor))}`;
    case "product.cost_correction":
      return `Cost of ${product(a.product_id)}: ${money(num(a.old_cost_minor))} → ${money(num(a.new_cost_minor))} (${money(num(a.value_minor))} on ${str(a.qty)} in stock)${a.note ? `: ${str(a.note)}` : ""}`;
    case "stock.adjust":
      return `Stock ${num(a.qty) > 0 ? "+" : ""}${str(a.qty)} ${product(a.product_id)} (${str(a.reason).replace("_", " ")})${a.note ? `: ${str(a.note)}` : ""}`;
    case "stock_take.approve":
    case "stock_take.reject":
      return `${e.action.endsWith("approve") ? "Approved" : "Rejected"} stock take ${str(a.number)}${a.decision_note ? `: ${str(a.decision_note)}` : ""}`;
    case "shift.approve":
      return `Approved cash-up of shift ${str(a.number)}: ${money(num(a.over_short_usd_minor))} over/short. Reason given: ${str(a.difference_reason)}`;
    case "cash.drawer":
      return `${a.kind === "float" ? "Added" : a.kind === "drop" ? "Took out" : "Paid out as petty cash"} ${money(Math.abs(num(a.amount_minor)), a.currency === "ZWG" ? "ZWG" : "USD")}: ${str(a.note)}`;
    case "sale.return": {
      // RT-14: entries written before the fix logged the return before its amount was set (0.00);
      // the return itself has the real refund.
      const r = num(a.refund_minor) ? null : db.returns?.find((x) => x.id === e.entityId);
      const refund = r ? r.refundMinor : num(a.refund_minor);
      const currency = (r ? r.refundCurrency : a.refund_currency) === "ZWG" ? "ZWG" : "USD";
      return `Return ${str(a.number)}: refunded ${money(refund, currency)} by ${str(a.refund_method)}. ${str(a.reason)}`;
    }
    case "cash.override":
      return `Paid out ${money(Math.abs(num(a.amount_minor)), a.currency === "ZWG" ? "ZWG" : "USD")} (${str(a.kind).replace("_", " ")} ${str(a.ref)}) with only ${money(num(b.in_drawer), b.currency === "ZWG" ? "ZWG" : "USD")} in the drawer. Reason: ${str(a.reason)}`;
    case "supplier.return":
      return `Returned goods worth ${money(num(a.total_minor))} to ${db.suppliers.find((x) => x.id === a.supplier_id)?.name ?? "a supplier"} (${str(a.number)})`;
    case "rate.set":
      return `Set the rate to 1 USD = ${str(a.rate)} ZiG`;
    case "customer.payment":
      return `Debt payment ${money(-num(a.amount_minor))} from ${db.customers.find((c) => c.id === a.customer_id)?.name ?? "a customer"} by ${str(a.method)}${a.reference ? ` (${str(a.reference)})` : ""}`;
    case "supplier.payment":
      return `Paid ${money(-num(a.amount_minor))} to ${db.suppliers.find((x) => x.id === a.supplier_id)?.name ?? "a supplier"} by ${str(a.method)}${a.reference ? ` (${str(a.reference)})` : ""}`;
    case "staff.add":
      return `Added ${str(a.full_name)} as ${str(a.role)}`;
    case "staff.remove":
      return `Removed ${str(b.full_name)}`;
    case "staff.update":
      return b.must_change_password === false && a.must_change_password === true
        ? `Reset the password of ${str(a.full_name)}`
        : `Changed ${str(a.full_name)}: ${changes(b, a, ["role", "status", "full_name"]) || "password reset"}`;
    case "shop.start_fresh":
      return `Started fresh: removed ${num(b.sales)} practice sale(s), ${num(b.shifts)} shift(s), ${num(b.expenses)} expense(s) and ${num(b.deliveries)} deliveries; stock and balances set to zero`;
    case "shop.settings": {
      const s = changes(b, a, ["name", "phone", "address", "expense_categories"]);
      const settings = changes((b.settings ?? {}) as Row, (a.settings ?? {}) as Row, ["receiptWidth", "maxDiscountPct", "requireShift", "receiptFooter", "vatRegistered", "tin"]);
      return `Changed shop settings: ${[s, settings].filter(Boolean).join("; ") || "no visible change"}`;
    }
    case "subscription.confirm":
      return `Infinity Nexa confirmed subscription payment ${str(a.reference)}`;
    case "subscription.reject":
      return `Infinity Nexa rejected subscription payment ${str(a.reference)}`;
    case "subscription.reverse":
      return `Infinity Nexa reversed subscription payment ${str(a.reference)}: ${str(a.reverse_reason)}`;
    default:
      return `${e.action} on ${e.entity}`;
  }
}
