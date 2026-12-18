"use client";

import { useRef, useState, type FormEvent } from "react";
import { Icons } from "@/components/icons";
import { Button, Card, Checkbox, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, StockBadge, Table, Td, attempt } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { stockStatus } from "@/lib/data/selectors";
import { downloadCsv, parseCsv } from "@/lib/csv";
import { money, parseMoney } from "@/lib/format";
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
      ...db.products.map((p) => [p.sku, p.barcode, p.name, p.category, (p.priceMinor / 100).toFixed(2), (p.avgCostMinor / 100).toFixed(2), p.stock, p.reorderAt, p.favourite ? "yes" : "no"]),
    ]);

  const importCsv = async (f: File) => {
    const rows = parseCsv(await f.text());
    const [head, ...body] = rows;
    if (!head) return setImportMsg("The file is empty.");
    const col = (n: string) => head.findIndex((h) => h.trim().toLowerCase() === n);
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
            <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && void importCsv(e.target.files[0])} />
            <Button onClick={() => setEditing("new")}>Add product</Button>
          </>
        }
      />
      {importMsg && <p className="mb-3 rounded-lg bg-brand-50 p-3 text-sm">{importMsg}</p>}
      <div className="mb-4 flex flex-wrap gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, SKU or barcode" className="w-80" />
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
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const priceMinor = parseMoney(f.price);
    const costMinor = f.cost ? parseMoney(f.cost) : 0;
    if (Number.isNaN(priceMinor) || Number.isNaN(costMinor)) return setError("Prices must be numbers like 1 or 1.50");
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
            <Input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} required />
          </Field>
          <Field label="Cost price (USD)" hint={product ? "Updated by goods received" : undefined}>
            <Input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
          </Field>
          <Field label="Reorder when at">
            <Input inputMode="numeric" value={f.reorderAt} onChange={(e) => setF({ ...f, reorderAt: e.target.value })} />
          </Field>
        </div>
        {!product && (
          <Field label="Opening stock" hint="How many you have on the shelf now">
            <Input inputMode="numeric" value={f.openingStock} onChange={(e) => setF({ ...f, openingStock: e.target.value })} className="w-40" />
          </Field>
        )}
        <Checkbox label="Favourite (shown first on the till)" checked={f.favourite} onChange={(v) => setF({ ...f, favourite: v })} />
        <Checkbox label="Active (available to sell)" checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save product</Button>
        </div>
      </form>
    </Modal>
  );
}
