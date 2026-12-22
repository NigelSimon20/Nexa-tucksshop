"use client";

import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select, attempt, useErrorAbout } from "../ui";
import { useShop } from "@/lib/data/store";
import { currentRate } from "@/lib/data/selectors";
import { convert, money } from "@/lib/format";
import type { Sale } from "@/lib/types";
import { lineTotal } from "@/lib/domain/units";
import { qtyChars, qtyText } from "@/lib/domain/units";

/** How many of each sale line can still come back. */
export function returnable(sale: Sale, returns: { saleId: string; lines: { saleItemId: string; qty: number }[] }[]) {
  const back = new Map<string, number>();
  for (const r of returns) if (r.saleId === sale.id) for (const l of r.lines) back.set(l.saleItemId, (back.get(l.saleItemId) ?? 0) + l.qty);
  return sale.items.map((i) => ({ item: i, left: i.qty - (back.get(i.id ?? "") ?? 0) }));
}

/**
 * Take back some of a sale's items. The refund is each line's share of what was paid (a discount
 * is shared out), shown here the same way the database works it out.
 */
export function ReturnModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const { db, returnSale } = useShop();
  const lines = returnable(sale, db.returns);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("");
  const [methodId, setMethodId] = useState(db.paymentMethods.find((m) => m.kind === "cash" && m.currency === "USD")?.id ?? "");
  const [error, setError] = useErrorAbout([qty, reason, methodId]);
  const subtotal = sale.items.reduce((t, i) => t + lineTotal(i.qty, i.unitPriceMinor), 0);
  const chosen = lines.map(({ item }) => ({ item, n: Math.max(0, Number(qty[item.line ?? 0] ?? 0) || 0) })).filter((x) => x.n > 0);
  const value = chosen.reduce((t, { item, n }) => t + Math.round((n * item.unitPriceMinor * sale.totalMinor) / Math.max(subtotal, 1)), 0);
  const method = db.paymentMethods.find((m) => m.id === methodId);
  const currency = method?.currency ?? "USD";
  const customer = sale.customerId ? db.customers.find((c) => c.id === sale.customerId) : null;

  const save = () =>
    void attempt(() => {
      if (!chosen.length) throw new Error("Choose what is coming back");
      if (reason.trim().length < 3) throw new Error("Give a reason for the return");
      return returnSale(sale.id, chosen.map(({ item, n }) => ({ line: item.line ?? 0, qty: n })), reason.trim(), methodId === "account" ? null : methodId);
    }, setError).then((ok) => ok && onClose());

  return (
    <Modal open onClose={onClose} title={`Return items from ${sale.number}`}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <div className="divide-y divide-line">
          {lines.map(({ item, left }) => (
            <div key={item.line} className="flex items-center justify-between gap-3 py-2">
              <span className="flex-1">
                {item.name} <span className="text-sm text-subtle">· {qtyText(left)} of {qtyText(item.qty)} can come back</span>
              </span>
              <Input
                inputMode={db.products.find((p) => p.id === item.productId)?.decimalQty ? "decimal" : "numeric"}
                className="w-20 text-right"
                aria-label={`${item.name} returned`}
                disabled={left <= 0}
                value={qty[item.line ?? 0] ?? ""}
                onChange={(e) => {
                  const v = qtyChars(e.target.value, db.products.find((p) => p.id === item.productId)?.decimalQty);
                  setQty({ ...qty, [item.line ?? 0]: v === "" || v.endsWith(".") ? v : String(Math.min(left, Number(v))) });
                }}
              />
            </div>
          ))}
        </div>
        <Field label="Reason">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Bread was stale" />
        </Field>
        <Field label="Pay back by">
          <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
            {customer && <option value="account">Take it off {customer.name}&apos;s account</option>}
            {db.paymentMethods
              .filter((m) => m.kind !== "credit")
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </Select>
        </Field>
        <p className="text-sm">
          Refund <strong>{money(value)}</strong>
          {methodId !== "account" && currency === "ZWG" && (
            <>
              {" "}
              = <strong>{money(convert(value, "USD", "ZWG", currentRate(db)), "ZWG")}</strong> at today&apos;s rate
            </>
          )}
          . The items go back into stock.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Record return</Button>
        </div>
      </div>
    </Modal>
  );
}
