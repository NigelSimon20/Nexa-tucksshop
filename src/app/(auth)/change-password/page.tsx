"use client";

import { useState, type FormEvent } from "react";
import { Button, ErrorText, Field, Input, attempt, useErrorAbout } from "@/components/ui";
import { useStore } from "@/lib/data/store";
import { checkNewPassword } from "@/lib/auth";

export default function ChangePasswordPage() {
  const { changePassword } = useStore();
  const [f, setF] = useState({ current: "", next: "", again: "" });
  const [error, setError] = useErrorAbout([f]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    void attempt(async () => {
      const problem = checkNewPassword(f.next);
      if (problem) throw new Error(problem);
      if (f.next !== f.again) throw new Error("The two new passwords are different");
      if (f.next === f.current) throw new Error("Choose a password different from the current one");
      await changePassword(f.current, f.next);
      setDone(true);
    }, setError).then(() => setBusy(false));
  };

  if (done)
    return (
      <div className="space-y-4 rounded-2xl bg-surface p-6 shadow-xl">
        <h2 className="text-xl font-semibold">Password changed</h2>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- full load picks up the refreshed session */}
        <a href="/" className="block rounded-lg bg-brand-600 py-3 text-center font-semibold text-white">
          Continue
        </a>
      </div>
    );

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-surface p-6 shadow-xl">
      <h2 className="text-xl font-semibold">Change password</h2>
      <ErrorText error={error} />
      <Field label="Current password" hint="If the shop owner gave you a temporary password, enter that.">
        <Input type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" required />
      </Field>
      <Field label="New password" hint="At least 8 characters">
        <Input type="password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" required />
      </Field>
      <Field label="New password again">
        <Input type="password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} autoComplete="new-password" required />
      </Field>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Change password
      </Button>
    </form>
  );
}
