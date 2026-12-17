"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, ErrorText, Field, Input, attempt } from "@/components/ui";
import { useStore } from "@/lib/data/store";
import { DEMO_PASSWORD } from "@/lib/data/seed";

export default function LoginPage() {
  const { signIn, ready } = useStore();
  const router = useRouter();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    attempt(() => {
      const s = signIn(login, password);
      router.replace(s.kind === "platform" ? "/console" : "/");
    }, setError);
  };

  const quick = (l: string) => {
    setLogin(l);
    setPassword(DEMO_PASSWORD);
  };

  return (
    <>
      <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-semibold">Sign in</h2>
        <ErrorText error={error} />
        <Field label="Email, phone or username">
          <Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" required className="h-11" />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="h-11" />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={!ready}>
          Sign in
        </Button>
        <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <div className="mb-1 font-semibold text-navy-900">Demo accounts (password {DEMO_PASSWORD})</div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="underline" onClick={() => quick("chipo")}>chipo (owner)</button>
            <button type="button" className="underline" onClick={() => quick("tatenda")}>tatenda (cashier)</button>
            <button type="button" className="underline" onClick={() => quick("admin")}>admin (Infinity Nexa console)</button>
          </div>
        </div>
      </form>
      <p className="mt-5 text-center text-slate-200">
        New shop?{" "}
        <Link href="/signup" className="font-semibold text-white underline">
          Start a free 30-day trial
        </Link>
      </p>
    </>
  );
}
