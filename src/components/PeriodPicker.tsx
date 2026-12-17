"use client";

import { Input, Segmented, Select } from "./ui";
import { PERIODS, type Period } from "@/lib/format";
import type { DB } from "@/lib/types";

export function PeriodPicker({
  period,
  setPeriod,
  custom,
  setCustom,
}: {
  period: Period;
  setPeriod: (p: Period) => void;
  custom: { from: string; to: string };
  setCustom: (c: { from: string; to: string }) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented options={PERIODS} value={period} onChange={setPeriod} />
      {period === "custom" && (
        <div className="flex items-center gap-2">
          <Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="w-40" aria-label="From" />
          <span className="text-slate-500">to</span>
          <Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="w-40" aria-label="To" />
        </div>
      )}
    </div>
  );
}

export function CashierSelect({ db, value, onChange }: { db: DB; value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-48" aria-label="Cashier">
      <option value="">All cashiers</option>
      {db.users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.fullName}
        </option>
      ))}
    </Select>
  );
}
