"use client";

import { useState } from "react";
import { ShiftModal } from "@/components/till/ShiftModal";
import { Badge, Button, Card, Empty, Modal, PageHeader, StatCard, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { cashOnHand, expectedDrawer, userName } from "@/lib/data/selectors";
import { dateTime, money } from "@/lib/format";
import type { Currency, Shift } from "@/lib/types";

export default function CashPage() {
  const { db, me } = useShop();
  const [view, setView] = useState<Shift | null>(null);
  const [shiftModal, setShiftModal] = useState(false);
  const cash = cashOnHand(db);
  const myOpen = db.shifts.find((s) => s.status === "open" && s.cashierId === me?.id) ?? null;
  const visible = me?.role === "cashier" ? db.shifts.filter((s) => s.cashierId === me.id) : db.shifts;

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
        <StatCard label="Cash on hand (USD)" value={money(cash.USD)} sub="Recorded in, minus change and cash expenses" />
        <StatCard label="Cash on hand (ZiG)" value={money(cash.ZWG, "ZWG")} />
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
          <p className="mt-3 text-xs text-slate-500">Expected = float + cash taken − change given. EcoCash, card and bank payments never count as drawer cash.</p>
        </Modal>
      )}
      {shiftModal && <ShiftModal db={db} shift={myOpen} onClose={() => setShiftModal(false)} />}
    </div>
  );
}
