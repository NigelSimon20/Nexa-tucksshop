"use client";

import { useState } from "react";
import { PeriodPicker } from "@/components/PeriodPicker";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { addDays, harareDate, money, parseMoney, periodRange, type Period } from "@/lib/format";
import { toJpeg } from "@/lib/image";
import type { Currency, Expense } from "@/lib/types";

export default function ExpensesPage() {
  const { db, voidExpense } = useShop();
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState({ from: addDays(harareDate(), -6), to: harareDate() });
  const [adding, setAdding] = useState(false);
  const range = periodRange(period, custom);
  const list = db.expenses.filter((e) => e.date >= range.from && e.date <= range.to).sort((a, b) => b.date.localeCompare(a.date));
  const recorded = list.filter((e) => e.status === "recorded");
  const usdTotal = recorded.reduce((t, e) => t + e.amountUsdMinor, 0);

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle={recorded.length ? `${money(usdTotal)} in this period (ZiG expenses at the rate on their date)` : "Rent, ZESA, transport and other running costs"}
        actions={<Button onClick={() => setAdding(true)}>Record expense</Button>}
      />
      <div className="mb-4">
        <PeriodPicker period={period} setPeriod={setPeriod} custom={custom} setCustom={setCustom} />
      </div>
      <Card>
        {!list.length ? (
          <Empty title="No expenses in this period" />
        ) : (
          <Table head={["Date", "Category", "Description", "Paid by", "Amount", "In USD", ""]}>
            {list.map((e) => (
              <tr key={e.id} className={e.status === "voided" ? "text-slate-400" : ""}>
                <Td className="whitespace-nowrap">{e.date}</Td>
                <Td>{e.category}</Td>
                <Td>
                  <span className={e.status === "voided" ? "line-through" : ""}>{e.description}</span> {e.status === "voided" && <Badge tone="red">Cancelled: {e.voidReason}</Badge>}
                </Td>
                <Td>
                  {e.method}
                  {e.reference && <span className="text-xs text-slate-500"> · {e.reference}</span>}
                </Td>
                <Td className="font-semibold tabular">{money(e.amountMinor, e.currency)}</Td>
                <Td className="tabular">
                  {money(e.amountUsdMinor)}
                  {e.currency === "ZWG" && <span className="block text-xs text-slate-500">at {e.rate}</span>}
                </Td>
                <Td className="whitespace-nowrap text-right">
                  <PhotoLink expense={e} />
                  {e.status === "recorded" && (
                    <button
                      className="ml-3 font-semibold hover:underline"
                      onClick={() => {
                        const reason = prompt(`Why is ${e.number} being cancelled?`);
                        if (reason) voidExpense(e.id, reason);
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {adding && <AddExpense onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddExpense({ onClose }: { onClose: () => void }) {
  const { db, recordExpense } = useShop();
  const [f, setF] = useState({ date: harareDate(), category: db.expenseCategories[0] ?? "", description: "", currency: "USD" as Currency, amount: "", methodId: db.paymentMethods.find((x) => x.kind === "cash" && x.currency === "USD")?.id ?? "", reference: "" });
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useErrorAbout([f, photo]);
  const methods = db.paymentMethods.filter((m) => !m.currency || m.currency === f.currency);
  const m = db.paymentMethods.find((x) => x.id === f.methodId);

  const save = () =>
    void attempt(async () => {
      if (f.description.trim().length < 2) throw new Error("Say what the expense was for");
      const amountMinor = parseMoney(f.amount);
      if (Number.isNaN(amountMinor)) throw new Error("Enter an amount like 10 or 10.50");
      if (m?.requiresReference && !f.reference.trim()) throw new Error("Enter the payment reference");
      const jpeg = photo ? await toJpeg(photo) : null;
      await recordExpense({ date: f.date, category: f.category, description: f.description.trim(), currency: f.currency, amountMinor, method: m?.name ?? "", reference: f.reference.trim() || null }, jpeg);
    }, setError).then((ok) => ok && onClose());

  return (
    <Modal open onClose={onClose} title="Record expense">
      <div className="space-y-4">
        <ErrorText error={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date">
            <Input type="date" value={f.date} max={harareDate()} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Field>
          <Field label="Category">
            <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {db.expenseCategories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="What for">
          <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. ZESA tokens" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Currency">
            <Select value={f.currency} onChange={(e) => {
                const currency = e.target.value as Currency;
                setF({ ...f, currency, methodId: db.paymentMethods.find((x) => x.kind === "cash" && x.currency === currency)?.id ?? "" });
              }}
            >
              <option value="USD">USD</option>
              <option value="ZWG">ZiG</option>
            </Select>
          </Field>
          <Field label="Amount">
            <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </Field>
        </div>
        <Field label="Paid by">
          <Select value={f.methodId} onChange={(e) => setF({ ...f, methodId: e.target.value })}>
            {methods.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        {m?.requiresReference && (
          <Field label="Reference">
            <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          </Field>
        )}
        <Field label="Receipt photo (optional)" hint="Only owners and managers can see it.">
          <input type="file" accept="image/*" capture="environment" className="text-sm" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save expense</Button>
        </div>
      </div>
    </Modal>
  );
}

/** "Photo" opens the receipt photo; "Add photo" uploads one to an expense that has none (BUG-27). */
function PhotoLink({ expense }: { expense: Expense }) {
  const { expensePhotoUrl, attachExpensePhoto } = useShop();
  const [busy, setBusy] = useState(false);
  if (expense.attachmentPath) {
    return (
      <button
        className="font-semibold text-brand-600 hover:underline"
        onClick={() => {
          // Open the tab now (a popup after an await is blocked), then point it at the signed link.
          const tab = window.open("", "_blank");
          expensePhotoUrl(expense.attachmentPath!).then(
            (url) => tab && (tab.location.href = url),
            (e: Error) => {
              tab?.close();
              alert(e.message);
            },
          );
        }}
      >
        Photo
      </button>
    );
  }
  if (expense.status !== "recorded") return null;
  return (
    <label className="cursor-pointer font-semibold text-slate-600 hover:underline">
      {busy ? "Uploading…" : "Add photo"}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          toJpeg(f)
            .then((jpeg) => attachExpensePhoto(expense.id, jpeg))
            .catch((err: Error) => alert(err.message))
            .finally(() => setBusy(false));
        }}
      />
    </label>
  );
}
