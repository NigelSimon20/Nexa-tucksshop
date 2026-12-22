"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PayModal } from "@/components/PayModal";
import { Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { can, useShop } from "@/lib/data/store";
import { currentRate, owedByCustomers, settlementMethods } from "@/lib/data/selectors";
import { dateTime, money, parseMoney } from "@/lib/format";
import type { Customer } from "@/lib/types";
import { customerDebt, daysOwing, debtReminder } from "@/lib/domain/debt";
import { waLink } from "@/lib/domain/owner";

export default function CustomersPage() {
  return (
    <Suspense>
      <Customers />
    </Suspense>
  );
}

function Customers() {
  const { db, me, receiveCustomerPayment } = useShop();
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [owing, setOwing] = useState(false);
  // Phase 6.5: the weekly notification links here with ?overdue=1.
  const [overdue, setOverdue] = useState(params.get("overdue") === "1");
  const debt = (c: Customer) => customerDebt(db.customerLedger, c.id, 30);
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [paying, setPaying] = useState<Customer | null>(null);

  const list = db.customers
    .filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.phone.replace(/\s/g, "").includes(q.replace(/\s/g, "")))
    .filter((c) => !owing || c.balanceMinor > 0)
    .filter((c) => !overdue || (c.balanceMinor > 0 && debt(c).overdueMinor > 0))
    .sort((a, b) => (overdue ? debt(b).overdueMinor - debt(a).overdueMinor : 0) || a.name.localeCompare(b.name));

  return (
    <div>
      <PageHeader title="Customers" subtitle={`Owed to you: ${money(owedByCustomers(db))}`} actions={<Button onClick={() => setEditing("new")}>Add customer</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <Input aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone" className="w-80" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={owing} onChange={(e) => setOwing(e.target.checked)} />
          Only customers who owe
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} />
          Owing for more than 30 days
        </label>
      </div>
      <Card>
        {!list.length ? (
          <Empty title="No customers match" />
        ) : (
          <Table head={["Customer", "Phone", "Owes", "Owing since", "Credit limit", "Last payment", ""]}>
            {list.map((c) => {
              const d = debt(c);
              const days = c.balanceMinor > 0 ? daysOwing(d) : null;
              return (
              <tr key={c.id}>
                <Td className="font-medium">{c.name}</Td>
                <Td>{c.phone}</Td>
                <Td className={`font-semibold tabular ${c.balanceMinor > 0 ? "text-amber-700" : ""}`}>{money(c.balanceMinor)}</Td>
                <Td className={days !== null && days > 30 ? "font-semibold text-red-700" : ""}>
                  {days === null ? "—" : `${days} day${days === 1 ? "" : "s"}`}
                  {d.overdueMinor > 0 && <span className="block text-xs">{money(d.overdueMinor)} over 30 days</span>}
                </Td>
                <Td className="tabular">{money(c.creditLimitMinor)}</Td>
                <Td>{c.lastPaymentAt ? dateTime(c.lastPaymentAt) : "—"}</Td>
                <Td className="space-x-4 whitespace-nowrap text-right">
                  {c.balanceMinor > 0 && (
                    <button className="font-semibold hover:underline" onClick={() => setPaying(c)}>
                      Receive payment
                    </button>
                  )}
                  {c.balanceMinor > 0 && c.phone && (
                    <a
                      className="font-semibold text-emerald-800 hover:underline"
                      target="_blank"
                      rel="noopener"
                      aria-label={`Remind ${c.name} on WhatsApp`}
                      href={waLink(c.phone, debtReminder({ shopName: db.shop.name, shopPhone: db.shop.phone, customerName: c.name, balanceMinor: c.balanceMinor, days }))}
                    >
                      Remind
                    </a>
                  )}
                  <Link href={`/customers/${c.id}`} className="font-semibold hover:underline">
                    Statement
                  </Link>
                  {can(me?.role, "manage") && (
                    <button className="font-semibold hover:underline" onClick={() => setEditing(c)}>
                      Edit
                    </button>
                  )}
                </Td>
              </tr>
              );
            })}
          </Table>
        )}
      </Card>
      {editing && <CustomerModal customer={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {paying && (
        <PayModal
          title={`Payment from ${paying.name}`}
          balanceMinor={paying.balanceMinor}
          methods={settlementMethods(db)}
          rate={currentRate(db)}
          creditOption
          onClose={() => setPaying(null)}
          onPay={(p) => receiveCustomerPayment(paying.id, p)}
        />
      )}
    </div>
  );
}

function CustomerModal({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const { saveCustomer } = useShop();
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [limit, setLimit] = useState(customer ? (customer.creditLimitMinor / 100).toFixed(2) : "20.00");
  const [error, setError] = useErrorAbout([name, phone, limit]);
  const save = () =>
    void attempt(async () => {
      if (name.trim().length < 2) throw new Error("Enter the customer's name");
      const l = parseMoney(limit);
      if (Number.isNaN(l)) throw new Error("Credit limit must be a number");
      await saveCustomer({ id: customer?.id, name: name.trim(), phone: phone.trim(), creditLimitMinor: l });
    }, setError).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title={customer ? "Edit customer" : "Add customer"}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Phone" hint="Used for WhatsApp statements">
          <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="Credit limit (USD)" hint="The till refuses credit beyond this amount">
          <Input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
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
