"use client";

import { SearchKeyed } from "@/components/SearchKeyed";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, Checkbox, Empty, ErrorText, Field, Input, Modal, PageHeader, Segmented, Select, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { PayModal } from "@/components/PayModal";
import { useShop } from "@/lib/data/store";
import { currentRate, owedToSuppliers, supplierMethods } from "@/lib/data/selectors";
import { dateTime, harareDate, money, parseMoney } from "@/lib/format";
import type { Supplier } from "@/lib/types";
import { qtyChars, roundQty } from "@/lib/domain/units";

const TABS = [
  ["received", "Goods received"],
  ["suppliers", "Suppliers"],
  ["orders", "Reorder list"],
] as const;

type Tab = (typeof TABS)[number][0];

export default function BuyingPage() {
  return <SearchKeyed>{(q) => <Buying initialTab={TABS.some(([k]) => k === q.get("tab")) ? (q.get("tab") as Tab) : "received"} receive={q.get("receive") === "1"} />}</SearchKeyed>;
}

function Buying({ initialTab, receive }: { initialTab: Tab; receive: boolean }) {
  const { db, paySupplier } = useShop();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [receiving, setReceiving] = useState<string[] | null>(receive ? [] : null);
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const [paying, setPaying] = useState<Supplier | null>(null);
  const [returning, setReturning] = useState(false);
  const supplierName = (id: string) => db.suppliers.find((s) => s.id === id)?.name ?? "—";
  const reorder = db.products.filter((p) => p.stock <= p.reorderAt).sort((a, b) => a.stock - b.stock);

  return (
    <div>
      <PageHeader
        title="Buying stock"
        subtitle={`Goods received, suppliers and what you owe them · You owe ${money(owedToSuppliers(db))}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setReturning(true)}>
              Return to supplier
            </Button>
            <Button onClick={() => setReceiving([])}>Receive stock</Button>
          </>
        }
      />
      <Segmented options={TABS} value={tab} onChange={setTab} className="mb-4" />

      {tab === "received" && (
        <Card>
          {!db.receipts.length ? (
            <Empty title="No goods received yet" />
          ) : (
            <Table head={["Number", "Date", "Supplier", "Items", "Total", "Paid?"]}>
              {[...db.receipts]
                .sort((a, b) => b.at.localeCompare(a.at))
                .map((r) => (
                  <tr key={r.id}>
                    <Td>
                      <div className="font-medium">{r.number}</div>
                      <div className="text-xs text-subtle">Inv {r.invoiceRef || "—"}</div>
                    </Td>
                    <Td>{dateTime(r.at)}</Td>
                    <Td>{supplierName(r.supplierId)}</Td>
                    <Td className="tabular">{r.items.length}</Td>
                    <Td className="font-semibold tabular">{money(r.totalMinor)}</Td>
                    <Td>{r.paid ? <Badge tone="green">Paid</Badge> : <Badge tone="amber">On account</Badge>}</Td>
                  </tr>
                ))}
            </Table>
          )}
        </Card>
      )}

      {tab === "suppliers" && (
        <Card title="Suppliers" action={<Button size="sm" variant="secondary" onClick={() => setEditing("new")}>Add supplier</Button>}>
          <Table head={["Supplier", "Phone", "You owe", ""]}>
            {db.suppliers.map((s) => (
              <tr key={s.id}>
                <Td className="font-medium">{s.name}</Td>
                <Td>{s.phone}</Td>
                <Td className={`tabular ${s.balanceMinor ? "font-semibold text-amber-700" : ""}`}>{money(s.balanceMinor)}</Td>
                <Td className="space-x-3 text-right">
                  {s.balanceMinor > 0 && (
                    <button className="font-semibold hover:underline" onClick={() => setPaying(s)}>
                      Record payment
                    </button>
                  )}
                  <Link href={`/buying/suppliers/${s.id}`} className="font-semibold hover:underline">
                    Statement
                  </Link>
                  <button className="font-semibold hover:underline" onClick={() => setEditing(s)}>
                    Edit
                  </button>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "orders" && (
        <Card title="Items at or below their reorder level" action={reorder.length > 0 && <Button size="sm" onClick={() => setReceiving(reorder.map((p) => p.id))}>Receive these</Button>}>
          {!reorder.length ? (
            <Empty title="Nothing needs reordering" />
          ) : (
            <Table head={["Product", "In stock", "Reorder at", "Suggested order", "Last cost"]}>
              {reorder.map((p) => (
                <tr key={p.id}>
                  <Td className="font-medium">{p.name}</Td>
                  <Td className="tabular">{p.stock}</Td>
                  <Td className="tabular">{p.reorderAt}</Td>
                  <Td className="tabular">{Math.max(1, p.reorderAt * 2 - p.stock)}</Td>
                  <Td className="tabular">{money(p.avgCostMinor)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {returning && <SupplierReturnModal onClose={() => setReturning(false)} />}
      {receiving && <ReceiveModal preselect={receiving} onClose={() => setReceiving(null)} />}
      {editing && <SupplierModal supplier={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {paying && (
        <PayModal
          title={`Pay ${paying.name}`}
          balanceMinor={paying.balanceMinor}
          methods={supplierMethods(db)}
          rate={currentRate(db)}
          withDate
          onClose={() => setPaying(null)}
          onPay={(p) => paySupplier(paying.id, p)}
        />
      )}
    </div>
  );
}

function ReceiveModal({ preselect, onClose }: { preselect: string[]; onClose: () => void }) {
  const { db, receiveStock } = useShop();
  const [supplierId, setSupplierId] = useState(db.suppliers[0]?.id ?? "");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [paid, setPaid] = useState(false);
  const methods = supplierMethods(db);
  const [methodId, setMethodId] = useState(methods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const method = methods.find((m) => m.id === methodId);
  const [lines, setLines] = useState(() =>
    preselect.map((id) => {
      const p = db.products.find((x) => x.id === id)!;
      return { productId: id, qty: String(Math.max(1, p.reorderAt * 2 - p.stock)), cost: (p.avgCostMinor / 100).toFixed(2), expiry: "" };
    }),
  );
  const [error, setError] = useErrorAbout([supplierId, invoiceRef, paid, methodId, reference, lines]);
  const product = (id: string) => db.products.find((p) => p.id === id);
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (parseMoney(l.cost) || 0), 0);

  const save = () =>
    void attempt(async () => {
      const items = lines.map((l) => ({ productId: l.productId, qty: Number(l.qty) || 0, unitCostMinor: parseMoney(l.cost), expiryDate: l.expiry || null }));
      if (items.some((i) => !i.productId || i.qty <= 0 || Number.isNaN(i.unitCostMinor))) throw new Error("Each line needs a product, a quantity and a cost");
      if (paid && method?.requiresReference && !reference.trim()) throw new Error(`Enter the ${method.name} reference`);
      await receiveStock({ supplierId, invoiceRef, items, paid, ...(paid ? { payment: { methodId, reference: reference.trim() || null } } : {}) });
    }, setError).then((ok) => ok && onClose());

  return (
    <Modal open onClose={onClose} title="Receive stock" wide>
      <div className="space-y-4">
        <ErrorText error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier">
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              {db.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Supplier invoice number">
            <Input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_80px_100px_28px] gap-2 text-xs font-medium uppercase text-subtle sm:grid-cols-[1fr_80px_100px_150px_28px]">
            <span>Product</span>
            <span>Qty</span>
            <span>Unit cost</span>
            <span className="hidden sm:block">Expires (optional)</span>
            <span />
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_80px_100px_28px] gap-2 sm:grid-cols-[1fr_80px_100px_150px_28px]">
              <Select aria-label={`Line ${i + 1} product`} value={l.productId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: e.target.value, cost: ((db.products.find((p) => p.id === e.target.value)?.avgCostMinor ?? 0) / 100).toFixed(2) } : x)))}>
                <option value="">Choose…</option>
                {db.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <div>
                <Input
                  aria-label={`Line ${i + 1} quantity`}
                  inputMode={product(l.productId)?.decimalQty ? "decimal" : "numeric"}
                  value={l.qty}
                  onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: qtyChars(e.target.value, product(x.productId)?.decimalQty) } : x)))}
                />
                {product(l.productId)?.packSize && (
                  <button
                    type="button"
                    className="mt-0.5 text-xs font-semibold text-link hover:underline"
                    onClick={() => setLines(lines.map((x, j) => (j === i ? { ...x, qty: String(roundQty((Number(x.qty) || 0) + (product(x.productId)?.packSize ?? 0))) } : x)))}
                  >
                    +1 pack ({product(l.productId)?.packSize})
                  </button>
                )}
              </div>
              <Input aria-label={`Line ${i + 1} unit cost (USD)`} inputMode="decimal" value={l.cost} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, cost: e.target.value } : x)))} />
              <Input
                type="date"
                aria-label={`Line ${i + 1} expiry date`}
                className="order-last col-span-4 sm:order-none sm:col-span-1"
                value={l.expiry}
                min={harareDate()}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, expiry: e.target.value } : x)))}
              />
              <button onClick={() => setLines(lines.filter((_, j) => j !== i))} className="text-subtle hover:text-red-600" aria-label="Remove line">
                ✕
              </button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => setLines([...lines, { productId: "", qty: "1", cost: "", expiry: "" }])}>
            Add line
          </Button>
        </div>
        <Checkbox label="Paid now" hint="Leave off if it goes on your account with the supplier." checked={paid} onChange={setPaid} />
        {paid && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Paid by" hint={method?.currency === "ZWG" ? `ZiG at today's rate of ${currentRate(db)}` : undefined}>
              <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            {method?.requiresReference && (
              <Field label="Reference">
                <Input value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            )}
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="text-lg font-bold">Total {money(Math.round(total))}</span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save}>Receive stock</Button>
          </div>
        </div>
        <p className="text-xs text-subtle">Average cost is recalculated for each product (weighted by quantity on hand).</p>
      </div>
    </Modal>
  );
}

