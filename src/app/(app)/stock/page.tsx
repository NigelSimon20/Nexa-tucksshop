"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Segmented, Select, StockBadge, Table, Td, attempt } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { stockStatus, stockValue, userName } from "@/lib/data/selectors";
import { dateTime, money } from "@/lib/format";
import type { StockAdjustment } from "@/lib/types";

const TABS = [
  ["levels", "Stock levels"],
  ["takes", "Stock takes"],
  ["adjustments", "Adjustments"],
  ["ledger", "Movement ledger"],
] as const;

const REASONS: [StockAdjustment["reason"], string, number][] = [
  ["damaged", "Damaged", -1],
  ["expired", "Expired", -1],
  ["theft", "Theft / missing", -1],
  ["own_use", "Own use", -1],
  ["found", "Found / extra", 1],
  ["correction", "Correction", 1],
];

export default function StockPage() {
  const { db } = useShop();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("levels");
  const [filter, setFilter] = useState("");
  const [adjusting, setAdjusting] = useState(false);
  const [counting, setCounting] = useState(false);
  const [ledgerProduct, setLedgerProduct] = useState("");
  const name = (id: string) => db.products.find((p) => p.id === id)?.name ?? "—";

  return (
    <div>
      <PageHeader
        title="Stock"
        subtitle={`Stock value at cost: ${money(stockValue(db))}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setCounting(true)}>
              New stock take
            </Button>
            <Button onClick={() => setAdjusting(true)}>Adjust stock</Button>
          </>
        }
      />
      <Segmented options={TABS} value={tab} onChange={setTab} className="mb-4" />

      {tab === "levels" && (
        <Card
          title="Current stock"
          action={
            <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-44" aria-label="Filter">
              <option value="">All items</option>
              <option value="low">Low</option>
              <option value="out">Out of stock</option>
            </Select>
          }
        >
          <Table head={["Product", "In stock", "Reorder at", "Avg cost", "Value"]}>
            {db.products
              .filter((p) => !filter || stockStatus(p) === filter)
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => (
                <tr key={p.id}>
                  <Td>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-slate-500">{p.sku}</div>
                  </Td>
                  <Td>
                    <span className="mr-2 tabular">
                      {p.stock} {p.unit}
                    </span>
                    <StockBadge stock={p.stock} reorderAt={p.reorderAt} />
                  </Td>
                  <Td className="tabular text-slate-600">{p.reorderAt}</Td>
                  <Td className="tabular">{money(p.avgCostMinor)}</Td>
                  <Td className="tabular">{money(Math.max(0, p.stock) * p.avgCostMinor)}</Td>
                </tr>
              ))}
          </Table>
        </Card>
      )}

      {tab === "takes" && (
        <Card>
          {!db.stockTakes.length ? (
            <Empty title="No stock takes yet">Count what is on the shelf and the system corrects the numbers.</Empty>
          ) : (
            <Table head={["Number", "Date", "Counted by", "Lines", "Differences"]}>
              {db.stockTakes.map((t) => {
                const diffs = t.lines.filter((l) => l.counted !== l.expected);
                return (
                  <tr key={t.id}>
                    <Td className="font-medium">{t.number}</Td>
                    <Td>{dateTime(t.at)}</Td>
                    <Td>{userName(db, t.userId)}</Td>
                    <Td className="tabular">{t.lines.length}</Td>
                    <Td>{diffs.length ? diffs.map((d) => `${name(d.productId)} ${d.counted - d.expected > 0 ? "+" : ""}${d.counted - d.expected}`).join(", ") : <Badge tone="green">All matched</Badge>}</Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
      )}

      {tab === "adjustments" && (
        <Card>
          {!db.adjustments.length ? (
            <Empty title="No adjustments yet">Record damaged, expired or missing stock with “Adjust stock”.</Empty>
          ) : (
            <Table head={["Number", "Date", "Product", "Qty", "Reason", "By"]}>
              {db.adjustments.map((a) => (
                <tr key={a.id}>
                  <Td className="font-medium">{a.number}</Td>
                  <Td>{dateTime(a.at)}</Td>
                  <Td>{name(a.productId)}</Td>
                  <Td className={`tabular ${a.qty < 0 ? "text-red-600" : "text-emerald-700"}`}>{a.qty > 0 ? `+${a.qty}` : a.qty}</Td>
                  <Td>
                    {REASONS.find((r) => r[0] === a.reason)?.[1]}
                    {a.note && <span className="text-slate-500"> · {a.note}</span>}
                  </Td>
                  <Td>{userName(db, a.userId)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === "ledger" && (
        <Card
          title="Every stock movement"
          action={
            <Select value={ledgerProduct} onChange={(e) => setLedgerProduct(e.target.value)} className="w-56" aria-label="Product">
              <option value="">All products</option>
              {db.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          }
        >
          <Table head={["Time", "Product", "Type", "Qty", "Document", "By"]}>
            {db.movements
              .filter((m) => !ledgerProduct || m.productId === ledgerProduct)
              .sort((a, b) => b.at.localeCompare(a.at))
              .slice(0, 200)
              .map((m) => (
                <tr key={m.id}>
                  <Td>{dateTime(m.at)}</Td>
                  <Td>{name(m.productId)}</Td>
                  <Td className="capitalize">{m.type}</Td>
                  <Td className={`tabular ${m.qty < 0 ? "text-red-600" : "text-emerald-700"}`}>{m.qty > 0 ? `+${m.qty}` : m.qty}</Td>
                  <Td className="font-mono text-xs">{m.ref}</Td>
                  <Td>{userName(db, m.userId)}</Td>
                </tr>
              ))}
          </Table>
          <p className="mt-3 text-xs text-slate-500">Latest 200 movements. The ledger is append-only: corrections are new lines, never edits.</p>
        </Card>
      )}

      {adjusting && <AdjustModal onClose={() => setAdjusting(false)} />}
      {counting && <StockTakeModal onClose={() => setCounting(false)} />}
    </div>
  );
}

function AdjustModal({ onClose }: { onClose: () => void }) {
  const { db, adjustStock } = useShop();
  const [productId, setProductId] = useState("");
  const [reason, setReason] = useState<StockAdjustment["reason"]>("damaged");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const sign = REASONS.find((r) => r[0] === reason)![2];
  const p = db.products.find((x) => x.id === productId);

  return (
    <Modal open onClose={onClose} title="Adjust stock">
      <div className="space-y-4">
        <ErrorText error={error} />
        <Field label="Product">
          <Select value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Choose…</option>
            {db.products.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} ({x.stock} in stock)
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Reason">
            <Select value={reason} onChange={(e) => setReason(e.target.value as StockAdjustment["reason"])}>
              {REASONS.map(([k, l, s]) => (
                <option key={k} value={k}>
                  {l} ({s < 0 ? "remove" : "add"})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Quantity">
            <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {p && (
          <p className="text-sm text-slate-600">
            {p.name}: {p.stock} → <strong>{p.stock + sign * (Number(qty) || 0)}</strong>. Cost impact {money(sign * (Number(qty) || 0) * p.avgCostMinor)}.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void attempt(() => adjustStock({ productId, qty: sign * Math.abs(Number(qty) || 0), reason, note }), setError).then((ok) => ok && onClose())}>Save adjustment</Button>
        </div>
      </div>
    </Modal>
  );
}

function StockTakeModal({ onClose }: { onClose: () => void }) {
  const { db, recordStockTake } = useShop();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const entered = Object.entries(counts).filter(([, v]) => v.trim() !== "");

  return (
    <Modal open onClose={onClose} title="Stock take" wide>
      <p className="mb-3 text-sm text-slate-600">Count each item on the shelf. Leave blank to skip. Differences are recorded in the movement ledger.</p>
      <ErrorText error={error} />
      <div className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto">
        {db.products.map((p) => {
          const v = counts[p.id] ?? "";
          const diff = v.trim() === "" ? null : (Number(v) || 0) - p.stock;
          return (
            <div key={p.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex-1">
                {p.name} <span className="text-sm text-slate-500">· system {p.stock}</span>
              </span>
              {diff !== null && diff !== 0 && <span className={`text-sm tabular ${diff < 0 ? "text-red-600" : "text-emerald-700"}`}>{diff > 0 ? `+${diff}` : diff}</span>}
              <Input inputMode="numeric" value={v} onChange={(e) => setCounts({ ...counts, [p.id]: e.target.value.replace(/\D/g, "") })} className="w-24 text-right" aria-label={`${p.name} counted`} />
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={!entered.length}
          onClick={() => void attempt(() => recordStockTake(entered.map(([productId, v]) => ({ productId, counted: Number(v) || 0 }))), setError).then((ok) => ok && onClose())}
        >
          Save count ({entered.length})
        </Button>
      </div>
    </Modal>
  );
}
