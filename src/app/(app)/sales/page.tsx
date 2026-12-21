"use client";

import Link from "next/link";
import { SearchKeyed } from "@/components/SearchKeyed";
import { useState } from "react";
import { CashierSelect, PeriodPicker } from "@/components/PeriodPicker";
import { Badge, Card, Empty, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { can, useShop } from "@/lib/data/store";
import { userName } from "@/lib/data/selectors";
import { addDays, dateTime, harareDate, inRange, money, periodRange, saleCount, type Period } from "@/lib/format";

export default function SalesPage() {
  return <SearchKeyed>{(q) => <Sales initialPeriod={q.get("period") === "today" ? "today" : "week"} />}</SearchKeyed>;
}

function Sales({ initialPeriod }: { initialPeriod: Period }) {
  const { db, me } = useShop();
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const [custom, setCustom] = useState({ from: addDays(harareDate(), -6), to: harareDate() });
  const [cashier, setCashier] = useState(me?.role === "cashier" ? me.id : "");
  const [method, setMethod] = useState("");
  const [q, setQ] = useState("");
  const range = periodRange(period, custom);

  const sales = db.sales
    .filter((s) => inRange(s.at, range))
    .filter((s) => !cashier || s.cashierId === cashier)
    .filter((s) => !method || (method === "credit" ? s.creditMinor > 0 : s.payments.some((p) => p.methodId === method)))
    .filter((s) => !q || s.number.toLowerCase().includes(q.toLowerCase()) || s.payments.some((p) => p.reference?.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.at.localeCompare(a.at));
  const completed = sales.filter((s) => s.status === "completed");
  const total = completed.reduce((a, s) => a + s.totalMinor, 0);

  return (
    <div>
      <PageHeader title="Sales" subtitle={`${saleCount(completed.length, sales.length - completed.length)} · ${money(total)} (voided sales not counted)`} />
      <div className="mb-4 flex flex-wrap gap-2">
        <PeriodPicker period={period} setPeriod={setPeriod} custom={custom} setCustom={setCustom} />
        {can(me?.role, "manage") && <CashierSelect db={db} value={cashier} onChange={setCashier} />}
        <Select value={method} onChange={(e) => setMethod(e.target.value)} className="w-48" aria-label="Payment method">
          <option value="">All payment methods</option>
          {db.paymentMethods.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          <option value="credit">On credit</option>
        </Select>
        <Input aria-label="Search sales" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Receipt number or EcoCash reference" className="w-72" />
      </div>
      <Card>
        {!sales.length ? (
          <Empty title="No sales match" />
        ) : (
          <Table head={["Receipt", "Time", "Cashier", "Items", "Paid by", "Total", ""]} align={["left", "left", "left", "left", "left", "right", "right"]}>
            {sales.map((s) => (
              <tr key={s.id} className={s.status === "voided" ? "text-slate-400" : "hover:bg-slate-50"}>
                <Td className="font-medium">
                  {s.number} {s.status === "voided" && <Badge tone="red">Voided</Badge>}
                </Td>
                <Td>{dateTime(s.at)}</Td>
                <Td>{userName(db, s.cashierId)}</Td>
                <Td className="tabular">{s.items.reduce((a, i) => a + i.qty, 0)}</Td>
                <Td>{[...s.payments.map((p) => p.methodName), ...(s.creditMinor ? ["On credit"] : [])].join(" + ")}</Td>
                <Td className={`text-right font-semibold tabular ${s.status === "voided" ? "line-through" : ""}`}>{money(s.totalMinor)}</Td>
                <Td className="text-right">
                  <Link href={`/sales/${s.id}`} className="font-medium text-brand-600 hover:underline">
                    View
                  </Link>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
