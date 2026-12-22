"use client";

// Phase 6.7: the first-day checklist on the owner's dashboard, until everything is done or the
// owner hides it.

import { NavLink } from "@/components/Shell";
import { useSyncExternalStore } from "react";
import { Card } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { setupChecklist } from "@/lib/domain/setup";

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

export function SetupChecklist() {
  const { db, me } = useShop();
  const key = `nexa-setup-hidden-${db.shop.code}`;
  const hidden = useSyncExternalStore(subscribe, () => localStorage.getItem(key) === "1", () => true);
  if (me?.role !== "owner" || hidden) return null;
  const steps = setupChecklist(db);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  return (
    <Card
      title={`First day: ${done} of ${steps.length} done`}
      action={
        <button
          className="text-sm text-link hover:underline"
          onClick={() => {
            localStorage.setItem(key, "1");
            listeners.forEach((l) => l());
          }}
        >
          Hide
        </button>
      }
    >
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-3">
            <span aria-hidden className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-bold ${s.done ? "bg-emerald-600 text-white" : "border border-line-strong"}`}>
              {s.done ? "✓" : ""}
            </span>
            <span className="flex-1">
              {s.done ? (
                <span className="text-muted line-through">{s.label}</span>
              ) : (
                <NavLink href={s.href} className="font-semibold text-link hover:underline">
                  {s.label}
                </NavLink>
              )}
              <span className="sr-only">{s.done ? " (done)" : " (to do)"}</span>
              {!s.done && <span className="block text-sm text-muted">{s.hint}</span>}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
