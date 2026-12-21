"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button, ErrorText, Field, Input, attempt, useErrorAbout } from "@/components/ui";
import { useStore } from "@/lib/data/store";
import { checkNewPassword } from "@/lib/auth";

export default function SignupPage() {
  const { signUp } = useStore();
  const [f, setF] = useState({ shopName: "", ownerName: "", phone: "", login: "", password: "", rate: "" });
  const [error, setError] = useErrorAbout([f]);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    void attempt(async () => {
      const pwProblem = checkNewPassword(f.password);
      if (pwProblem) throw new Error(pwProblem);
      const rate = Number(f.rate);
      if (!(rate > 0)) throw new Error("Enter today's rate, for example 26.75");
      const r = await signUp({ ...f, login: f.login.trim().toLowerCase(), rate });
      setCreated(r.shopCode);
    }, setError).then(() => setBusy(false));
  };

  if (created)
    return (
      <div className="space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-semibold">Your shop is ready</h2>
        <p className="text-sm text-slate-600">Write down your shop code. You and your staff need it to sign in.</p>
        <div className="rounded-lg bg-slate-100 p-3 font-mono text-lg">{created}</div>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- full load so the new session starts clean */}
        <a href="/" className="block rounded-lg bg-brand-600 py-3 text-center font-semibold text-white">
          Open my shop
        </a>
      </div>
    );

  return (
    <>
      <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <div>
          <h2 className="text-xl font-semibold">Start your free trial</h2>
          <p className="text-sm text-slate-500">30 days free, then US$5 a month. No card needed.</p>
        </div>
        <ErrorText error={error} />
        <Field label="Shop name">
          <Input value={f.shopName} onChange={(e) => setF({ ...f, shopName: e.target.value })} required placeholder="e.g. Mai Chipo's Tuckshop" />
        </Field>
        <Field label="Your name">
          <Input value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} required />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone">
            <Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required placeholder="0772 123 456" />
          </Field>
          <Field label="Sign-in name" hint="Letters, numbers, dots">
            <Input value={f.login} onChange={(e) => setF({ ...f, login: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, "") })} required autoCapitalize="none" />
          </Field>
        </div>
        <Field label="Today's ZiG rate" hint="ZiG for 1 US dollar. You can change it every day in Settings.">
          <Input inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} required placeholder="e.g. 26.75" />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="new-password" />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Create my shop
        </Button>
      </form>
      <p className="mt-5 text-center text-slate-200">
        Already have a shop?{" "}
        <Link href="/login" className="font-semibold text-white underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
