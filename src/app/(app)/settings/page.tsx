"use client";

import { useState } from "react";
import { Badge, Button, Card, Checkbox, ErrorText, Field, Input, PageHeader, Select, Table, Td, attempt } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { AppearancePicker } from "@/components/ThemeToggle";
import { TrainingCard } from "@/components/TrainingCard";
import { dateTime, parseMoney } from "@/lib/format";

export default function SettingsPage() {
  const { db, me, setRate, saveShop, saveSettings, resetDemo, supabase } = useShop();
  const [rate, setRateInput] = useState("");
  const [rateError, setRateError] = useState<string | null>(null);
  const [shop, setShop] = useState({ name: db.shop.name, phone: db.shop.phone, address: db.shop.address });
  const [s, setS] = useState(db.settings);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const current = db.rates[0];
  const hasManager = db.users.some((u) => u.role === "manager" && u.status === "active");
  const demoMode = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="Settings" subtitle={`Shop code: ${db.shop.code}`} />

      <Card id="rate" title="Exchange rate (USD → ZiG)">
        {current && (
          <p className="text-sm text-fg-2">
            Today&apos;s rate: <strong>1 USD = {current.rate} ZiG</strong>, set {dateTime(current.at)} by {current.setBy}.
          </p>
        )}
        <div className="mt-3 space-y-2">
          <ErrorText error={rateError} />
          <span className="block text-sm text-fg-2">New rate: 1 USD =</span>
          <div className="flex gap-2">
            <Input aria-label="New rate, ZiG per 1 USD" value={rate} onChange={(e) => setRateInput(e.target.value)} placeholder="e.g. 26.75" inputMode="decimal" className="w-44" />
            <Button onClick={() => void attempt(() => setRate(Number(rate)), setRateError).then((ok) => ok && setRateInput(""))}>Set rate</Button>
          </div>
        </div>
        <div className="mt-4">
          <Table head={["From", "Rate", "Set by"]}>
            {db.rates.map((r) => (
              <tr key={r.id}>
                <Td>{dateTime(r.at)}</Td>
                <Td>1 USD = {r.rate} ZiG</Td>
                <Td>{r.setBy}</Td>
              </tr>
            ))}
          </Table>
        </div>
        <p className="mt-2 text-xs text-subtle">Past rates are kept permanently; every sale stores the rate it used.</p>
      </Card>

      <Card title="Shop details">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Shop name">
            <Input value={shop.name} onChange={(e) => setShop({ ...shop, name: e.target.value })} />
          </Field>
          <Field label="Phone">
            <Input value={shop.phone} onChange={(e) => setShop({ ...shop, phone: e.target.value })} />
          </Field>
          <Field label="Address (printed on receipts)" className="sm:col-span-2">
            <Input value={shop.address} onChange={(e) => setShop({ ...shop, address: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card title="Tax">
        <div className="space-y-4">
          <Checkbox
            label="This shop is registered for VAT with ZIMRA."
            hint='Leave off unless your registration is live. When on, receipts are headed "TAX INVOICE".'
            checked={s.vatRegistered}
            onChange={(v) => setS({ ...s, vatRegistered: v })}
          />
          <Field label="TIN (optional)" className="max-w-xs">
            <Input value={s.tin} onChange={(e) => setS({ ...s, tin: e.target.value })} />
          </Field>
          <p className="text-xs text-subtle">Shelf prices always include any tax — the customer pays the price shown. Nexa Tuckshop is not yet certified for ZIMRA fiscalisation (FDMS).</p>
        </div>
      </Card>

      <Card id="appearance" title="Appearance">
        <p className="mb-3 text-sm text-muted">Saved with your account, so it follows you to other devices. Printed receipts are always black on white.</p>
        <AppearancePicker />
      </Card>

      <Card id="methods" title="Payment methods">
        <Table head={["Method", "Currency", "Reference"]}>
          {db.paymentMethods.map((m) => (
            <tr key={m.id}>
              <Td className="font-medium">{m.name}</Td>
              <Td>{m.currency === "ZWG" ? "ZiG" : (m.currency ?? "Sale currency")}</Td>
              <Td>{m.requiresReference ? "Required (each reference once)" : "Not asked"}</Td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-subtle">These are the methods the till offers. Adding or switching off a method is not available yet.</p>
      </Card>

      <Card title="Till and receipts">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Receipt paper width">
              <Select value={s.receiptWidth} onChange={(e) => setS({ ...s, receiptWidth: e.target.value as "58" | "80" })}>
                <option value="58">58 mm (small printers)</option>
                <option value="80">80 mm</option>
              </Select>
            </Field>
            <Field label="Receipts" hint="WhatsApp receipts save paper. A Bluetooth printer button shows where the phone supports it (Chrome on Android).">
              <Select value={s.receiptDelivery ?? "print"} onChange={(e) => setS({ ...s, receiptDelivery: e.target.value as "print" | "whatsapp" | "both" })}>
                <option value="print">Print</option>
                <option value="whatsapp">WhatsApp only (no paper)</option>
                <option value="both">Print or WhatsApp, the cashier chooses</option>
              </Select>
            </Field>
            <Field label="Biggest discount a cashier may give" hint="Larger discounts need an owner or manager">
              <Select value={s.maxDiscountPct} onChange={(e) => setS({ ...s, maxDiscountPct: Number(e.target.value) })}>
                <option value={0}>No discounts</option>
                <option value={5}>Up to 5%</option>
                <option value={10}>Up to 10%</option>
                <option value={20}>Up to 20%</option>
              </Select>
            </Field>
          </div>
          <Checkbox
            label="Cashiers must open a shift before taking cash"
            hint="They count the float at the start and cash up at the end, per currency."
            checked={s.requireShift}
            onChange={(v) => setS({ ...s, requireShift: v })}
          />
          <Checkbox
            label="Counts must be approved by someone else"
            hint="An owner's or manager's own stock count then needs another owner or manager. Leave it off in a one-person shop."
            checked={s.countsNeedOtherApprover ?? hasManager}
            onChange={(v) => setS({ ...s, countsNeedOtherApprover: v })}
          />
          <Field label="Receipt footer">
            <Input value={s.receiptFooter} onChange={(e) => setS({ ...s, receiptFooter: e.target.value })} placeholder="e.g. Goods once sold are not returnable without a receipt" />
          </Field>
        </div>
      </Card>

      <Card title="Cash drawer, the owner's phone and alerts">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Drawer limit USD" hint="Leave empty for no limit">
              <MinorInput value={s.drawerLimitUsd} onChange={(v) => setS({ ...s, drawerLimitUsd: v })} />
            </Field>
            <Field label="Drawer limit ZiG" hint="Leave empty for no limit">
              <MinorInput value={s.drawerLimitZwg} onChange={(v) => setS({ ...s, drawerLimitZwg: v })} />
            </Field>
          </div>
          <p className="text-sm text-muted">Over the limit, the till asks for a cash drop and you get one notification.</p>
          <Field label="Owner's WhatsApp number" hint="For messages from the shop, e.g. 0772 123 456">
            <Input value={s.ownerWhatsApp ?? ""} onChange={(e) => setS({ ...s, ownerWhatsApp: e.target.value })} inputMode="tel" placeholder={db.shop.phone} />
          </Field>
          <Field label="Block new credit after (days)" hint="A customer with debt older than this gets no more credit until they pay; only you (the owner) can still give it. Empty = off.">
            <Input
              inputMode="numeric"
              className="w-32"
              placeholder="Off"
              value={s.creditBlockDays ? String(s.creditBlockDays) : ""}
              onChange={(e) => setS({ ...s, creditBlockDays: Number(e.target.value.replace(/\D/g, "")) || 0 })}
            />
          </Field>
          <Checkbox
            label="Tell me when someone else voids a sale"
            hint="A notification, and the person voiding gets a WhatsApp message to send you."
            checked={Boolean(s.alertOnVoid)}
            onChange={(v) => setS({ ...s, alertOnVoid: v })}
          />
          <Checkbox
            label="Tell me about discounts above the cashier limit"
            hint="Cashiers can't give them; this tells you when a manager does."
            checked={Boolean(s.alertOnBigDiscount)}
            onChange={(v) => setS({ ...s, alertOnBigDiscount: v })}
          />
          <Checkbox
            label="WhatsApp me when a shift closes with a difference"
            hint="The cashier gets a ready-written WhatsApp message to send you after explaining the difference."
            checked={Boolean(s.shiftDifferenceWhatsApp)}
            onChange={(v) => setS({ ...s, shiftDifferenceWhatsApp: v })}
          />
        </div>
      </Card>

      <ErrorText error={saveError} />
      <div className="flex items-center gap-3">
        <Button
          onClick={() =>
            void attempt(async () => {
              await saveShop(shop);
              await saveSettings(s);
            }, setSaveError).then((ok) => {
              if (!ok) return;
              setSaved(true);
              setTimeout(() => setSaved(false), 2500);
            })
          }
        >
          Save settings
        </Button>
        {saved && <span className="text-sm text-emerald-700">Saved</span>}
      </div>

      {db.shop.code && me?.role === "owner" && <TrainingCard />}

      <Card title="Connections (WhatsApp, EcoCash, ZIMRA)">
        <ul className="divide-y divide-line text-sm">
          {[
            ["WhatsApp", "Manual", "The app opens WhatsApp with the message already written (a wa.me link); you press Send. No API key needed."],
            ["EcoCash", "Manual", "The cashier enters the EcoCash transaction reference. The same reference cannot be used for two sales."],
            ["OneMoney / InnBucks / bank cards", "Manual", "Recorded with a reference, like EcoCash."],
            ["ZIMRA fiscalisation (FDMS)", "Not available yet", "Nothing is sent to ZIMRA. Receipts say they are not fiscal tax invoices."],
            ["Database", supabase ? "Supabase connected" : "Not connected", supabase ? "Every till, phone and laptop of the shop shares the same data." : "Supabase environment variables are missing (see README)."],
          ].map(([name, badge, text]) => (
            <li key={name} className="py-3">
              <div className="flex items-center gap-2 font-semibold text-fg">
                {name} <Badge tone={badge === "Manual" || badge === "Supabase connected" ? "blue" : "slate"}>{badge}</Badge>
              </div>
              <p className="mt-1 text-muted">{text}</p>
            </li>
          ))}
        </ul>
      </Card>

      {demoMode && db.shop.code === process.env.NEXT_PUBLIC_DEMO_SHOP && (
        <Card title="Demo data">
          <p className="mb-3 text-sm text-muted">Put the demo shop back to how it started. Every change anyone made to the demo shop is lost.</p>
          <Button variant="danger" onClick={() => confirm("Reset all demo data?") && void attempt(resetDemo, setSaveError)}>
            Reset demo data
          </Button>
        </Card>
      )}
    </div>
  );
}

/** A money amount kept in minor units; empty = 0 (off). */
function MinorInput({ value, onChange }: { value?: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(value ? (value / 100).toFixed(2) : "");
  const bad = text.trim() !== "" && Number.isNaN(parseMoney(text));
  return (
    <Input
      inputMode="decimal"
      value={text}
      aria-invalid={bad}
      placeholder="No limit"
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.value.trim() ? parseMoney(e.target.value) : 0;
        if (!Number.isNaN(v)) onChange(v);
      }}
    />
  );
}
