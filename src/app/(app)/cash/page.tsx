"use client";

import { useState } from "react";
import { ShiftModal } from "@/components/till/ShiftModal";
import { Badge, Button, Card, Empty, Modal, PageHeader, StatCard, Table, Td } from "@/components/ui";
import { can, useShop } from "@/lib/data/store";
import { cashOnHand, expectedDrawer, userName } from "@/lib/data/selectors";
import { dateTime, money } from "@/lib/format";
import type { CashMovement, Currency, Shift } from "@/lib/types";

const KIND_LABEL: Record<CashMovement["kind"], string> = {
  sale: "Cash sale",
  change: "Change given",
  void: "Sale voided",
  debt_payment: "Debt collected",
  expense: "Expense",
  supplier_payment: "Supplier paid",
  float: "Float",
  drop: "Cash drop",
  petty_cash: "Petty cash",
  over_short: "Cash over/short",
};

export default function CashPage() {
  const { db, me } = useShop();
  const [view, setView] = useState<Shift | null>(null);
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
        actions={<Button onClick={() => setShiftModal(true)}>{myOpen ? "Close my shift" : "Open shift"}</Button>}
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
                  <Badge tone={s.status === "open" ? "blue" : "slate"}>{s.status}</Badge>
                </Td>
                <Td className="text-right">
                  <button className="font-semibold hover:underline" onClick={() => setView(s)}>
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
                  <Td>{KIND_LABEL[m.kind]}</Td>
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
              ["Expected now", view.status === "open" ? expectedDrawer(db, view) : view.expected],
              ["Counted", view.counted],
            ].map(([label, v]) => (
              <tr key={label as string}>
                <Td>{label as string}</Td>
                <Td className="tabular">{v ? money((v as Record<Currency, number>).USD) : "—"}</Td>
                <Td className="tabular">{v ? money((v as Record<Currency, number>).ZWG, "ZWG") : "—"}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-slate-500">Expected = float + the shift&apos;s cash movements (cash sales less change, debts collected in cash, cash paid out). EcoCash, card and bank payments never count as drawer cash.</p>
        </Modal>
      )}
      {shiftModal && <ShiftModal db={db} shift={myOpen} onClose={() => setShiftModal(false)} />}
    </div>
  );
}
