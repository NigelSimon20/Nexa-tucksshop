"use client";

// Phase 6.1: Training mode, and Start fresh (the owner types the shop code to confirm).

import { useState } from "react";
import { Button, Card, Checkbox, ErrorText, Field, Input, Modal, attempt } from "@/components/ui";
import { useShop } from "@/lib/data/store";

export function TrainingCard() {
  const { db, setTrainingMode, startFresh } = useShop();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Shown at once; put back if saving fails.
  const [pending, setPending] = useState<boolean | null>(null);
  const on = pending ?? Boolean(db.settings.trainingMode);
  const matches = code.trim().toLowerCase() === db.shop.code.toLowerCase();

  return (
    <Card id="training" title="Training and going live">
      <div className="space-y-4">
        <ErrorText error={error} />
        <Checkbox
          label="Training mode"
          hint="Staff practise selling on your real products. Every screen shows a training banner and receipts say TRAINING – NOT A RECEIPT."
          checked={on}
          onChange={(v) => {
            setPending(v);
            void attempt(() => setTrainingMode(v), setError).then(() => setPending(null));
          }}
        />
        <div>
          <Button variant="danger" onClick={() => (setAsking(true), setCode(""), setDone(false))}>
            Start fresh…
          </Button>
          <p className="mt-1 text-sm text-muted">
            Removes every sale, shift, payment, delivery, expense and count; stock and balances go to zero and receipt numbers start again. Products, prices, customers,
            suppliers, staff and settings stay.
          </p>
        </div>
      </div>

      {asking && (
        <Modal open onClose={() => setAsking(false)} title={done ? "Fresh start" : "Start fresh?"}>
          {done ? (
            <div className="space-y-4">
              <p>The practice is cleared and training mode is off. Count your stock (Stock → Stock count) or receive it before the first real sale.</p>
              <Button onClick={() => setAsking(false)}>Done</Button>
            </div>
          ) : (
            <div className="space-y-4">
              <ErrorText error={error} />
              <p className="text-sm">This can&apos;t be undone. The audit log keeps a record that you started fresh.</p>
              <Field label={`Type the shop code (${db.shop.code}) to confirm`}>
                <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="none" />
              </Field>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={!matches}
                  loading={busy}
                  onClick={() => {
                    setBusy(true);
                    void attempt(() => startFresh(code), setError).then((ok) => {
                      setBusy(false);
                      if (ok) setDone(true);
                    });
                  }}
                >
                  Remove the practice
                </Button>
                <Button variant="ghost" onClick={() => setAsking(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </Card>
  );
}
