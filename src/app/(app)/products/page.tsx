"use client";

import { useRef, useState, type FormEvent } from "react";
import { Icons } from "@/components/icons";
import { belowCostWarning } from "@/lib/domain/pricing";
import { Button, Card, Checkbox, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, StockBadge, Table, Td, attempt, useErrorAbout } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { stockStatus, userName } from "@/lib/data/selectors";
import { downloadCsv, parseCsv, unguardCell } from "@/lib/csv";
import { dateTime, money, parseMoney } from "@/lib/format";
import type { Product } from "@/lib/types";

export default function ProductsPage() {
  const { db, saveProduct, toggleFavourite } = useShop();
  const [q, setQ] = useState("");
  const [level, setLevel] = useState("");
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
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
    const [head, ...body] = rows;
    if (!head) return setImportMsg("The file is empty.");
    // "price (USD)" as exported (BUG-22) and plain "price" both match.
    const col = (n: string) => head.findIndex((h) => h.trim().toLowerCase().replace(/\s*\((usd|%)\)$/, "") === n);
    const [iName, iCat, iPrice, iCost, iBarcode, iReorder] = ["name", "category", "price", "avg_cost", "barcode", "reorder_at"].map(col);
    if (iName! < 0 || iPrice! < 0) return setImportMsg('The first row must include at least "name" and "price" columns.');
    let added = 0;
    const problems: string[] = [];
    for (const [i, r] of body.entries()) {
      const price = parseMoney(r[iPrice!] ?? "");
      if (!r[iName!]?.trim() || Number.isNaN(price)) {
        problems.push(`row ${i + 2}`);
        continue;
      }
      const existing = db.products.find((p) => p.name.toLowerCase() === r[iName!]!.trim().toLowerCase());
      try {
        await saveProduct({
          ...(existing ?? { stock: 0, unit: "pcs", favourite: false, active: true }),
          id: existing?.id,
          name: r[iName!]!.trim(),
          category: (iCat! >= 0 && r[iCat!]?.trim()) || existing?.category || "Groceries",
          priceMinor: price,
          avgCostMinor: iCost! >= 0 && r[iCost!] ? parseMoney(r[iCost!]!) || 0 : existing?.avgCostMinor ?? 0,
          barcode: (iBarcode! >= 0 && r[iBarcode!]?.trim()) || existing?.barcode || "",
          reorderAt: iReorder! >= 0 ? Number(r[iReorder!]) || 0 : existing?.reorderAt ?? 0,
        });
        added++;
      } catch {
        problems.push(`row ${i + 2}`);
      }
    }
    setImportMsg(`${added} products imported or updated.${problems.length ? ` Skipped: ${problems.join(", ")}.` : ""}`);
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
            <input aria-label="CSV file to import" ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && void importCsv(e.target.files[0])} />
            <Button onClick={() => setEditing("new")}>Add product</Button>
          </>
        }
      />
      {importMsg && <p className="mb-3 rounded-lg bg-brand-50 p-3 text-sm">{importMsg}</p>}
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
              <tr key={p.id} className="hover:bg-slate-50">
                <Td>
                  <div className="flex items-center gap-1.5 font-medium">
                    <button onClick={() => void toggleFavourite(p.id).catch((e: Error) => alert(e.message))} aria-label={p.favourite ? "Remove from favourites" : "Add to favourites"} className={p.favourite ? "text-amber-500" : "text-slate-300 hover:text-amber-400"}>
                      <Icons.star width={15} height={15} />
                    </button>
                    {p.name}
                  </div>
                  <div className="text-xs text-slate-500">
                    {p.sku} · {p.barcode}
                  </div>
                </Td>
                <Td className="text-slate-600">{p.category}</Td>
                <Td className="font-semibold tabular">{money(p.priceMinor)}</Td>
                <Td className="tabular">{money(p.avgCostMinor)}</Td>
                <Td className="tabular">{p.priceMinor ? (((p.priceMinor - p.avgCostMinor) / p.priceMinor) * 100).toFixed(1) : "0.0"}%</Td>
                <Td>
                  <span className="mr-2 tabular">
                    {p.stock} {p.unit}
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
    void attempt(
      () =>
        onSave({
          id: product?.id,
          name: f.name.trim(),
          category: f.category === "__new" ? f.newCategory.trim() : f.category,
          priceMinor,
          avgCostMinor: costMinor,
          barcode: f.barcode.trim(),
          reorderAt: Number(f.reorderAt) || 0,
          stock: product ? product.stock : Number(f.openingStock) || 0,
          unit: f.unit,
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
                <button type="button" className="text-sm font-semibold text-brand-700 hover:underline" onClick={() => setCorrecting(true)}>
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
            <Input inputMode="numeric" value={f.reorderAt} onChange={(e) => setF({ ...f, reorderAt: e.target.value })} />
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
        {!product && (
          <Field label="Opening stock" hint="How many you have on the shelf now">
            <Input inputMode="numeric" value={f.openingStock} onChange={(e) => setF({ ...f, openingStock: e.target.value })} className="w-40" />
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
    <details className="rounded-lg border border-slate-200 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Price and cost history</summary>
      <table className="mt-2 w-full">
        <tbody>
          {rows.map((h) => (
            <tr key={h.id} className="border-t border-slate-100">
              <td className="py-1">{dateTime(h.at)}</td>
              <td className="py-1 tabular">Price {money(h.priceMinor)}</td>
              <td className="py-1 tabular">Cost {money(h.avgCostMinor)}</td>
              <td className="py-1 text-slate-500">{userName(db, h.userId)}</td>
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
  const [cost, setCost] = useState((product.avgCostMinor / 100).toFixed(2));
  const [note, setNote] = useState("");
  const [error, setError] = useErrorAbout([cost, note]);
  const newCost = parseMoney(cost);
  const effect = Number.isNaN(newCost) ? 0 : Math.round(Math.max(0, product.stock) * (newCost - product.avgCostMinor));
  return (
    <Modal open onClose={onClose} title={`Correct the cost of ${product.name}`}>
      <div className="space-y-4">
        <ErrorText error={error} />
        <p className="text-sm text-slate-600">
          Use this only when the cost is wrong (for example, a goods received entry with the wrong price). The {Math.max(0, product.stock)} {product.unit} in stock are revalued
          and the difference shows on the profit and loss as a stock revaluation.
        </p>
        <Field label="Correct cost (USD)" hint={`Now ${money(product.avgCostMinor)}`}>
          <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
        </Field>
        <Field label="Why">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Invoice INV-77 was US$2.60, not US$2.06" />
        </Field>
        {effect !== 0 && <p className="text-sm font-semibold">Effect on profit: {effect > 0 ? "+" : ""}{money(effect)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              void attempt(async () => {
                if (Number.isNaN(newCost)) throw new Error("Enter a cost like 1.20");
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
