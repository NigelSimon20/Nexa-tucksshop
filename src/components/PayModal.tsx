"use client";

import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select, attempt, useErrorAbout } from "./ui";
import { convert, harareDate, money, parseMoney } from "@/lib/format";
import type { Currency, PaymentEntry, PaymentMethod } from "@/lib/types";

const curLabel = (c: Currency) => (c === "ZWG" ? "ZiG" : "USD");

/**
 * Record a payment against a USD balance (a customer paying their debt, the shop paying a
 * supplier). The amount is typed in the chosen method's currency; the USD value it is worth at
 * today's rate is shown before saving, and the server stores both.
 */
export function PayModal({
  title,
  balanceMinor,
  methods,
  rate,
  onClose,
  onPay,
  creditOption,
  withDate,
}: {
  title: string;
  /** What is owed, in USD cents. */
  balanceMinor: number;
  methods: PaymentMethod[];
  /** ZiG per 1 USD today. */
  rate: number;
  onClose: () => void;
  onPay: (p: PaymentEntry) => unknown;
  /** Offer "record the extra as credit" when the payment is more than the balance. */
  creditOption?: boolean;
  withDate?: boolean;
}) {
  const first = methods[0];
  const inCurrency = (m: PaymentMethod | undefined) => (convert(Math.max(0, balanceMinor), "USD", m?.currency ?? "USD", rate) / 100).toFixed(2);
  const [methodId, setMethodId] = useState(first?.id ?? "");
  const [amount, setAmount] = useState(inCurrency(first));
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(harareDate());
  const [asCredit, setAsCredit] = useState(false);
  const [error, setError] = useErrorAbout([methodId, amount, reference, date, asCredit]);

  const method = methods.find((m) => m.id === methodId);
  const currency = method?.currency ?? "USD";
  const amountMinor = parseMoney(amount);
  const usd = Number.isNaN(amountMinor) ? 0 : convert(amountMinor, currency, "USD", rate);
  const over = usd > balanceMinor;

  const save = () =>
    void attempt(async () => {
      if (!method) throw new Error("Choose how it was paid");
      if (Number.isNaN(amountMinor) || amountMinor <= 0) throw new Error("Enter an amount above zero");
      if (method.requiresReference && !reference.trim()) throw new Error(`Enter the ${method.name} reference`);
      await onPay({ methodId: method.id, amountMinor, reference: reference.trim() || null, date, recordAsCredit: asCredit });
    }, setError).then((ok) => ok && onClose());

  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <p className="text-sm text-slate-600">Balance: {money(balanceMinor)}</p>
        <Field label="Paid by">
          <Select
            value={methodId}
            onChange={(e) => {
              const m = methods.find((x) => x.id === e.target.value);
              setMethodId(e.target.value);
              setAmount(inCurrency(m));
              setError(null);
            }}
          >
            {methods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`Amount (${curLabel(currency)})`} hint={currency === "ZWG" && usd > 0 ? `Worth ${money(usd)} at today's rate of ${rate} ZiG per US$1` : undefined}>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        {method?.requiresReference && (
          <Field label="Reference">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transaction reference" autoCapitalize="characters" />
          </Field>
        )}
        {withDate && (
          <Field label="Date paid">
            <Input type="date" value={date} max={harareDate()} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        {creditOption && over && (
          <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={asCredit} onChange={(e) => setAsCredit(e.target.checked)} />
            This is {money(usd - balanceMinor)} more than they owe. Record the extra as credit on their account.
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Record payment</Button>
        </div>
      </div>
    </Modal>
  );
}
