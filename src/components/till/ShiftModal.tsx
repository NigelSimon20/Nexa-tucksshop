"use client";

import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, attempt } from "../ui";
import { useStore } from "@/lib/data/store";
import { expectedDrawer } from "@/lib/data/selectors";
import { dateTime, money, parseMoney } from "@/lib/format";
import type { DB, Shift } from "@/lib/types";

export function ShiftModal({ db, shift, onClose }: { db: DB; shift: Shift | null; onClose: () => void }) {
  const { openShift, closeShift } = useStore();
  const [usd, setUsd] = useState("");
  const [zwg, setZwg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const expected = shift ? expectedDrawer(db, shift) : null;
  const read = (v: string) => (v.trim() ? parseMoney(v) : 0);

  const submit = () => {
    const amounts = { USD: read(usd), ZWG: read(zwg) };
    if (Number.isNaN(amounts.USD) || Number.isNaN(amounts.ZWG)) return setError("Enter amounts like 10 or 10.50");
    void attempt(() => (shift ? closeShift(shift.id, amounts, expected!) : openShift(amounts)), setError).then((ok) => ok && onClose());
  };

  return (
    <Modal open onClose={onClose} title={shift ? `Close shift ${shift.number}` : "Open shift"}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          {shift
            ? `Opened ${dateTime(shift.openedAt)}. Count the cash in the drawer, per currency.`
            : "Count the float (starting cash) in the drawer, per currency."}
        </p>
        <ErrorText error={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label={shift ? "Counted USD" : "Float USD"} hint={expected ? `Expected ${money(expected.USD)}` : undefined}>
            <Input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label={shift ? "Counted ZiG" : "Float ZiG"} hint={expected ? `Expected ${money(expected.ZWG, "ZWG")}` : undefined}>
            <Input inputMode="decimal" value={zwg} onChange={(e) => setZwg(e.target.value)} placeholder="0.00" />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit}>{shift ? "Close shift" : "Open shift"}</Button>
        </div>
      </div>
    </Modal>
  );
}
