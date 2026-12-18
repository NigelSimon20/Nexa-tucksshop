"use client";

import { useCallback, useEffect, useState } from "react";
import { FullScreenSpinner } from "@/components/Shell";
import { Badge, Button, Card, ErrorText, Input, Segmented, Select, StatCard, Table, Td } from "@/components/ui";
import { useStore } from "@/lib/data/store";
import { getSupabase } from "@/lib/supabase/client";
import { dateTime, harareDate, money } from "@/lib/format";
import type { Currency, PlatformShop, SubscriptionPayment } from "@/lib/types";

type ConsoleData = { shops: PlatformShop[]; payments: SubscriptionPayment[] };

/** Every shop and every subscription payment. The database allows this only to platform admins signed in with their second factor. */
async function loadConsole(): Promise<ConsoleData> {
  const sb = getSupabase();
  const [shops, pays] = await Promise.all([sb.rpc("platform_shops"), sb.from("subscription_payments").select("*").order("at", { ascending: false })]);
  if (shops.error) throw shops.error;
  if (pays.error) throw pays.error;
  const today = harareDate();
  return {
    shops: (shops.data as Record<string, string | number | null>[]).map((r) => ({
      id: String(r.id), name: String(r.name), code: String(r.code), phone: String(r.phone), subscriptionStatus: r.subscription_status as PlatformShop["subscriptionStatus"],
      trialDaysLeft: Math.round((new Date(String(r.trial_ends_at)).getTime() - new Date(today).getTime()) / 86_400_000),
      users: Number(r.users), products: Number(r.products), sales30d: Number(r.sales_30d), lastSaleAt: r.last_sale_at ? String(r.last_sale_at) : null, createdAt: String(r.created_at),
    })),
    payments: (pays.data as Record<string, string | number>[]).map((p) => ({
      id: String(p.id), shopId: String(p.shop_id), at: String(p.at), method: String(p.method), reference: String(p.reference), months: Number(p.months),
      currency: p.currency as Currency, amountMinor: Number(p.amount_minor), status: p.status as SubscriptionPayment["status"],
    })),
  };
}

const TABS = [
  ["payments", "Payments"],
  ["shops", "Shops"],
] as const;

export default function ConsolePage() {
  const { session, signOut } = useStore();
  const [data, setData] = useState<ConsoleData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("payments");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");

  const refresh = useCallback(() => loadConsole().then(setData, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const review = async (id: string, ok: boolean) => {
    const { error } = await getSupabase().rpc("review_subscription_payment", { p_id: id, p_ok: ok });
    if (error) setError(error.message);
    await refresh();
  };

  if (!data) return error ? <p className="p-6 text-red-700">{error}</p> : <FullScreenSpinner />;

  const shops = data.shops;
  const payments = data.payments;
  const shopName = (id: string) => shops.find((s) => s.id === id)?.name ?? id;
  const pending = payments.filter((p) => p.status === "pending");
  const paying = shops.filter((s) => s.subscriptionStatus === "active");
  const thisMonth = payments.filter((p) => p.status === "confirmed" && harareDate(p.at).slice(0, 7) === harareDate().slice(0, 7));
  const filtered = shops
    .filter((s) => !q || [s.name, s.code, s.phone].some((v) => v.toLowerCase().includes(q.toLowerCase())))
    .filter((s) => !status || s.subscriptionStatus === status);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-navy-950 px-6 py-4 text-white">
        <div>
          <span className="text-lg font-bold">Infinity Nexa console</span>
          <span className="ml-3 text-slate-300">Nexa Tuckshop</span>
        </div>
        <div className="flex items-center gap-5">
          <span className="text-slate-300">{session?.kind === "platform" ? session.name : ""}</span>
          <button className="underline" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        <ErrorText error={error} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatCard label="Shops" value={shops.length} sub={`${shops.length} new in 30 days`} />
          <StatCard label="Paying" value={paying.length} sub="0 past due" />
          <StatCard label="On trial" value={shops.filter((s) => s.subscriptionStatus === "trial").length} sub="0 expired/cancelled" />
          <StatCard label="Monthly recurring" value={money(paying.length * 500)} sub={`${money(thisMonth.reduce((a, p) => a + (p.currency === "USD" ? p.amountMinor : 0), 0))} confirmed this month`} />
          <StatCard label="Payments to check" value={pending.length} tone={pending.length ? "amber" : undefined} />
        </div>
        <Segmented options={TABS} value={tab} onChange={setTab} />

        {tab === "payments" && (
          <Card title="Subscription payments">
            <Table head={["Date", "Shop", "Method", "Reference", "Period", "Amount", "Status", ""]}>
              {payments.map((p) => (
                <tr key={p.id}>
                  <Td>{dateTime(p.at)}</Td>
                  <Td className="font-medium">{shopName(p.shopId)}</Td>
                  <Td>{p.method}</Td>
                  <Td className="font-mono text-xs">{p.reference}</Td>
                  <Td>{p.months} mo</Td>
                  <Td className="tabular">{money(p.amountMinor, p.currency)}</Td>
                  <Td>
                    <Badge tone={p.status === "confirmed" ? "green" : p.status === "rejected" ? "red" : "amber"}>{p.status}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    {p.status === "pending" && (
                      <>
                        <Button size="sm" onClick={() => void review(p.id, true)}>
                          Confirm
                        </Button>{" "}
                        <Button size="sm" variant="ghost" onClick={() => void review(p.id, false)}>
                          Reject
                        </Button>
                      </>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-xs text-slate-500">Check each reference against the EcoCash merchant statement before confirming. Confirming extends the shop from its current end date.</p>
          </Card>
        )}

        {tab === "shops" && (
          <Card
            title="Shops"
            action={
              <div className="flex gap-2">
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, code or phone" className="w-56" />
                <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" aria-label="Status">
                  <option value="">All</option>
                  <option value="trial">Trial</option>
                  <option value="active">Paying</option>
                  <option value="past_due">Past due</option>
                  <option value="expired">Expired</option>
                </Select>
              </div>
            }
          >
            <Table head={["Shop", "Subscription", "Users", "Products", "Sales (30d)", "Last sale", "Joined"]}>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <Td>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-slate-500">
                      {s.code} · {s.phone}
                    </div>
                  </Td>
                  <Td>
                    <Badge tone={s.subscriptionStatus === "active" ? "green" : "blue"}>{s.subscriptionStatus === "trial" ? "Trial" : s.subscriptionStatus === "active" ? "Paying" : s.subscriptionStatus}</Badge>
                  </Td>
                  <Td className="tabular">{s.users}</Td>
                  <Td className="tabular">{s.products}</Td>
                  <Td className="tabular">{s.sales30d}</Td>
                  <Td>{s.lastSaleAt ? dateTime(s.lastSaleAt) : "Never"}</Td>
                  <Td>{harareDate(s.createdAt)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </main>
    </div>
  );
}
