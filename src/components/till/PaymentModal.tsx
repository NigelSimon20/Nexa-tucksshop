"use client";

import { useState } from "react";
import { checkPayments } from "@/lib/domain/payments";
import { Button, ErrorText, Input, Modal, Select, useErrorAbout } from "../ui";
import { cn, money, parseMoney } from "@/lib/format";
import type { Currency, Customer, DB, PaymentMethod, SalePayment } from "@/lib/types";

type Line = { key: number; method: PaymentMethod; amount: string; reference: string };

const USD_NOTES = [100, 200, 500, 1000, 2000, 5000];
const ZWG_NOTES = [1000, 2000, 5000, 10000, 20000];

export function PaymentModal({
  db,
  totalMinor,
  customer,
  onClose,
  onComplete,
}: {
  db: DB;
  totalMinor: number;
  customer: Customer | null;
  onClose: () => void;
  /** Returns an error message, or null on success. */
  onComplete: (payments: (SalePayment & { requiresRef?: boolean })[], changeCurrency: Currency) => Promise<string | null>;
}) {
  const rate = db.rates[0]?.rate ?? 1;
  const [lines, setLines] = useState<Line[]>([]);
  const [changeCurrency, setChangeCurrency] = useState<Currency>("USD");
  // BUG-16: a message about the payments goes away as soon as the payments change.
  const [error, setError] = useErrorAbout([lines, changeCurrency]);
  const [busy, setBusy] = useState(false);
  const [nextKey, setNextKey] = useState(1);

  // BUG-15: every line is checked as it is typed, by the database's rules.
  const check = checkPayments(
    lines.map((l) => ({ methodName: l.method.name, kind: l.method.kind, currency: l.method.currency ?? "USD", amountMinor: parseMoney(l.amount || "0"), requiresReference: l.method.requiresReference, reference: l.reference })),
    totalMinor,
    rate,
    changeCurrency,
  );
  const received = check.receivedMinor;
  const remaining = check.dueMinor;
  const change = check.changeMinor;
  const overpaid = check.ok && remaining === 0 && received > totalMinor;
  const fmtMinor = (minor: number) => (minor / 100).toFixed(2);

  const addMethod = (m: PaymentMethod, amountMinor?: number) => {
    const cur = m.currency ?? "USD";
    const due = cur === "USD" ? remaining : Math.round(remaining * rate);
    // Same cash currency tapped again via a quick note: add to that line.
    const existing = lines.find((l) => l.method.id === m.id && m.kind === "cash");
    if (existing && amountMinor) {
      setLines(lines.map((l) => (l === existing ? { ...l, amount: fmtMinor((parseMoney(l.amount || "0") || 0) + amountMinor) } : l)));
      return;
    }
    setLines([...lines, { key: nextKey, method: m, amount: fmtMinor(amountMinor ?? due), reference: "" }]);
    setNextKey(nextKey + 1);
    if (m.kind === "cash" && cur === "ZWG") setChangeCurrency("ZWG");
  };

  const cashUsd = db.paymentMethods.find((m) => m.kind === "cash" && m.currency === "USD")!;
  const cashZwg = db.paymentMethods.find((m) => m.kind === "cash" && m.currency === "ZWG")!;

  const complete = async () => {
    if (busy) return; // one tap, one sale
    setError(null);
    const payments = lines
      .map((l) => ({
        methodId: l.method.id,
        methodName: l.method.name,
        kind: l.method.kind,
        currency: (l.method.currency ?? "USD") as Currency,
        amountMinor: parseMoney(l.amount || "0"),
        reference: l.reference.trim() || undefined,
        requiresRef: l.method.requiresReference,
      }))
      .filter((p) => p.amountMinor > 0);
    if (!check.ok) return setError(check.lineErrors.find(Boolean) ?? "Check the payments");
    const missing = lines.find((_, i) => check.needsReference[i]);
    if (missing) return setError(`Enter the ${missing.method.name} reference`);
    if (!payments.length && !customer) return setError("Add a payment");
    setBusy(true);
    const err = await onComplete(payments, overpaid ? changeCurrency : "USD");
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <Modal open onClose={onClose} title="Take payment" wide="xl">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <div className="rounded-xl bg-navy-950 p-5 text-white">
            <div className="text-slate-300">Amount due</div>
            <div className="text-5xl font-bold tabular">{money(totalMinor)}</div>
            <div className="mt-1 text-slate-300">= {money(Math.round(totalMinor * rate), "ZWG")}</div>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Add a payment</div>
            <div className="grid grid-cols-2 gap-2">
              {db.paymentMethods.map((m) => (
                <Button key={m.id} variant="secondary" size="xl" onClick={() => addMethod(m)}>
                  {m.name}
                </Button>
              ))}
            </div>
          </div>
          {[
            [cashUsd, USD_NOTES, "USD"] as const,
            [cashZwg, ZWG_NOTES, "ZWG"] as const,
          ].map(([m, notes, cur]) => (
            <div key={m.id}>
              <div className="mb-1.5 text-sm text-slate-500">{m.name} — quick notes</div>
              <div className="flex flex-wrap gap-2">
                {notes.map((n) => (
                  <button key={n} onClick={() => addMethod(m, n)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold tabular hover:border-brand-600">
                    {money(n, cur)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Payments</div>
          <div className="space-y-2">
            {!lines.length && <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Choose how the customer is paying. You can split across several methods and currencies.</p>}
            {lines.map((l, i) => {
              const lineError = check.lineErrors[i];
              return (
                <div key={l.key} className={cn("space-y-2 rounded-xl border p-3", lineError ? "border-red-400 bg-red-50" : "border-slate-200")}>
                  <div className="flex items-center gap-2">
                    <span className="flex-1 whitespace-nowrap font-medium">{l.method.name}</span>
                    <Input
                      value={l.amount}
                      inputMode="decimal"
                      onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, amount: e.target.value } : x)))}
                      className={cn("w-28 text-right tabular", lineError && "border-red-500")}
                      aria-label={`${l.method.name} amount`}
                      aria-invalid={!!lineError}
                    />
                    <button onClick={() => setLines(lines.filter((x) => x.key !== l.key))} className="p-1 text-slate-500 hover:text-red-600" aria-label={`Remove ${l.method.name} payment`}>
                      ✕
                    </button>
                  </div>
                  {lineError && <p className="text-sm text-red-700">{lineError}</p>}
                  {l.method.requiresReference && (
                    <Input
                      placeholder="Transaction reference, e.g. MP261215.1402.H77321"
                      aria-label={`${l.method.name} reference`}
                      value={l.reference}
                      onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, reference: e.target.value } : x)))}
                      className={cn(check.needsReference[i] && "border-amber-500")}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-4 space-y-2 border-t border-slate-200 pt-4">
            <div className="flex justify-between">
              <span className="text-slate-600">Received</span>
              <span className="tabular">{money(received)}</span>
            </div>
            {!check.ok ? (
              <div className="flex justify-between text-lg font-semibold text-red-700">
                <span>Fix the payment marked in red</span>
                <span>No change</span>
              </div>
            ) : remaining > 0 ? (
              <div className="flex justify-between text-lg font-semibold">
                <span>{customer ? `Put on ${customer.name}'s account` : "Still due"}</span>
                <span className={cn("tabular", customer ? "text-amber-700" : "text-red-600")}>{money(remaining)}</span>
              </div>
            ) : (
              <div className="flex items-center justify-between text-lg font-semibold">
                <span>Change</span>
                <span className="flex items-center gap-2">
                  <Select value={changeCurrency} onChange={(e) => setChangeCurrency(e.target.value as Currency)} className="h-9 w-24" aria-label="Change currency">
                    <option value="USD">USD</option>
                    <option value="ZWG">ZiG</option>
                  </Select>
                  <span className="text-2xl font-bold tabular">{money(change, changeCurrency)}</span>
                </span>
              </div>
            )}
          </div>
          <div className="mt-4">
            <ErrorText error={error} />
          </div>
          <div className="mt-auto grid grid-cols-[1fr_2fr] gap-2 pt-4">
            <Button variant="secondary" size="xl" onClick={onClose}>
              Back
            </Button>
            <Button size="xl" onClick={() => void complete()} loading={busy} disabled={busy || !check.ok || (remaining > 0 && !customer)}>
              Complete sale
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
