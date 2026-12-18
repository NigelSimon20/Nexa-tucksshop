"use client";

import Link from "next/link";
import { use, useState } from "react";
import { PayModal } from "@/components/PayModal";
import { Button, Card, Empty, PageHeader, StatCard, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { currentRate, settlementMethods } from "@/lib/data/selectors";
import { dateTime, money } from "@/lib/format";
import type { CustomerLedgerEntry } from "@/lib/types";

/** "Payment · EcoCash (ZiG) ZiG15.00 at 30 · MP261218.1000.A1" */
function paymentDetails(r: CustomerLedgerEntry): string {
  if (r.amountOriginalMinor === undefined) return `Payment · ${r.ref}`;
  const asPaid = r.currency === "ZWG" ? ` ${money(r.amountOriginalMinor, "ZWG")} at ${r.rate}` : "";
  return ["Payment", `${r.method ?? ""}${asPaid}`, r.reference].filter(Boolean).join(" · ");
}

export default function CustomerStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { db, receiveCustomerPayment } = useShop();
  const [paying, setPaying] = useState(false);
  const c = db.customers.find((x) => x.id === id);
  if (!c) return <Empty title="Customer not found" />;

  const entries = db.customerLedger.filter((e) => e.customerId === id).sort((a, b) => a.at.localeCompare(b.at));
  const rows = entries.map((e, i) => ({ ...e, balance: entries.slice(0, i + 1).reduce((t, x) => t + x.amountMinor, 0) }));

  const share = () => {
    const lines = rows.slice(-10).map((r) => `${dateTime(r.at)}  ${r.kind === "sale" ? "Bought" : "Paid"} ${money(Math.abs(r.amountMinor))}`);
    const text = `${db.shop.name}\nStatement for ${c.name}\n${lines.join("\n")}\nBalance owing: ${money(c.balanceMinor)}`;
    window.open(`https://wa.me/${c.phone.replace(/^0/, "263").replace(/\s/g, "")}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };

  return (
    <div className="print-area">
      <PageHeader
        title={c.name}
        subtitle={`${c.phone} · statement`}
        actions={
          <>
            <Link href="/customers" className="inline-flex h-10 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold">
              All customers
            </Link>
            <Button variant="secondary" onClick={share}>
              Send on WhatsApp
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
            {c.balanceMinor > 0 && <Button onClick={() => setPaying(true)}>Receive payment</Button>}
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Owes" value={money(c.balanceMinor)} tone={c.balanceMinor > 0 ? "amber" : undefined} />
        <StatCard label="Credit limit" value={money(c.creditLimitMinor)} sub={`${money(Math.max(0, c.creditLimitMinor - c.balanceMinor))} still available`} />
        <StatCard label="Last payment" value={c.lastPaymentAt ? dateTime(c.lastPaymentAt) : "—"} />
      </div>
      <Card title="Account history">
        {!rows.length ? (
          <Empty title="No credit sales or payments yet" />
        ) : (
          <Table head={["Date", "Details", "Bought on credit", "Paid", "Balance"]} align={["left", "left", "right", "right", "right"]}>
            {rows.map((r) => {
              const sale = r.kind === "sale" ? db.sales.find((s) => s.number === r.ref) : null;
              return (
                <tr key={r.id}>
                  <Td>{dateTime(r.at)}</Td>
                  <Td>
                    {sale ? (
                      <Link href={`/sales/${sale.id}`} className="hover:underline">
                        {r.ref} · {sale.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                      </Link>
                    ) : (
                      paymentDetails(r)
                    )}
                  </Td>
                  <Td className="text-right tabular">{r.amountMinor > 0 ? money(r.amountMinor) : ""}</Td>
                  <Td className="text-right tabular text-emerald-700">{r.amountMinor < 0 ? money(-r.amountMinor) : ""}</Td>
                  <Td className="text-right font-semibold tabular">{money(r.balance)}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      {paying && (
        <PayModal
          title={`Payment from ${c.name}`}
          balanceMinor={c.balanceMinor}
          methods={settlementMethods(db)}
          rate={currentRate(db)}
          creditOption
          onClose={() => setPaying(false)}
          onPay={(p) => receiveCustomerPayment(c.id, p)}
        />
      )}
    </div>
  );
}
