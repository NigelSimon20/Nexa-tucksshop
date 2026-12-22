"use client";

import { ThemeToggle } from "@/components/ThemeToggle";
import { useCallback, useEffect, useState } from "react";
import { FullScreenSpinner } from "@/components/Shell";
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Segmented, Select, StatCard, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { useStore } from "@/lib/data/store";
import { getSupabase } from "@/lib/supabase/client";
import { REJECT_REASONS, dateTime, harareDate, money, saleCount } from "@/lib/format";
import { subscriptionPaymentFromRow } from "@/lib/data/remote";
import type { PlatformShop, RejectReason, SubscriptionPayment } from "@/lib/types";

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
      users: Number(r.users), products: Number(r.products), sales30d: Number(r.sales_30d), voided30d: Number(r.voided_30d ?? 0), lastSaleAt: r.last_sale_at ? String(r.last_sale_at) : null, createdAt: String(r.created_at),
    })),
    // Pending first (they need a decision), then newest first.
    payments: (pays.data as Record<string, unknown>[])
      .map(subscriptionPaymentFromRow)
      .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || b.at.localeCompare(a.at)),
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

  const [deciding, setDeciding] = useState<{ payment: SubscriptionPayment; action: "confirm" | "reject" | "reverse" } | null>(null);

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
    <div className="min-h-screen bg-canvas">
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 bg-navy-950 px-4 py-4 text-white sm:px-6">
        <div>
          <span className="text-lg font-bold">Infinity Nexa console</span>
          <span className="ml-3 hidden text-slate-300 sm:inline">Nexa Tuckshop</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden text-slate-300 sm:inline">{session?.kind === "platform" ? session.name : ""}</span>
          <ThemeToggle />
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
                <tr key={p.id} data-at={p.at} data-status={p.status}>
                  <Td>{dateTime(p.at)}</Td>
                  <Td className="font-medium">{shopName(p.shopId)}</Td>
                  <Td>{p.method}</Td>
                  <Td className="font-mono text-xs">{p.reference}</Td>
                  <Td>{p.months} mo</Td>
                  <Td className="tabular">{money(p.amountMinor, p.currency)}</Td>
                  <Td>
                    <Badge tone={p.status === "confirmed" ? "green" : p.status === "pending" ? "amber" : "red"}>{p.status}</Badge>
                    {p.decidedAt && (
                      <div className="mt-1 text-xs text-subtle">
                        {p.decidedByName ?? "—"}, {dateTime(p.decidedAt)}
                        {p.decisionReason && ` · ${REJECT_REASONS[p.decisionReason]}`}
                        {p.decisionNote && ` · ${p.decisionNote}`}
                      </div>
                    )}
                    {p.reversedAt && (
                      <div className="text-xs text-red-700">
                        Reversed by {p.reversedByName ?? "—"}, {dateTime(p.reversedAt)}: {p.reverseReason}
                      </div>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    {p.status === "pending" && (
                      <>
                        <Button size="sm" onClick={() => setDeciding({ payment: p, action: "confirm" })}>
                          Confirm
                        </Button>{" "}
                        <Button size="sm" variant="ghost" onClick={() => setDeciding({ payment: p, action: "reject" })}>
                          Reject
                        </Button>
                      </>
                    )}
                    {p.status === "confirmed" && (
                      <Button size="sm" variant="ghost" onClick={() => setDeciding({ payment: p, action: "reverse" })}>
                        Reverse
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-xs text-subtle">Check each reference against the EcoCash merchant statement before confirming. Confirming extends the shop from its current end date.</p>
          </Card>
        )}

        {tab === "shops" && (
          <Card
            title="Shops"
            action={
              <div className="flex gap-2">
                <Input aria-label="Search shops" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, code or phone" className="w-56" />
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
                    <div className="text-xs text-subtle">
                      {s.code} · {s.phone}
                    </div>
                  </Td>
                  <Td>
                    <Badge tone={s.subscriptionStatus === "active" ? "green" : "blue"}>{s.subscriptionStatus === "trial" ? "Trial" : s.subscriptionStatus === "active" ? "Paying" : s.subscriptionStatus}</Badge>
                  </Td>
                  <Td className="tabular">{s.users}</Td>
                  <Td className="tabular">{s.products}</Td>
                  <Td className="tabular">{saleCount(s.sales30d, s.voided30d)}</Td>
                  <Td>{s.lastSaleAt ? dateTime(s.lastSaleAt) : "Never"}</Td>
                  <Td>{harareDate(s.createdAt)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </main>
      {deciding && (
        <DecisionModal
          payment={deciding.payment}
          action={deciding.action}
          shop={shops.find((x) => x.id === deciding.payment.shopId)}
          onClose={() => setDeciding(null)}
          onDone={() => {
            setDeciding(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

/**
 * Confirm, reject or reverse a subscription payment (BUG-29/30). The dialog repeats the shop, amount
 * and reference so a click on the wrong row can't slip through. Rejecting and reversing need a reason.
 */
function DecisionModal({ payment: p, action, shop, onClose, onDone }: { payment: SubscriptionPayment; action: "confirm" | "reject" | "reverse"; shop?: PlatformShop; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<RejectReason | "">("");
  const [note, setNote] = useState("");
  const [error, setError] = useErrorAbout([reason, note]);
  const title = action === "confirm" ? "Confirm this payment?" : action === "reject" ? "Reject this payment?" : "Reverse this payment?";

  const submit = () =>
    void attempt(async () => {
      const sb = getSupabase();
      const { error } =
        action === "reverse"
          ? await sb.rpc("reverse_subscription_payment", { p_id: p.id, p_reason: note })
          : await sb.rpc("decide_subscription_payment", { p: { id: p.id, ok: action === "confirm", reason: reason || null, note } });
      if (error) throw new Error(error.message);
    }, setError).then((ok) => ok && onDone());

  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-surface-2 p-3 text-sm">
          <dt className="text-subtle">Shop</dt>
          <dd className="font-semibold">
            {shop?.name ?? p.shopId} {shop && <span className="font-normal text-subtle">({shop.code})</span>}
          </dd>
          <dt className="text-subtle">Amount</dt>
          <dd className="font-semibold tabular">{money(p.amountMinor, p.currency)}</dd>
          <dt className="text-subtle">Reference</dt>
          <dd className="font-mono">{p.reference}</dd>
          <dt className="text-subtle">Paid by</dt>
          <dd>
            {p.method} · {p.months} month{p.months === 1 ? "" : "s"} · sent {dateTime(p.at)}
          </dd>
        </dl>
        {action === "confirm" && <p className="text-sm text-muted">Check the reference and amount against the statement. Confirming adds {p.months} month{p.months === 1 ? "" : "s"} to the shop.</p>}
        {action === "reverse" && <p className="text-sm text-muted">Takes the {p.months} month{p.months === 1 ? "" : "s"} off the shop again. The shop is told why.</p>}
        <ErrorText error={error} />
        {action === "reject" && (
          <Field label="Why is it rejected?">
            <Select value={reason} onChange={(e) => setReason(e.target.value as RejectReason)}>
              <option value="">Choose…</option>
              {Object.entries(REJECT_REASONS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={action === "confirm" ? "Note (optional)" : action === "reverse" ? "Reason (the shop sees this)" : reason === "other" ? "Note (the shop sees this)" : "Note (optional, the shop sees this)"}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={action === "confirm" ? "primary" : "danger"} onClick={submit}>
            {action === "confirm" ? "Confirm payment" : action === "reject" ? "Reject payment" : "Reverse payment"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
