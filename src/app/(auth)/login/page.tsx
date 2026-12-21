"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, ErrorText, Field, Input, attempt, useErrorAbout } from "@/components/ui";
import { useStore } from "@/lib/data/store";

// Demo shortcuts exist only in demo deployments: every value comes from environment variables that
// production does not set, so no demo account or password is in the production bundle.
const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
const DEMO_SHOP = process.env.NEXT_PUBLIC_DEMO_SHOP ?? "";
const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? "";
const DEMO_ACCOUNTS = (process.env.NEXT_PUBLIC_DEMO_ACCOUNTS ?? "").split(",").filter(Boolean).map((a) => a.split(":") as [string, string]);

const REASONS: Record<string, string> = {
  idle: "You were signed out after 12 hours without using the app.",
  disabled: "This account has been disabled by the shop owner.",
};

export default function LoginPage() {
  const { signIn } = useStore();
  const params = useSearchParams();
  const [shopCode, setShopCode] = useState("");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useErrorAbout([shopCode, login, password]);
  const [busy, setBusy] = useState(false);
  const reason = REASONS[params.get("reason") ?? ""];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    void attempt(() => signIn(shopCode, login, password), setError).then((ok) => {
      setBusy(false);
      // A full page load so the new session's data loads from scratch.
      if (ok) window.location.href = params.get("next")?.startsWith("/") ? params.get("next")! : "/";
    });
  };

  return (
    <>
      <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-semibold">Sign in</h2>
        {reason && !error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{reason}</p>}
        <ErrorText error={error} />
        <Field label="Shop code" hint="Your shop owner can see it in Settings.">
          <Input value={shopCode} onChange={(e) => setShopCode(e.target.value)} autoComplete="organization" autoCapitalize="none" required className="h-11" />
        </Field>
        <Field label="Sign-in name">
          <Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" required className="h-11" />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="h-11" />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Sign in
        </Button>
        {DEMO && DEMO_ACCOUNTS.length > 0 && (
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            <div className="mb-1 font-semibold text-navy-900">Demo shop</div>
            <div className="flex flex-wrap gap-2">
              {DEMO_ACCOUNTS.map(([name, role]) => (
                <button
                  key={name}
                  type="button"
                  className="underline"
                  onClick={() => {
                    setShopCode(DEMO_SHOP);
                    setLogin(name);
                    setPassword(DEMO_PASSWORD);
                  }}
                >
                  {name} ({role})
                </button>
              ))}
            </div>
          </div>
        )}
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
