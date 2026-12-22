"use client";

import { useRef, useState, type FormEvent } from "react";
import { Icons } from "@/components/icons";
import { belowCostWarning, costCorrectionEffect, costText, parseCost } from "@/lib/domain/pricing";
import { OPENING_IMPORT_REF, planImport, planSummary, rejectedRows, type ImportPlan } from "@/lib/domain/productImport";
import { Button, Card, Checkbox, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, StockBadge, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { stockStatus, userName } from "@/lib/data/selectors";
import { downloadCsv, parseCsv, unguardCell } from "@/lib/csv";
import { dateTime, money, parseMoney } from "@/lib/format";
import type { Product } from "@/lib/types";
import { parseQty, qtyText } from "@/lib/domain/units";
import { StarterProductsModal } from "@/components/StarterProducts";

export default function ProductsPage() {
  const { db, saveProduct, toggleFavourite, refresh } = useShop();
  const [q, setQ] = useState("");
  const [level, setLevel] = useState("");
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  // Phase 6.7: the first-day checklist links here with ?starter=1 (this page only renders in the browser, once data is loaded).
  const [starter, setStarter] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("starter") === "1");
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [importing, setImporting] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const list = db.products
    .filter((p) => !q || [p.name, p.sku, p.barcode].some((v) => v.toLowerCase().includes(q.toLowerCase())))
    .filter((p) => !level || stockStatus(p) === level || (level === "attention" && stockStatus(p) !== "ok"))
    .sort((a, b) => a.name.localeCompare(b.name));

  const exportCsv = () =>
    downloadCsv("products.csv", [
      ["sku", "barcode", "name", "category", "price", "avg_cost", "stock", "reorder_at", "favourite"],
      ...db.products.map((p) => [p.sku, p.barcode, p.name, p.category, { minor: p.priceMinor, currency: "USD" as const }, { minor: p.avgCostMinor, currency: "USD" as const }, p.stock, p.reorderAt, p.favourite ? "yes" : "no"]),
    ]);

  const importCsv = async (f: File) => {
    // Cells we guarded against formulas on export (BUG-23) read back as typed.
    const rows = parseCsv(await f.text()).map((r) => r.map(unguardCell));
    if (!rows.length) return setImportMsg("The file is empty.");
    setImportMsg(null);
    setPlan(planImport(db.products, rows)); // RT-12: nothing is written until the owner confirms
  };

  const applyImport = async (p: ImportPlan) => {
    setImporting(true);
    const failed: string[] = [];
    let done = 0;
    for (const c of p.creates) {
      try {
        await saveProduct(
          { name: c.name, category: c.category, priceMinor: c.priceMinor, avgCostMinor: c.avgCostMinor, stock: c.stock, barcode: c.barcode, reorderAt: c.reorderAt, unit: "pcs", favourite: c.favourite, active: true },
          { sku: c.sku, openingRef: OPENING_IMPORT_REF, reload: false },
        );
        done++;
      } catch (e) {
        failed.push(`Row ${c.row}: ${(e as Error).message}`);
      }
    }
    for (const u of p.updates) {
      try {
        await saveProduct(u.next, { reload: false });
        done++;
      } catch (e) {
        failed.push(`Row ${u.row}: ${(e as Error).message}`);
      }
    }
    await refresh(["products", "stock"]);
    setImporting(false);
    setPlan(null);
    const skipped = p.errors.length + failed.length;
    setImportMsg(
      [`${done} product${done === 1 ? "" : "s"} imported or updated.`, ...p.notes, ...(skipped ? [`${skipped} row${skipped === 1 ? "" : "s"} not imported:`, ...p.errors.map((e) => e.reason), ...failed] : [])].join("\n"),
    );
  };

  return (
    <div>
      <PageHeader
        title="Products"
        subtitle={`${db.products.length} products`}
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv}>
              Export
            </Button>
            <Button variant="secondary" onClick={() => file.current?.click()}>
              Import
            </Button>
            <input aria-label="CSV file to import" ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = ""; // the same file can be chosen again after Cancel
                if (f) void importCsv(f);
              }} />
            <Button variant="secondary" onClick={() => setStarter(true)}>
              Starter list
            </Button>
            <Button onClick={() => setEditing("new")}>Add product</Button>
          </>
        }
      />
      {starter && <StarterProductsModal onClose={() => setStarter(false)} />}
      {importMsg && <p className="mb-3 whitespace-pre-line rounded-lg bg-brand-50 p-3 text-sm">{importMsg}</p>}
      {plan && (
        <Modal open onClose={() => !importing && setPlan(null)} title="Check the import" wide>
          <p className="font-semibold">{planSummary(plan)}</p>
          {plan.creates.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold">New products</h3>
              <ul className="mt-1 max-h-40 overflow-auto text-sm text-muted">
                {plan.creates.map((c) => (
                  <li key={c.row}>
                    {c.name}: {money(c.priceMinor)}
                    {c.stock ? `, opening stock ${c.stock} at ${money(c.avgCostMinor)}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.updates.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold">Updates</h3>
              <ul className="mt-1 max-h-40 overflow-auto text-sm text-muted">
                {plan.updates.map((u) => (
                  <li key={u.row}>
                    {u.product.name}: {u.changes.join(", ")}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.notes.map((n) => (
            <p key={n} className="mt-3 text-sm text-muted">
              {n}
            </p>
          ))}
          {plan.errors.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold text-red-700">Not imported</h3>
              <ul className="mt-1 max-h-40 overflow-auto text-sm text-red-700">
                {plan.errors.map((e) => (
                  <li key={e.row}>{e.reason}</li>
                ))}
              </ul>
              <Button variant="secondary" className="mt-2" onClick={() => downloadCsv("rejected-rows.csv", rejectedRows(plan))}>
                Download rejected rows
              </Button>
            </div>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" disabled={importing} onClick={() => setPlan(null)}>
              Cancel
            </Button>
            <Button disabled={importing || !(plan.creates.length + plan.updates.length)} onClick={() => void applyImport(plan)}>
              {importing ? "Importing…" : `Confirm import (${plan.creates.length + plan.updates.length})`}
            </Button>
          </div>
        </Modal>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <Input aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, SKU or barcode" className="w-80" />
        <Select value={level} onChange={(e) => setLevel(e.target.value)} className="w-48" aria-label="Stock level">
          <option value="">All stock levels</option>
          <option value="attention">Low or out</option>
          <option value="low">Low</option>
          <option value="out">Out of stock</option>
          <option value="ok">In stock</option>
        </Select>
      </div>
      <Card>
        {!list.length ? (
          <Empty title="No products match" />
        ) : (
          <Table head={["Product", "Category", "Price", "Avg cost", "Margin", "In stock", ""]}>
            {list.map((p) => (
              <tr key={p.id} className="hover:bg-surface-2">
                <Td>
                  <div className="flex items-center gap-1.5 font-medium">
                    <button onClick={() => void toggleFavourite(p.id).catch((e: Error) => alert(e.message))} aria-label={p.favourite ? "Remove from favourites" : "Add to favourites"} className={p.favourite ? "text-amber-500" : "text-slate-300 hover:text-amber-400"}>
                      <Icons.star width={15} height={15} />
                    </button>
                    {p.name}
                  </div>
                  <div className="text-xs text-subtle">
                    {p.sku} · {p.barcode}
                  </div>
                </Td>
                <Td className="text-muted">{p.category}</Td>
                <Td className="font-semibold tabular">{money(p.priceMinor)}</Td>
                <Td className="tabular">{money(p.avgCostMinor)}</Td>
                <Td className="tabular">{p.priceMinor ? (((p.priceMinor - p.avgCostMinor) / p.priceMinor) * 100).toFixed(1) : "0.0"}%</Td>
                <Td>
                  <span className="mr-2 tabular">
                    {qtyText(p.stock)} {p.unit}
                  </span>
                  <StockBadge stock={p.stock} reorderAt={p.reorderAt} />
                </Td>
                <Td className="text-right">
                  <button onClick={() => setEditing(p)} className="font-semibold hover:underline">
                    Edit
                  </button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {editing && <ProductForm product={editing === "new" ? null : editing} categories={db.categories} onClose={() => setEditing(null)} onSave={saveProduct} />}
    </div>
  );
}

function ProductForm({ product, categories, onClose, onSave }: { product: Product | null; categories: string[]; onClose: () => void; onSave: ReturnType<typeof useShop>["saveProduct"] }) {
  const [f, setF] = useState({
    name: product?.name ?? "",
    category: product?.category ?? categories[0] ?? "",
    newCategory: "",
    price: product ? (product.priceMinor / 100).toFixed(2) : "",
    cost: product ? (product.avgCostMinor / 100).toFixed(2) : "",
    barcode: product?.barcode ?? "",
    reorderAt: String(product?.reorderAt ?? 5),
    openingStock: "0",
    unit: product?.unit ?? "pcs",
    decimalQty: product?.decimalQty ?? false,
    packSize: product?.packSize ? String(product.packSize) : "",
    bulkPrice: product?.bulkPriceMinor != null ? (product.bulkPriceMinor / 100).toFixed(2) : "",
    favourite: product?.favourite ?? false,
    active: product?.active ?? true,
  });
  const [error, setError] = useErrorAbout([f]);
  const [correcting, setCorrecting] = useState(false);
  // BUG-20: a price below cost needs a deliberate tick (it is cleared whenever the price or cost changes).
  const [belowCostOk, setBelowCostOk] = useState(false);
  const typedPrice = parseMoney(f.price);
  const typedCost = product ? product.avgCostMinor : f.cost ? parseMoney(f.cost) : 0;
  const lossWarning = Number.isNaN(typedPrice) || Number.isNaN(typedCost) ? null : belowCostWarning(typedPrice, typedCost);
  const setPriceOrCost = (patch: Partial<typeof f>) => {
    setF({ ...f, ...patch });
    setBelowCostOk(false);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const priceMinor = parseMoney(f.price);
    const costMinor = f.cost ? parseMoney(f.cost) : 0;
    if (Number.isNaN(priceMinor) || Number.isNaN(costMinor)) return setError("Prices must be numbers like 1 or 1.50");
    if (lossWarning && !belowCostOk) return setError(`${lossWarning}. Tick the box to confirm you want to sell at a loss.`);
    const reorderAt = f.reorderAt.trim() ? parseQty(f.reorderAt, f.decimalQty) : 0;
    const openingStock = f.openingStock.trim() ? parseQty(f.openingStock, f.decimalQty) : 0;
    if (Number.isNaN(reorderAt) || Number.isNaN(openingStock)) return setError(f.decimalQty ? "Quantities are numbers like 2 or 0.75" : "Quantities are whole numbers (tick Sold by weight or length for decimals)");
    const packSize = f.packSize.trim() ? Number(f.packSize) : null;
    if (packSize !== null && (!Number.isInteger(packSize) || packSize < 2)) return setError("A pack holds at least 2");
    const bulkPriceMinor = f.bulkPrice.trim() ? parseMoney(f.bulkPrice) : null;
    if (Number.isNaN(bulkPriceMinor)) return setError("Prices must be numbers like 1 or 1.50");
    void attempt(
      () =>
        onSave({
          id: product?.id,
          name: f.name.trim(),
          category: f.category === "__new" ? f.newCategory.trim() : f.category,
          priceMinor,
          avgCostMinor: costMinor,
          barcode: f.barcode.trim(),
          reorderAt,
          stock: product ? product.stock : openingStock,
          unit: f.unit.trim() || "pcs",
          decimalQty: f.decimalQty,
          packSize,
          bulkPriceMinor,
          favourite: f.favourite,
          active: f.active,
        }),
      setError,
    ).then((ok) => ok && onClose());
  };

  return (
    <Modal open onClose={onClose} title={product ? `Edit ${product.name}` : "Add product"} wide>
      <form onSubmit={submit} className="space-y-4">
        <ErrorText error={error} />
        <Field label="Name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
              <option value="__new">+ New category…</option>
            </Select>
          </Field>
          {f.category === "__new" ? (
            <Field label="New category name">
              <Input value={f.newCategory} onChange={(e) => setF({ ...f, newCategory: e.target.value })} required />
            </Field>
          ) : (
            <Field label="Barcode (optional)">
              <Input value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} />
            </Field>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Selling price (USD)" hint="Includes any tax">
            <Input inputMode="decimal" value={f.price} onChange={(e) => setPriceOrCost({ price: e.target.value })} required aria-invalid={!!lossWarning} />
          </Field>
          {product ? (
            <Field label="Average cost (USD)" hint="Changes through goods received or a cost correction">
              <div className="flex h-10 items-center gap-3">
                <span className="font-semibold tabular">{money(product.avgCostMinor)}</span>
                <button type="button" className="text-sm font-semibold text-link hover:underline" onClick={() => setCorrecting(true)}>
                  Correct cost
                </button>
              </div>
            </Field>
          ) : (
            <Field label="Cost price (USD)">
              <Input inputMode="decimal" value={f.cost} onChange={(e) => setPriceOrCost({ cost: e.target.value })} />
            </Field>
          )}
          <Field label="Reorder when at">
            <Input inputMode={f.decimalQty ? "decimal" : "numeric"} value={f.reorderAt} onChange={(e) => setF({ ...f, reorderAt: e.target.value })} />
          </Field>
        </div>
        {lossWarning && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
            <p className="font-semibold">{lossWarning}</p>
            <div className="mt-2">
              <Checkbox label="I want to sell this below cost" checked={belowCostOk} onChange={setBelowCostOk} />
            </div>
          </div>
        )}
        <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <Checkbox
              label="Sold by weight or length"
              hint="Sell, receive and count in decimals, e.g. 0.75 kg. Leave off for things sold one by one."
              checked={f.decimalQty}
              onChange={(v) => setF({ ...f, decimalQty: v, unit: v && f.unit === "pcs" ? "kg" : !v && f.unit === "kg" ? "pcs" : f.unit })}
            />
          </div>
          <Field label="Unit" hint="e.g. pcs, kg, m, litre">
            <Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
          </Field>
          <Field label="Pack size (optional)" hint="e.g. 24 in a case">
            <Input inputMode="numeric" value={f.packSize} onChange={(e) => setF({ ...f, packSize: e.target.value.replace(/\D/g, "") })} />
          </Field>
          <Field label="Bulk price each (USD)" hint="From the pack size up; empty = none">
            <Input inputMode="decimal" value={f.bulkPrice} onChange={(e) => setF({ ...f, bulkPrice: e.target.value })} disabled={!f.packSize} />
          </Field>
        </div>
        {!product && (
          <Field label="Opening stock" hint="How many you have on the shelf now">
            <Input inputMode={f.decimalQty ? "decimal" : "numeric"} value={f.openingStock} onChange={(e) => setF({ ...f, openingStock: e.target.value })} className="w-40" />
          </Field>
        )}
        {product && <PriceHistory productId={product.id} />}
        <Checkbox label="Favourite (shown first on the till)" checked={f.favourite} onChange={(v) => setF({ ...f, favourite: v })} />
        <Checkbox label="Active (available to sell)" checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!!lossWarning && !belowCostOk}>
            Save product
          </Button>
        </div>
      </form>
      {product && correcting && <CostCorrection product={product} onClose={() => setCorrecting(false)} />}
    </Modal>
  );
}

function PriceHistory({ productId }: { productId: string }) {
  const { db } = useShop();
  const rows = db.priceHistory.filter((h) => h.productId === productId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  if (!rows.length) return null;
  return (
    <details className="rounded-lg border border-line p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Price and cost history</summary>
      <table className="mt-2 w-full">
        <tbody>
          {rows.map((h) => (
            <tr key={h.id} className="border-t border-line">
              <td className="py-1">{dateTime(h.at)}</td>
              <td className="py-1 tabular">Price {money(h.priceMinor)}</td>
              <td className="py-1 tabular">Cost {money(h.avgCostMinor)}</td>
              <td className="py-1 text-subtle">{userName(db, h.userId)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Correct a wrong cost: revalues the stock on hand, and the difference goes to the P&L. */
function CostCorrection({ product, onClose }: { product: Product; onClose: () => void }) {
  const { correctCost } = useShop();
  // RT-03: left blank, so the preview shows no effect until a new cost is typed.
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useErrorAbout([cost, note]);
  const newCost = parseCost(cost);
  const effect = costCorrectionEffect(product.stock, product.avgCostMinor, cost);
  return (
    <Modal open onClose={onClose} title={`Correct the cost of ${product.name}`}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <p className="text-sm text-muted">
          Use this only when the cost is wrong (for example, a goods received entry with the wrong price). The {Math.max(0, product.stock)} {product.unit} in stock are revalued
          and the difference shows on the profit and loss as a stock revaluation.
        </p>
        <Field label="Correct cost (USD)" hint={`Now US$${costText(product.avgCostMinor)}`}>
          <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder={costText(product.avgCostMinor)} />
        </Field>
        <Field label="Why">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Invoice INV-77 was US$2.60, not US$2.06" />
        </Field>
        <p className="text-sm font-semibold">
          Effect on profit: {effect > 0 ? "+" : ""}
          {money(effect)}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              void attempt(async () => {
                if (Number.isNaN(newCost)) throw new Error("Enter a cost like 1.20 or 0.8833");
                await correctCost(product.id, newCost, note.trim());
              }, setError).then((ok) => ok && onClose())
            }
          >
            Save correction
          </Button>
        </div>
      </div>
    </Modal>
  );
}
