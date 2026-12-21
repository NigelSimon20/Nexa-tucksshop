"use client";

import { useState } from "react";
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { daysLeft } from "@/lib/data/selectors";
import { REJECT_REASONS, dateTime, money, parseMoney } from "@/lib/format";
import type { Currency } from "@/lib/types";

const OPTIONS = [
  [1, 500, "1 month — US$5.00"],
  [3, 1500, "3 months — US$15.00"],
  [12, 5000, "12 months — US$50.00 (2 months free)"],
] as const;

export default function SubscriptionPage() {
  const { db, submitSubscriptionPayment } = useShop();
  const [months, setMonths] = useState(1);
  const [method, setMethod] = useState("EcoCash");
  const [reference, setReference] = useState("");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [amount, setAmount] = useState("");
  const [error, setError] = useErrorAbout([months, method, reference, currency, amount]);
  const [sent, setSent] = useState(false);
  const price = OPTIONS.find((o) => o[0] === months)![1];
  const left = daysLeft(db.shop.trialEndsAt);
  const history = db.subscriptionPayments.filter((p) => p.shopId === db.shop.id);
  const status = db.shop.subscriptionStatus;

  const submit = () => {
    setSent(false);
    const amountMinor = amount ? parseMoney(amount) : currency === "USD" ? price : Math.round(price * (db.rates[0]?.rate ?? 1));
    if (Number.isNaN(amountMinor)) return setError("Enter the amount like 5 or 5.00");
    void attempt(() => submitSubscriptionPayment({ method, reference, months, currency, amountMinor }), setError).then((ok) => {
      if (!ok) return;
      setReference("");
      setAmount("");
      setSent(true);
    });
  };

  return (
    <div className="max-w-4xl">
      <PageHeader title="Subscription" />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Status</div>
          <div className="mt-2">
            <Badge tone={status === "active" ? "green" : status === "trial" ? "blue" : "red"}>{status === "trial" ? "Free trial" : status === "active" ? "Active" : status === "past_due" ? "Payment due" : "Expired"}</Badge>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{status === "trial" ? "Trial ends" : "Paid until"}</div>
          <div className="mt-1 text-2xl font-bold tabular">{db.shop.trialEndsAt}</div>
          <div className="text-sm text-slate-500">{left} days left</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Tuckshop plan</div>
          <div className="mt-1 text-2xl font-bold">US$5.00/month</div>
          <div className="text-sm text-slate-500">or US$50.00/year · 2 users · 300 products</div>
        </div>
      </div>

      <Card title="Pay for your subscription" className="mb-5">
        <ol className="mb-5 list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>
            {process.env.NEXT_PUBLIC_ECOCASH_MERCHANT
              ? `Send the amount to EcoCash merchant ${process.env.NEXT_PUBLIC_ECOCASH_MERCHANT} (Infinity Nexa).`
              : "Ask Infinity Nexa for the EcoCash merchant number or bank details, then send the amount."}
          </li>
          <li>Enter the reference from the EcoCash or bank confirmation message below.</li>
          <li>Infinity Nexa checks the payment and extends your subscription. Paying early never loses days.</li>
        </ol>
        <div className="space-y-4">
          <ErrorText error={error} />
          {sent && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Sent. We will confirm it shortly.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What are you paying for?">
              <Select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                {OPTIONS.map(([m, , l]) => (
                  <option key={m} value={m}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Paid by">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option>EcoCash</option>
                <option>InnBucks</option>
                <option>Bank transfer</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr]">
            <Field label="Payment reference" hint="From the confirmation SMS, e.g. MP261214.1530.A12345">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
            <Field label="Currency">
              <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                <option value="USD">USD</option>
                <option value="ZWG">ZiG</option>
              </Select>
            </Field>
            <Field label="Amount paid">
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={currency === "USD" ? (price / 100).toFixed(2) : ((price * (db.rates[0]?.rate ?? 1)) / 100).toFixed(2)} />
            </Field>
          </div>
          <Button onClick={submit}>Send payment for checking</Button>
        </div>
      </Card>

      <Card title="Payment history">
        <Table head={["Date", "Method", "Reference", "Period", "Amount", "Status"]}>
          {history.map((p) => (
            <tr key={p.id}>
              <Td>{dateTime(p.at)}</Td>
              <Td>{p.method}</Td>
              <Td className="font-mono text-xs">{p.reference}</Td>
              <Td>{p.months} mo</Td>
              <Td className="tabular">{money(p.amountMinor, p.currency)}</Td>
              <Td>
                <Badge tone={p.status === "confirmed" ? "green" : p.status === "pending" ? "amber" : "red"}>
                  {p.status === "pending" ? "Being checked" : p.status === "confirmed" ? "Confirmed" : p.status === "rejected" ? "Rejected" : "Reversed"}
                </Badge>
                {p.status === "rejected" && (
                  <div className="mt-1 text-xs text-red-700">
                    {p.decisionReason ? REJECT_REASONS[p.decisionReason] : ""}
                    {p.decisionNote && `${p.decisionReason ? ". " : ""}${p.decisionNote}`}
                  </div>
                )}
                {p.status === "reversed" && <div className="mt-1 text-xs text-red-700">{p.reverseReason}</div>}
                {p.status === "confirmed" && p.paidUntil && <div className="mt-1 text-xs text-slate-500">Paid until {p.paidUntil}</div>}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
