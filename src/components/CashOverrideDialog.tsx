"use client";

// RT-02: when the database refuses a cash-out because the drawer doesn't hold that much, an owner
// or manager can still pay it with a reason. The reason goes to the audit log.

import { useEffect, useRef, useState } from "react";
import { Button, ErrorText, Field, Input, Modal } from "@/components/ui";
import { setCashOverrideHandler } from "@/lib/data/store";

export function CashOverrideDialog() {
  const [ask, setAsk] = useState<{ message: string } | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const resolver = useRef<((r: string | null) => void) | null>(null);

  useEffect(() => {
    setCashOverrideHandler(
      (message) =>
        new Promise((resolve) => {
          resolver.current = resolve;
          setReason("");
          setError(null);
          setAsk({ message });
        }),
    );
    return () => setCashOverrideHandler(null);
  }, []);

  const finish = (r: string | null) => {
    resolver.current?.(r);
    resolver.current = null;
    setAsk(null);
  };

  return (
    <Modal open={!!ask} onClose={() => finish(null)} title="Not enough cash in the drawer">
      <p className="text-sm">{ask?.message}.</p>
      <p className="mt-2 text-sm text-slate-600">
        As an owner or manager you can still pay it out. Say why the drawer is short; this goes in the audit log.
      </p>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim().length < 3) return setError("Say why the drawer is short");
          finish(reason.trim());
        }}
      >
        <Field label="Reason">
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Paid from my own pocket, will add the cash" />
        </Field>
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => finish(null)}>
            Cancel
          </Button>
          <Button type="submit">Pay out anyway</Button>
        </div>
      </form>
    </Modal>
  );
}
