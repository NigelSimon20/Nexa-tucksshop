"use client";

import { useState } from "react";
import { StockCountModal } from "@/components/stock/StockCountModal";
import { Badge, Button, Card, Empty, PageHeader, Table, Td } from "@/components/ui";
import { can, useShop } from "@/lib/data/store";
import { dateTime } from "@/lib/format";

/**
 * Stock count for every role (BUG-25). Cashiers count blind: they never see the system quantities,
 * and an owner or manager approves the count on the Stock page before stock changes.
 */
export default function CountPage() {
  const { db, me } = useShop();
  const [counting, setCounting] = useState(false);
  const mine = db.stockTakes.filter((t) => t.userId === me?.id);

  return (
    <div>
      <PageHeader title="Stock count" subtitle="Count the shelves. A manager approves the count before stock changes." actions={<Button onClick={() => setCounting(true)}>New count</Button>} />
      <Card title="My counts">
        {!mine.length ? (
          <Empty title="No counts yet" />
        ) : (
          <Table head={["Number", "When", "Status", "Note"]}>
            {mine.map((t) => (
              <tr key={t.id}>
                <Td className="font-medium">{t.number}</Td>
                <Td>{dateTime(t.at)}</Td>
                <Td>
                  <Badge tone={t.status === "submitted" ? "amber" : t.status === "approved" ? "green" : "red"}>
                    {t.status === "submitted" ? "Waiting for approval" : t.status === "approved" ? "Approved" : "Rejected"}
                  </Badge>
                </Td>
                <Td>{t.decisionNote ?? ""}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {counting && <StockCountModal blind={!can(me?.role, "manage")} onClose={() => setCounting(false)} />}
    </div>
  );
}
