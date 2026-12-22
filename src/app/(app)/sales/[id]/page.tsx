"use client";

import Link from "next/link";
import { use, useState } from "react";
import { Receipt } from "@/components/Receipt";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { canVoid } from "@/lib/domain/actions";
import { ReturnModal, returnable } from "@/components/sales/ReturnModal";
import { can } from "@/lib/data/store";
import { userName } from "@/lib/data/selectors";
import { dateLong, dateTime, money } from "@/lib/format";
import { lineTotal, qtyText } from "@/lib/domain/units";
import { waLink } from "@/lib/domain/owner";

export default function SaleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { db, me, voidSale } = useShop();
  const sale = db.sales.find((s) => s.id === id);
  const [voiding, setVoiding] = useState(false);
  const [returning, setReturning] = useState(false);
  const [tellOwner, setTellOwner] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useErrorAbout([reason]);

  if (!sale) return <Empty title="Sale not found" />;
  const customer = sale.customerId ? db.customers.find((c) => c.id === sale.customerId) : null;
  const cost = sale.items.reduce((s, i) => s + i.qty * i.unitCostMinor, 0);

  const share = () => {
    const lines = sale.items.map((i) => `${qtyText(i.qty)} × ${i.name} ${money(lineTotal(i.qty, i.unitPriceMinor))}`).join("\n");
    const text = `${db.shop.name}\nReceipt ${sale.number}\n${lines}\nTotal ${money(sale.totalMinor)}\nThank you!`;
    window.open(`https://wa.me/${customer ? customer.phone.replace(/^0/, "263").replace(/\s/g, "") : ""}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };

  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {sale.number} {sale.status === "voided" && <Badge tone="red">Voided</Badge>}
          </span>
        }
        subtitle={`${dateLong(sale.at)} · ${userName(db, sale.cashierId)}`}
        actions={
          <>
            <Link href="/sales" className="inline-flex h-10 items-center rounded-lg border border-line-strong bg-surface px-4 text-sm font-semibold">
              All sales
            </Link>
            <Button variant="secondary" onClick={share}>
              Send on WhatsApp
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
            {sale.status === "completed" && can(me?.role, "manage") && returnable(sale, db.returns).some((l) => l.left > 0) && (
              <Button variant="secondary" onClick={() => setReturning(true)}>
                Return items
              </Button>
            )}
            {canVoid(sale, me) && (
              <Button variant="danger" onClick={() => setVoiding(true)}>
                Void sale
              </Button>
            )}
          </>
        }
      />
      {sale.status === "voided" && (
        <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          Voided{sale.voidedBy && ` by ${userName(db, sale.voidedBy)}`}
          {sale.voidedAt && ` on ${dateTime(sale.voidedAt)}`}: {sale.voidReason}. Stock was returned to the shelf.
        </p>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Card title="Items">
            <Table head={["Product", "Qty", "Price", "Cost", "Line total"]} align={["left", "left", "left", "left", "right"]}>
              {sale.items.map((i) => (
                <tr key={i.productId}>
                  <Td>{i.name}</Td>
                  <Td className="tabular">{i.qty}</Td>
                  <Td className="tabular">{money(i.unitPriceMinor)}</Td>
                  <Td className="tabular text-subtle">{money(i.unitCostMinor)}</Td>
                  <Td className="text-right font-medium tabular">{money(lineTotal(i.qty, i.unitPriceMinor))}</Td>
                </tr>
              ))}
            </Table>
            <div className="mt-3 space-y-1 text-right text-sm">
              {sale.discountMinor > 0 && <div>Discount: -{money(sale.discountMinor)}</div>}
              <div className="text-lg font-bold">Total {money(sale.totalMinor)}</div>
              <div className="text-subtle">
                Gross profit {money(Math.round(sale.totalMinor - cost))} · rate 1 USD = {sale.rate} ZiG
              </div>
            </div>
          </Card>
          {db.returns.some((r) => r.saleId === sale.id) && (
            <Card title="Returns">
              <Table head={["Return", "When", "Items", "Refund", "Reason"]}>
                {db.returns
                  .filter((r) => r.saleId === sale.id)
                  .map((r) => (
                    <tr key={r.id}>
                      <Td className="font-medium">{r.number}</Td>
                      <Td>
                        {dateTime(r.at)} · {userName(db, r.userId)}
                      </Td>
                      <Td>{r.lines.map((l) => `${l.qty} × ${sale.items.find((i) => i.id === l.saleItemId)?.name ?? ""}`).join(", ")}</Td>
                      <Td className="tabular">
                        {money(r.refundMinor, r.refundCurrency)} <span className="text-xs text-subtle">{r.refundMethod}</span>
                      </Td>
                      <Td>{r.reason}</Td>
                    </tr>
                  ))}
              </Table>
            </Card>
          )}
          <Card title="Payments">
            <Table head={["Method", "Reference", "Amount"]} align={["left", "left", "right"]}>
              {sale.payments.map((p, i) => (
                <tr key={i}>
                  <Td>{p.methodName}</Td>
                  <Td className="font-mono text-xs">{p.reference ?? "—"}</Td>
                  <Td className="text-right tabular">{money(p.amountMinor, p.currency)}</Td>
                </tr>
              ))}
              {sale.changeMinor > 0 && (
                <tr>
                  <Td>Change given</Td>
                  <Td />
                  <Td className="text-right tabular">-{money(sale.changeMinor, sale.changeCurrency)}</Td>
                </tr>
              )}
              {sale.creditMinor > 0 && (
                <tr>
                  <Td>On {customer?.name}&apos;s account</Td>
                  <Td />
                  <Td className="text-right tabular text-amber-700">{money(sale.creditMinor)}</Td>
                </tr>
              )}
            </Table>
          </Card>
        </div>
        <div className="rounded-xl border border-line bg-surface-3 py-4">
          <Receipt db={db} sale={sale} />
        </div>
      </div>

      {returning && <ReturnModal sale={sale} onClose={() => setReturning(false)} />}
      <Modal open={voiding} onClose={() => setVoiding(false)} title={`Void ${sale.number}?`}>
        <div className="space-y-4">
          <p className="text-sm text-muted">Stock goes back on the shelf and any credit is taken off the customer&apos;s account. Hand back the money yourself.</p>
          <ErrorText error={error} />
          <Field label="Reason">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rang up twice" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setVoiding(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (reason.trim().length < 3) return setError("Give a reason");
                void attempt(() => voidSale(sale.id, reason.trim()), setError).then((ok) => {
                  if (!ok) return;
                  setVoiding(false);
                  // Phase 6.8: someone other than the owner offers the owner a WhatsApp message.
                  if (db.settings.alertOnVoid && me?.role !== "owner") setTellOwner(true);
                });
              }}
            >
              Void sale
            </Button>
          </div>
        </div>
      </Modal>
      {tellOwner && (
        <Modal open onClose={() => setTellOwner(false)} title={`${sale.number} voided`}>
          <div className="space-y-4">
            <p className="text-sm text-muted">The owner asked to hear about voids. WhatsApp opens with the message written; press Send.</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setTellOwner(false)}>
                Done
              </Button>
              <a
                className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800"
                target="_blank"
                rel="noopener"
                href={waLink(
                  db.settings.ownerWhatsApp,
                  `${db.shop.name}: ${me?.fullName ?? "Someone"} voided ${sale.number} (${money(sale.totalMinor)}). Reason: ${reason.trim()}`,
                )}
              >
                Tell the owner on WhatsApp
              </a>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
