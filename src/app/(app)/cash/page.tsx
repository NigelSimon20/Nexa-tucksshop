"use client";

import { useState } from "react";
import { ShiftModal } from "@/components/till/ShiftModal";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, StatCard, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { can, useShop } from "@/lib/data/store";
import { cashOnHand, expectedDrawer, userName } from "@/lib/data/selectors";
import { dateTime, money, parseMoney } from "@/lib/format";
import type { CashMovement, Currency, Shift } from "@/lib/types";

const KIND_LABEL: Record<CashMovement["kind"], string> = {
  sale: "Cash sale",
  change: "Change given",
  void: "Sale voided",
  debt_payment: "Debt collected",
  expense: "Expense",
  supplier_payment: "Supplier paid",
  float: "Cash added",
  drop: "Cash taken out",
  petty_cash: "Petty cash",
  over_short: "Cash over/short",
  refund: "Refund (return)",
};

export default function CashPage() {
  const { db, me, explainShift, approveShift } = useShop();
  const [drawer, setDrawer] = useState(false);
  const [view, setView] = useState<Shift | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useErrorAbout([note]);
  const [shiftModal, setShiftModal] = useState(false);
  const cash = cashOnHand(db);
  const myOpen = db.shifts.find((s) => s.status === "open" && s.cashierId === me?.id) ?? null;
  const manager = can(me?.role, "manage");
  const visible = manager ? db.shifts : db.shifts.filter((s) => s.cashierId === me?.id);
  const recent = [...db.cashMovements].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);

  const diff = (s: Shift, c: Currency) => (s.counted && s.expected ? s.counted[c] - s.expected[c] : null);
  const diffText = (s: Shift) => {
    const parts = (["USD", "ZWG"] as Currency[]).map((c) => [c, diff(s, c)] as const).filter(([, d]) => d !== null && d !== 0);
    if (s.status === "open") return "—";
    if (!s.counted || !s.expected) return "—";
    if (!parts.length) return <Badge tone="green">Balanced</Badge>;
    return parts.map(([c, d]) => (
      <span key={c} className={`mr-2 tabular ${d! < 0 ? "text-red-600" : "text-emerald-700"}`}>
        {d! > 0 ? "+" : ""}
        {money(d!, c)}
      </span>
    ));
  };

  return (
    <div>
      <PageHeader
        title="Cash & shifts"
        subtitle="Till shifts, cash-ups and money taken out of the drawer"
        actions={
          <>
            {(manager || myOpen) && (
              <Button variant="secondary" onClick={() => setDrawer(true)}>
                Cash in / out
              </Button>
            )}
            <Button onClick={() => setShiftModal(true)}>{myOpen ? "Close my shift" : "Open shift"}</Button>
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {manager && (
          <>
            <StatCard label="Cash on hand (USD)" value={money(cash.USD)} sub="Every cash movement: sales, change, debts collected, expenses, suppliers paid" />
            <StatCard label="Cash on hand (ZiG)" value={money(cash.ZWG, "ZWG")} />
          </>
        )}
        <StatCard label="Open shifts" value={db.shifts.filter((s) => s.status === "open").length} />
        <StatCard label="Today's rate" value={`1 USD = ${db.rates[0]?.rate ?? "—"} ZiG`} />
      </div>
      <Card>
        {!visible.length ? (
          <Empty title="No shifts yet" />
        ) : (
          <Table head={["Shift", "Cashier", "Opened", "Closed", "Difference", "Status", ""]}>
            {visible.map((s) => (
              <tr key={s.id}>
                <Td className="font-medium">{s.number}</Td>
                <Td>{userName(db, s.cashierId)}</Td>
                <Td>{dateTime(s.openedAt)}</Td>
                <Td>{s.closedAt ? dateTime(s.closedAt) : "—"}</Td>
                <Td>{diffText(s)}</Td>
                <Td>
                  <ShiftStatus shift={s} />
                </Td>
                <Td className="text-right">
                  <button className="font-semibold hover:underline" onClick={() => { setNote(""); setError(null); setView(s); }}>
                    View
                  </button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {manager && (
        <Card title="Recent cash movements" className="mt-5">
          {!recent.length ? (
            <Empty title="No cash has moved yet" />
          ) : (
            <Table head={["When", "What", "Reference", "USD", "ZiG"]} align={["left", "left", "left", "right", "right"]}>
              {recent.map((m) => (
                <tr key={m.id}>
                  <Td className="whitespace-nowrap">{dateTime(m.at)}</Td>
                  <Td>
                    {KIND_LABEL[m.kind]}
                    {m.note && <span className="text-slate-500"> · {m.note}</span>}
                  </Td>
                  <Td>{m.ref}</Td>
                  <Td className={`text-right tabular ${m.amountMinor < 0 ? "text-red-600" : ""}`}>{m.currency === "USD" ? money(m.amountMinor) : ""}</Td>
                  <Td className={`text-right tabular ${m.amountMinor < 0 ? "text-red-600" : ""}`}>{m.currency === "ZWG" ? money(m.amountMinor, "ZWG") : ""}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
      {view && (
        <Modal open onClose={() => setView(null)} title={`Shift ${view.number}`}>
          <p className="mb-3 text-sm text-slate-600">
            {userName(db, view.cashierId)} · opened {dateTime(view.openedAt)}
            {view.closedAt && ` · closed ${dateTime(view.closedAt)}`}
          </p>
          <Table head={["", "USD", "ZiG"]}>
            {[
              ["Float", view.float],
              // Blind cash-up: the cashier counting does not see what is expected until the count is saved.
              ["Expected", view.status === "open" ? (manager && view.cashierId !== me?.id ? expectedDrawer(db, view) : null) : view.expected],
              ["Counted", view.counted],
            ].map(([label, v]) => (
              <tr key={label as string}>
                <Td>{label as string}</Td>
                <Td className="tabular">{v ? money((v as Record<Currency, number>).USD) : "—"}</Td>
                <Td className="tabular">{v ? money((v as Record<Currency, number>).ZWG, "ZWG") : "—"}</Td>
              </tr>
            ))}
          </Table>
          {view.status !== "open" && view.counted && view.expected && (view.counted.USD !== view.expected.USD || view.counted.ZWG !== view.expected.ZWG) && (
            <div className="mt-4 space-y-3 rounded-lg border border-slate-200 p-3 text-sm">
              <p>
                <span className="font-semibold">Reason: </span>
                {view.differenceReason ?? <span className="text-amber-700">not given yet</span>}
              </p>
              {view.approvedAt && (
                <p>
                  Approved by {userName(db, view.approvedBy ?? "")} on {dateTime(view.approvedAt)}
                  {view.approvalNote && ` · ${view.approvalNote}`}. Posted to cash and the P&amp;L as {money(view.overShortUsdMinor)} over/short.
                </p>
              )}
              <ErrorText error={error} />
              {view.status === "counted" && !view.differenceReason && (view.cashierId === me?.id || manager) && (
                <div className="flex gap-2">
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is the cash different?" aria-label="Reason for the difference" />
                  <Button onClick={() => void attempt(() => explainShift(view.id, note), setError).then((ok) => ok && setView(null))}>Save reason</Button>
                </div>
              )}
              {view.status === "counted" && view.differenceReason && manager && (
                <div className="space-y-2">
                  <Field label="Note (optional)">
                    <Input value={note} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                  <Button onClick={() => void attempt(() => approveShift(view.id, note), setError).then((ok) => ok && setView(null))}>Approve difference</Button>
                </div>
              )}
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">Expected = float + the shift&apos;s cash movements (cash sales less change, debts collected in cash, cash paid out). EcoCash, card and bank payments never count as drawer cash.</p>
        </Modal>
      )}
      {drawer && <DrawerModal manager={manager} onClose={() => setDrawer(false)} />}
      {shiftModal && <ShiftModal shift={myOpen} onClose={() => setShiftModal(false)} />}
    </div>
  );
}

function ShiftStatus({ shift }: { shift: Shift }) {
  if (shift.status === "open") return <Badge tone="blue">Open</Badge>;
  if (shift.status === "closed") return <Badge>Closed</Badge>;
  return <Badge tone="amber">{shift.differenceReason ? "Awaiting approval" : "Awaiting reason"}</Badge>;
}

/** Cash added to the drawer, taken out of it, or paid out as petty cash, with a note. */
function DrawerModal({ manager, onClose }: { manager: boolean; onClose: () => void }) {
  const { cashDrawer } = useShop();
  const [kind, setKind] = useState<"float" | "drop" | "petty_cash">("drop");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useErrorAbout([kind, currency, amount, note]);
  const save = () =>
    void attempt(() => {
      const minor = parseMoney(amount);
      if (Number.isNaN(minor) || minor <= 0) throw new Error("Enter an amount like 10 or 10.50");
      return cashDrawer(kind, currency, minor, note.trim());
    }, setError).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title="Cash in or out of the drawer">
      <div className="space-y-4">
        <ErrorText error={error} />
        <Field label="What is it?">
          <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="drop">Taking cash out (to the safe or the bank)</option>
            <option value="float">Adding cash (float or change)</option>
            {manager && <option value="petty_cash">Petty cash paid out</option>}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Currency">
            <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
              <option value="USD">USD</option>
              <option value="ZWG">ZiG</option>
            </Select>
          </Field>
          <Field label="Amount">
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <Field label="Note" hint={kind === "petty_cash" ? "Money spent on the business is better recorded as an expense paid in cash." : undefined}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Banked at CBZ" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}
