"use client";

// Infinity Nexa console sign-in: email + password, then a 6-digit code from an authenticator app.
// The first time, the admin scans a QR code to set the authenticator up.

/* eslint-disable @next/next/no-img-element -- the QR code is a data: URI from Supabase */
import { useEffect, useState, type FormEvent } from "react";
import { Button, ErrorText, Field, Input, attempt, useErrorAbout } from "@/components/ui";
import { getSupabase } from "@/lib/supabase/client";
import { SIGN_IN_ERROR } from "@/lib/auth";

type Step = { kind: "password" } | { kind: "code"; factorId: string } | { kind: "enrol"; factorId: string; qr: string; secret: string };

/** After the password: use the admin's authenticator, or set one up. */
async function nextFactorStep(): Promise<Step> {
  const sb = getSupabase();
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal2") {
    window.location.replace("/console");
    return { kind: "password" };
  }
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) throw error;
  const verified = data.totp.find((f) => f.status === "verified");
  if (verified) return { kind: "code", factorId: verified.id };
  for (const f of data.all.filter((f) => f.status === "unverified")) await sb.auth.mfa.unenroll({ factorId: f.id });
  const { data: enrol, error: enrolError } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Nexa console" });
  if (enrolError) throw enrolError;
  return { kind: "enrol", factorId: enrol.id, qr: enrol.totp.qr_code, secret: enrol.totp.secret };
}


export default function ConsoleLoginPage() {
  const [step, setStep] = useState<Step | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useErrorAbout([email, password, code]);
  const [busy, setBusy] = useState(false);

  // Already past the password (for example, came back to this page): go straight to the code.
  useEffect(() => {
    let live = true;
    void getSupabase()
      .auth.getSession()
      .then(async ({ data }) => {
        const s: Step = data.session ? await nextFactorStep().catch((): Step => ({ kind: "password" })) : { kind: "password" };
        if (live) setStep(s);
      });
    return () => {
      live = false;
    };
  }, []);

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    void attempt(async () => {
      const r = await fetch("/api/auth/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? SIGN_IN_ERROR);
      // The server set the session cookies; the browser client reads them on the next call.
      setStep(await nextFactorStep());
    }, setError).then(() => setBusy(false));
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (step?.kind === "password" || !step) return;
    setBusy(true);
    void attempt(async () => {
      const { error } = await getSupabase().auth.mfa.challengeAndVerify({ factorId: step.factorId, code: code.trim() });
      if (error) throw new Error("That code is not right. Check the time on your phone and try the newest code.");
      window.location.replace("/console");
    }, setError).then(() => setBusy(false));
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-navy-950 px-4 py-10">
      <h1 className="mb-8 text-3xl font-bold text-white">Infinity Nexa console</h1>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        {!step && <p className="text-slate-500">Loading…</p>}
        {step?.kind === "password" && (
          <form onSubmit={submitPassword} className="space-y-4">
            <h2 className="text-xl font-semibold">Sign in</h2>
            <ErrorText error={error} />
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Continue
            </Button>
          </form>
        )}
        {(step?.kind === "code" || step?.kind === "enrol") && (
          <form onSubmit={submitCode} className="space-y-4">
            <h2 className="text-xl font-semibold">{step.kind === "enrol" ? "Set up two-factor codes" : "Enter your code"}</h2>
            <ErrorText error={error} />
            {step.kind === "enrol" && (
              <div className="space-y-2 text-sm text-slate-600">
                <p>Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), then enter the 6-digit code it shows.</p>
                <img src={step.qr} alt="QR code for the authenticator app" className="mx-auto h-48 w-48" />
                <p>
                  Cannot scan? Enter this key: <span className="break-all font-mono">{step.secret}</span>
                </p>
              </div>
            )}
            <Field label="6-digit code">
              <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" required />
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Sign in
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
