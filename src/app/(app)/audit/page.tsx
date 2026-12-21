"use client";

import { useState } from "react";
import { Card, Empty, PageHeader, Select, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { userName } from "@/lib/data/selectors";
import { AUDIT_GROUPS, describeAudit } from "@/lib/audit";
import { dateTime } from "@/lib/format";

const GROUP_LABEL: Record<keyof typeof AUDIT_GROUPS, string> = {
  sales: "Voids and cancellations",
  stock: "Prices, costs and stock",
  money: "Cash, rate and payments",
  staff: "Staff and settings",
  subscription: "Subscription",
};

/** Who did what (SEC-8). Written by the database; nobody can edit it. */
export default function AuditPage() {
  const { db } = useShop();
  const [group, setGroup] = useState<keyof typeof AUDIT_GROUPS | "">("");
  const shown = db.audit.filter((e) => !group || (AUDIT_GROUPS[group] as readonly string[]).includes(e.action));

  return (
    <div>
      <PageHeader title="Audit log" subtitle="Voids, price and cost changes, rate changes, staff changes, payments and settings. Nobody can edit this list." />
      <Card
        title={`${shown.length} entries${db.audit.length >= 500 ? " (latest 500)" : ""}`}
        action={
          <Select value={group} onChange={(e) => setGroup(e.target.value as typeof group)} className="w-60" aria-label="Show">
            <option value="">Everything</option>
            {Object.entries(GROUP_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        }
      >
        {!shown.length ? (
          <Empty title="Nothing recorded yet" />
        ) : (
          <Table head={["When", "Who", "What"]}>
            {shown.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap">{dateTime(e.at)}</Td>
                <Td className="whitespace-nowrap">{e.userId ? userName(db, e.userId) : e.action.startsWith("subscription.") ? "Infinity Nexa" : "System"}</Td>
                <Td>{describeAudit(e, db)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
