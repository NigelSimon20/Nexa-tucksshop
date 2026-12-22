"use client";

import Link from "next/link";
import { Badge, Button, Card, Empty, PageHeader } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { cn, dateTime } from "@/lib/format";

const LABEL = { low_stock: ["Low stock", "amber"], out_of_stock: ["Out of stock", "red"], credit: ["Credit", "amber"], subscription: ["Subscription", "blue"], shift: ["Shift", "slate"], approval: ["To approve", "amber"], void: ["Void", "red"], discount: ["Discount", "amber"] } as const;

export default function NotificationsPage() {
  const { db, markRead } = useShop();
  const unread = db.notifications.filter((n) => !n.read).length;
  const list = [...db.notifications].sort((a, b) => Number(a.read) - Number(b.read) || b.at.localeCompare(a.at));

  return (
    <div className="max-w-3xl">
      <PageHeader title="Notifications" subtitle={`${unread} unread`} actions={unread > 0 && <Button variant="secondary" onClick={() => void markRead()}>Mark all as read</Button>} />
      <Card bodyClassName="p-0">
        {!list.length ? (
          <Empty title="No notifications" />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((n) => {
              const [label, tone] = LABEL[n.kind];
              return (
                <li key={n.id} className={cn("flex items-start gap-3 px-4 py-3", !n.read && "bg-brand-50/50", n.resolvedAt && "text-subtle")}>
                  <span className={cn("mt-2 h-2 w-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand-600")} />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{n.title}</span>
                      {n.resolvedAt ? <Badge tone="green">{n.kind === "approval" || n.kind === "shift" ? "Done" : "Back in stock"}</Badge> : <Badge tone={tone}>{label}</Badge>}
                    </div>
                    <p className="text-sm text-muted">{n.body}</p>
                    <p className="mt-0.5 text-xs text-subtle">{dateTime(n.at)}</p>
                  </div>
                  <div className="flex shrink-0 gap-3 text-sm">
                    {n.href && (
                      <Link href={n.href} onClick={() => void markRead(n.id)} className="font-semibold text-link hover:underline">
                        Open
                      </Link>
                    )}
                    {!n.read && (
                      <button onClick={() => void markRead(n.id)} className="text-subtle hover:underline">
                        Mark read
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
