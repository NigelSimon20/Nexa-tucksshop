"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, ErrorText, Field, Input, attempt } from "@/components/ui";
import { useStore } from "@/lib/data/store";

export default function SignupPage() {
  const { signUp } = useStore();
  const router = useRouter();
  const [f, setF] = useState({ shopName: "", ownerName: "", phone: "", login: "", password: "" });
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    attempt(() => {
      if (f.password.length < 8) throw new Error("Choose a password of at least 8 characters");
      signUp(f);
      router.replace("/dashboard");
    }, setError);
  };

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
          <Field label="Sign-in name">
            <Input value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} required />
          </Field>
        </div>
        <Field label="Password" hint="At least 8 characters. In demo mode any password works for this new shop.">
          <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required />
        </Field>
        <Button type="submit" size="lg" className="w-full">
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
