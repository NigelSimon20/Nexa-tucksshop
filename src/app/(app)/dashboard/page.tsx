"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BarChart } from "@/components/BarChart";
import { SetupChecklist } from "@/components/SetupChecklist";
import { NavLink } from "@/components/Shell";
import { CashierSelect, PeriodPicker } from "@/components/PeriodPicker";
import { Badge, Card, Empty, StatCard, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { profitForPeriod } from "@/lib/domain/profit";
import {
  byMethod,
  cashOnHand,
  dailySeries,
  owedByCustomers,
  owedToSuppliers,
  productStats,
  slowMovers,
  stockValue,
  userName,
} from "@/lib/data/selectors";
import { addDays, dateTime, firstName, harareDate, inRange, money, periodRange, pct, saleCount, type Period } from "@/lib/format";

export default function DashboardPage() {
  const { db, me } = useShop();
  const [period, setPeriod] = useState<Period>("30d");
  const [custom, setCustom] = useState({ from: addDays(harareDate(), -6), to: harareDate() });
  const [cashier, setCashier] = useState("");
  const range = periodRange(period, custom);

  const profit = useMemo(() => profitForPeriod(db, range, cashier || undefined), [db, range.from, range.to, cashier]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = profit.summary;
  const voided = db.sales.filter((x) => x.status === "voided" && inRange(x.at, range) && (!cashier || x.cashierId === cashier)).length;
  const stats = productStats(s.sales);
  const cash = cashOnHand(db);
  const restock = db.products
    .filter((p) => p.stock <= p.reorderAt)
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name))
    .slice(0, 10);
  const recent = [...s.sales].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);

  const whatsapp = () => {
    const text = `${db.shop.name} — ${range.from} to ${range.to}\nSales: ${money(s.revenue)} (${s.count} sales)\nGross profit: ${money(profit.gross)}\nExpenses: ${money(profit.expenses)}\nStock losses: ${money(profit.lossValue)}\nNet: ${money(profit.net)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Hello, {firstName(me!.fullName)}</h1>
          <p className="text-sm text-subtle">
            {range.from} to {range.to} (Harare time)
          </p>
        </div>
        <Link href="/till" className="rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700">
          Open till
        </Link>
      </div>

      <SetupChecklist />

      <div className="flex flex-wrap gap-2">
        <PeriodPicker period={period} setPeriod={setPeriod} custom={custom} setCustom={setCustom} />
        <CashierSelect db={db} value={cashier} onChange={setCashier} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Sales" value={money(s.revenue)} sub={`${saleCount(s.count, voided)} · avg ${money(s.avg)}`} />
        <StatCard
          label="Gross profit"
          value={money(profit.gross)}
          tone="green"
          sub={profit.returnsValue ? `After ${money(profit.returnsValue)} of returns` : `${pct(s.margin)} margin · cost of goods ${money(s.cost)}`}
        />
        <StatCard label="Expenses" value={money(profit.expenses)} sub={cashier ? "Not split by cashier" : `Stock losses ${money(profit.lossValue)}`} />
        <StatCard
          label="Net operating profit"
          value={money(profit.net)}
          tone={profit.net >= 0 ? "green" : "red"}
          sub={cashier ? "This cashier's gross profit" : "Same figure as the Profit and loss report"}
        />
        <StatCard label="Stock value (cost)" value={money(stockValue(db))} />
        <StatCard label="Customers owe you" value={money(owedByCustomers(db))} />
        <StatCard label="You owe suppliers" value={money(owedToSuppliers(db))} />
        <StatCard label="Cash on hand (recorded)" value={`${money(cash.USD)} + ${money(cash.ZWG, "ZWG")}`} sub="Each till's last count (or float), plus every cash movement since" />
      </div>

      <div className="flex justify-end">
        <button onClick={whatsapp} className="text-sm font-semibold text-link hover:underline">
          Share summary on WhatsApp
        </button>
      </div>

      <Card title="Sales over the period">
        <BarChart data={dailySeries(s.sales, range)} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Money received, by method">
          {s.sales.length ? (
            <>
              <Table head={["Method", "Payments", "Received"]}>
                {byMethod(s.sales).map((r) => (
                  <tr key={r.label}>
                    <Td>{r.label}</Td>
                    <Td className="tabular">{r.count}</Td>
                    <Td className="tabular">{money(r.amount, r.currency)}</Td>
                  </tr>
                ))}
              </Table>
              <p className="mt-3 text-xs text-subtle">
                Each currency is shown separately and never added together. Cash tendered is shown in full; change handed back is a separate line.
              </p>
            </>
          ) : (
            <Empty title="No sales in this period" />
          )}
        </Card>
        <Card
          title="Needs restocking"
          action={
            <NavLink href="/stock" className="text-sm text-link hover:underline">
              All stock
            </NavLink>
          }
        >
          {restock.length ? (
            <ul className="divide-y divide-line text-sm">
              {restock.map((p) => (
                <li key={p.id} className="flex items-center justify-between py-2">
                  <span>{p.name}</span>
                  {p.stock <= 0 ? <Badge tone="red">Out</Badge> : <Badge tone="amber">{p.stock} left</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Everything is well stocked" />
          )}
        </Card>
        <Card title="Top sellers (quantity)">
          <Table head={["Product", "Sold", "Revenue"]}>
            {[...stats]
              .sort((a, b) => b.qty - a.qty)
              .slice(0, 5)
              .map((r) => (
                <tr key={r.productId}>
                  <Td>{r.name}</Td>
                  <Td className="tabular">{r.qty}</Td>
                  <Td className="tabular">{money(r.revenue)}</Td>
                </tr>
              ))}
          </Table>
        </Card>
        <Card title="Most profitable">
          <Table head={["Product", "Profit", "Margin"]}>
            {[...stats]
              .sort((a, b) => b.profit - a.profit)
              .slice(0, 5)
              .map((r) => (
                <tr key={r.productId}>
                  <Td>{r.name}</Td>
                  <Td className="tabular">{money(r.profit)}</Td>
                  <Td className="tabular">{pct(r.margin, 2)}</Td>
                </tr>
              ))}
          </Table>
        </Card>
        <Card
          title="Slow-moving stock"
          action={
            <Link href="/reports?r=slow" className="text-sm text-link hover:underline">
              Report
            </Link>
          }
        >
          <Table head={["Product", "In stock", "Money tied up"]}>
            {slowMovers(db)
              .slice(0, 5)
              .map((r) => (
                <tr key={r.product.id}>
                  <Td>{r.product.name}</Td>
                  <Td className="tabular">{r.product.stock}</Td>
                  <Td className="tabular">{money(r.tiedUp)}</Td>
                </tr>
              ))}
          </Table>
        </Card>
      </div>

      <Card
        title="Recent sales"
        action={
          <Link href="/sales" className="text-sm text-link hover:underline">
            All sales
          </Link>
        }
      >
        {recent.length ? (
          <Table head={["Receipt", "Time", "Cashier", "Paid by", "Total"]} align={["left", "left", "left", "left", "right"]}>
            {recent.map((x) => (
              <tr key={x.id} className="hover:bg-surface-2">
                <Td>
                  <Link href={`/sales/${x.id}`} className="font-medium hover:underline">
                    {x.number}
                  </Link>
                </Td>
                <Td>{dateTime(x.at)}</Td>
                <Td>{userName(db, x.cashierId)}</Td>
                <Td>{x.creditMinor ? "On credit" : x.payments.map((p) => p.methodName).join(" + ")}</Td>
                <Td className="text-right font-semibold tabular">{money(x.totalMinor)}</Td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty title="No sales yet">Open the till to make your first sale.</Empty>
        )}
      </Card>
    </div>
  );
}
