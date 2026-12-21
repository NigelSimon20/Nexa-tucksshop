"use client";

import Link from "next/link";
import { useState } from "react";
import { PeriodPicker } from "@/components/PeriodPicker";
import { Card, Empty, PageHeader, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { userName } from "@/lib/data/selectors";
import { addDays, dateTime, harareDate, inRange, money, periodRange, type Period } from "@/lib/format";

/** Items taken back from customers and the money paid back. Start a return from the sale's page. */
export default function ReturnsPage() {
  const { db } = useShop();
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState({ from: addDays(harareDate(), -6), to: harareDate() });
  const range = periodRange(period, custom);
  const list = db.returns.filter((r) => inRange(r.at, range));
  const total = list.reduce((t, r) => t + r.refundUsdMinor, 0);
  const saleNo = (id: string) => db.sales.find((s) => s.id === id)?.number ?? "—";
  const product = (id: string) => db.products.find((p) => p.id === id)?.name ?? "—";

  return (
    <div>
      <PageHeader title="Returns" subtitle={list.length ? `${list.length} returns, ${money(total)} refunded in this period` : "To take items back, open the sale and choose “Return items”."} />
      <div className="mb-4">
        <PeriodPicker period={period} setPeriod={setPeriod} custom={custom} setCustom={setCustom} />
      </div>
      <Card>
        {!list.length ? (
          <Empty title="No returns in this period" />
        ) : (
          <Table head={["Return", "When", "Sale", "Items", "Refund", "Reason", "By"]}>
            {list.map((r) => (
              <tr key={r.id}>
                <Td className="font-medium">{r.number}</Td>
                <Td className="whitespace-nowrap">{dateTime(r.at)}</Td>
                <Td>
                  <Link className="font-semibold hover:underline" href={`/sales/${r.saleId}`}>
                    {saleNo(r.saleId)}
                  </Link>
                </Td>
                <Td>{r.lines.map((l) => `${l.qty} × ${product(l.productId)}`).join(", ")}</Td>
                <Td className="whitespace-nowrap tabular">
                  {money(r.refundMinor, r.refundCurrency)}
                  <span className="block text-xs text-slate-500">{r.refundMethod}</span>
                </Td>
                <Td>{r.reason}</Td>
                <Td>{userName(db, r.userId)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
