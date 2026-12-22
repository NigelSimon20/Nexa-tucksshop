"use client";

import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, attempt, useErrorAbout } from "../ui";
import { useStore } from "@/lib/data/store";
import { dateTime, money, parseMoney } from "@/lib/format";
import type { CloseShiftResult, Currency, Shift } from "@/lib/types";
import { shiftDifferenceMessage, waLink } from "@/lib/domain/owner";

/**
 * Open a shift, or close one with a blind count (BUG-09): the cashier enters what is in the drawer
 * without seeing what is expected. Only after the count is saved does the database say what was
 * expected; a difference then needs a reason, and an owner or manager approves it.
 */
export function ShiftModal({ shift: opened, onClose }: { shift: Shift | null; onClose: () => void }) {
  const { openShift, closeShift, explainShift, db, me } = useStore();
  // RT-06: keep the shift the dialog was opened for. Saving the count reloads the shifts, and the
  // page's "open shift" then becomes null; following it turned this dialog into "Open shift".
  const [shift] = useState(opened);
  const [usd, setUsd] = useState("");
  const [zwg, setZwg] = useState("");
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<CloseShiftResult | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useErrorAbout([usd, zwg, reason]);
  const read = (v: string) => (v.trim() ? parseMoney(v) : 0);

  const submit = () => {
    const amounts = { USD: read(usd), ZWG: read(zwg) };
    if (Number.isNaN(amounts.USD) || Number.isNaN(amounts.ZWG)) return setError("Enter amounts like 10 or 10.50");
    if (!shift) return void attempt(() => openShift(amounts), setError).then((ok) => ok && onClose());
    void attempt(async () => {
      const r = await closeShift(shift.id, amounts);
      if (r.status === "closed") onClose();
      else setResult(r);
    }, setError);
  };

  const explain = () => {
    if (!shift) return;
    if (!reason.trim()) return setError("Say why the cash is different");
    void attempt(() => explainShift(shift.id, reason.trim()), setError).then((ok) => {
      if (!ok) return;
      // Phase 6.2: offer a WhatsApp message to the owner, if the shop asked for it.
      if (db?.settings.shiftDifferenceWhatsApp) setSent(true);
      else onClose();
    });
  };

  if (shift && result && sent && db) {
    const text = shiftDifferenceMessage({ shopName: db.shop.name, shiftNumber: shift.number, cashier: me?.fullName ?? "", result, reason: reason.trim() });
    return (
      <Modal open onClose={onClose} title={`Shift ${shift.number} sent for approval`}>
        <div className="space-y-4">
          <p className="text-sm text-muted">Tell the owner now: WhatsApp opens with the message written; press Send.</p>
          <pre className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm">{text}</pre>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Done
            </Button>
            <a href={waLink(db.settings.ownerWhatsApp, text)} target="_blank" rel="noopener" className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800">
              Tell the owner on WhatsApp
            </a>
          </div>
        </div>
      </Modal>
    );
  }

  if (shift && result) {
    const lines = (["USD", "ZWG"] as Currency[]).filter((c) => result.difference[c] !== 0);
    return (
      <Modal open onClose={onClose} title={`Shift ${shift.number} counted`}>
        <div className="space-y-4">
          <p className="text-sm text-muted">Your count is saved. It is different from what the drawer should hold:</p>
          <ul className="space-y-1 text-sm">
            {lines.map((c) => (
              <li key={c}>
                Expected {money(result.expected[c], c)}, counted {money(result.expected[c] + result.difference[c], c)}:{" "}
                <strong className={result.difference[c] < 0 ? "text-red-600" : "text-emerald-700"}>
                  {result.difference[c] < 0 ? "short" : "over"} {money(Math.abs(result.difference[c]), c)}
                </strong>
              </li>
            ))}
          </ul>
          <ErrorText error={error} />
          <Field label="Why is it different?" hint="An owner or manager will see this and approve the difference.">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Gave too much change to a customer" />
          </Field>
          <div className="flex justify-end">
            <Button onClick={explain}>Send for approval</Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title={shift ? `Close shift ${shift.number}` : "Open shift"}>
      <div className="space-y-4">
        <p className="text-sm text-muted">
          {shift
            ? `Opened ${dateTime(shift.openedAt)}. Count the cash in the drawer, per currency. You will see what was expected once your count is saved, and it can't be changed after that.`
            : "Count the float (starting cash) in the drawer, per currency."}
        </p>
        <ErrorText error={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label={shift ? "Counted USD" : "Float USD"}>
            <Input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label={shift ? "Counted ZiG" : "Float ZiG"}>
            <Input inputMode="decimal" value={zwg} onChange={(e) => setZwg(e.target.value)} placeholder="0.00" />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit}>{shift ? "Save my count" : "Open shift"}</Button>
        </div>
      </div>
    </Modal>
  );
}
