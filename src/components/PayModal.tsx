"use client";

import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select, attempt } from "./ui";
import { money, parseMoney } from "@/lib/format";

export const PAYMENT_LABELS = ["Cash (USD)", "Cash (ZiG)", "EcoCash (USD)", "EcoCash (ZiG)", "Bank transfer"];

export function PayModal({ title, max, onClose, onPay, methods }: { title: string; max: number; onClose: () => void; onPay: (amountMinor: number, method: string) => unknown; methods?: string[] }) {
  const [amount, setAmount] = useState((max / 100).toFixed(2));
  const [method, setMethod] = useState(methods?.[0] ?? "Cash (USD)");
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <p className="text-sm text-slate-600">Balance: {money(max)}</p>
        <Field label="Amount (USD)">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        {methods && (
          <Field label="Paid by">
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {methods.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          </Field>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void attempt(() => onPay(parseMoney(amount), method), setError).then((ok) => ok && onClose())}>Record payment</Button>
        </div>
      </div>
    </Modal>
  );
}
