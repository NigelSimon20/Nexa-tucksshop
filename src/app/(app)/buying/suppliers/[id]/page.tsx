"use client";

import Link from "next/link";
import { use, useState } from "react";
import { PayModal } from "@/components/PayModal";
import { PeriodPicker } from "@/components/PeriodPicker";
import { Button, Card, Empty, PageHeader, StatCard, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { currentRate, paymentLabel, supplierMethods } from "@/lib/data/selectors";
import { addDays, dateTime, harareDate, money, periodRange, type Period } from "@/lib/format";
import type { SupplierLedgerEntry } from "@/lib/types";

const KIND_LABEL: Record<SupplierLedgerEntry["kind"], string> = {
  opening: "Opening balance",
  purchase: "Goods received",
  payment: "Payment",
  return: "Returned to supplier",
};

/** Supplier statement: what you owed at the start, purchases, payments and returns, what you owe at the end. */
export default function SupplierStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { db, paySupplier } = useShop();
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState({ from: addDays(harareDate(), -29), to: harareDate() });
  const [paying, setPaying] = useState(false);
  const supplier = db.suppliers.find((s) => s.id === id);
  if (!supplier) return <Empty title="Supplier not found" />;

  const range = periodRange(period, custom);
  const all = db.supplierLedger.filter((e) => e.supplierId === id).sort((a, b) => a.at.localeCompare(b.at));
  const before = all.filter((e) => harareDate(e.at) < range.from);
  const inPeriod = all.filter((e) => harareDate(e.at) >= range.from && harareDate(e.at) <= range.to);
  const opening = before.reduce((t, e) => t + e.amountMinor, 0);
  const sum = (kinds: SupplierLedgerEntry["kind"][]) => inPeriod.filter((e) => kinds.includes(e.kind)).reduce((t, e) => t + e.amountMinor, 0);
  const purchases = sum(["purchase", "opening"]);
  const payments = -sum(["payment"]);
  const returns = -sum(["return"]);
  const rows = inPeriod.map((e, i) => ({ ...e, balance: opening + inPeriod.slice(0, i + 1).reduce((t, x) => t + x.amountMinor, 0) }));
  const closing = rows.at(-1)?.balance ?? opening;

  return (
    <div className="print-area">
      <PageHeader
        title={supplier.name}
        subtitle={`${supplier.phone} · supplier statement ${range.from} to ${range.to}`}
        actions={
          <>
            <Link href="/buying" className="inline-flex h-10 items-center rounded-lg border border-line-strong bg-surface px-4 text-sm font-semibold">
              Buying
            </Link>
            <Button variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
            {supplier.balanceMinor > 0 && <Button onClick={() => setPaying(true)}>Record payment</Button>}
          </>
        }
      />
      <div className="mb-4">
        <PeriodPicker period={period} setPeriod={setPeriod} custom={custom} setCustom={setCustom} />
      </div>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Opening balance" value={money(opening)} />
        <StatCard label="Purchases" value={money(purchases)} />
        <StatCard label="Payments" value={money(payments)} />
        <StatCard label="Returns" value={money(returns)} />
        <StatCard label="Closing balance" value={money(closing)} tone={closing > 0 ? "amber" : undefined} />
      </div>
      <Card title="Account history">
        {!inPeriod.length ? (
          <Empty title="Nothing in this period" />
        ) : (
          <Table head={["Date", "Details", "Purchases", "Payments and returns", "Balance"]} align={["left", "left", "right", "right", "right"]}>
            <tr>
              <Td>{range.from}</Td>
              <Td className="text-subtle">Brought forward</Td>
              <Td />
              <Td />
              <Td className="text-right font-semibold tabular">{money(opening)}</Td>
            </tr>
            {rows.map((e) => (
              <tr key={e.id}>
                <Td>{dateTime(e.at)}</Td>
                <Td>{e.kind === "payment" ? paymentLabel(e) : `${KIND_LABEL[e.kind]}${e.ref ? ` · ${e.ref}` : ""}`}</Td>
                <Td className="text-right tabular">{e.amountMinor > 0 ? money(e.amountMinor) : ""}</Td>
                <Td className="text-right tabular text-emerald-700">{e.amountMinor < 0 ? money(-e.amountMinor) : ""}</Td>
                <Td className="text-right font-semibold tabular">{money(e.balance)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {paying && (
        <PayModal
          title={`Pay ${supplier.name}`}
          balanceMinor={supplier.balanceMinor}
          methods={supplierMethods(db)}
          rate={currentRate(db)}
          withDate
          onClose={() => setPaying(false)}
          onPay={(p) => paySupplier(supplier.id, p)}
        />
      )}
    </div>
  );
}