function SupplierModal({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const { saveSupplier } = useShop();
  const [name, setName] = useState(supplier?.name ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [error, setError] = useErrorAbout([name, phone]);
  return (
    <Modal open onClose={onClose} title={supplier ? "Edit supplier" : "Add supplier"}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void attempt(() => (name.trim() ? saveSupplier({ id: supplier?.id, name: name.trim(), phone }) : (() => { throw new Error("Enter a name"); })()), setError).then((ok) => ok && onClose())}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Goods going back to a supplier: valued at average cost, taken off what you owe them. */
function SupplierReturnModal({ onClose }: { onClose: () => void }) {
  const { db, returnToSupplier } = useShop();
  const [supplierId, setSupplierId] = useState(db.suppliers[0]?.id ?? "");
  const [lines, setLines] = useState<{ productId: string; qty: string }[]>([{ productId: "", qty: "1" }]);
  const [creditNote, setCreditNote] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useErrorAbout([supplierId, lines, creditNote, note]);
  const product = (id: string) => db.products.find((p) => p.id === id);
  const total = lines.reduce((t, l) => t + (Number(l.qty) || 0) * (product(l.productId)?.avgCostMinor ?? 0), 0);
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const save = () =>
    void attempt(() => {
      const items = lines.filter((l) => l.productId && Number(l.qty) > 0).map((l) => ({ productId: l.productId, qty: Number(l.qty) }));
      if (!items.length) throw new Error("Add at least one item");
      return returnToSupplier(supplierId, items, creditNote.trim(), note.trim());
    }, setError).then((ok) => ok && onClose());

  return (
    <Modal open onClose={onClose} title="Return goods to a supplier" wide>
      <div className="space-y-4">
        <ErrorText error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier">
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              {db.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Supplier's credit note (optional)">
            <Input value={creditNote} onChange={(e) => setCreditNote(e.target.value)} />
          </Field>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem] gap-2">
            <Select value={l.productId} onChange={(e) => set(i, { productId: e.target.value })} aria-label="Product">
              <option value="">Choose a product…</option>
              {db.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.stock} in stock)
                </option>
              ))}
            </Select>
            <Input inputMode={product(l.productId)?.decimalQty ? "decimal" : "numeric"} value={l.qty} onChange={(e) => set(i, { qty: qtyChars(e.target.value, product(l.productId)?.decimalQty) })} aria-label="Quantity" className="text-right" />
          </div>
        ))}
        <Button variant="link" onClick={() => setLines([...lines, { productId: "", qty: "1" }])}>
          + Add another product
        </Button>
        <Field label="Note (optional)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Damaged in delivery" />
        </Field>
        <p className="text-sm">
          Value at average cost: <strong>{money(Math.round(total))}</strong>. This comes off what you owe the supplier, and the stock goes down.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Record return</Button>
        </div>
      </div>
    </Modal>
  );
}
