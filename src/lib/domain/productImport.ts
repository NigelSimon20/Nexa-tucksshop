// Product import from CSV, worked out before anything is written so the owner can check it first
// (RT-12). Rows match an existing product by SKU, then barcode, then name (RT-13); an empty or
// missing column keeps the product's value. A new product's `stock` becomes its opening stock,
// posted as "Opening (import)" at the imported cost (RT-10). For an existing product stock and cost
// are not changed here: stock goes through a count or an adjustment, cost through Correct cost.
// Every rejected row says why (RT-11).

import type { Product } from "../types";
import { parseMoney } from "../format";

export const OPENING_IMPORT_REF = "Opening (import)";

export interface ImportCreate {
  row: number;
  sku: string;
  name: string;
  category: string;
  priceMinor: number;
  avgCostMinor: number;
  stock: number;
  barcode: string;
  reorderAt: number;
  favourite: boolean;
}

export interface ImportUpdate {
  row: number;
  product: Product;
  /** The product as it will be saved: only price, name, category, barcode, reorder level, favourite. */
  next: Product;
  changes: string[];
}

export interface ImportError {
  row: number;
  reason: string;
  cells: string[];
}

export interface ImportPlan {
  creates: ImportCreate[];
  updates: ImportUpdate[];
  /** Rows that match a product and change nothing. */
  unchanged: number;
  errors: ImportError[];
  /** Things the owner should know, e.g. stock in the file that was not applied. */
  notes: string[];
  head: string[];
}

const COLS = ["sku", "barcode", "name", "category", "price", "avg_cost", "stock", "reorder_at", "favourite"] as const;
type Col = (typeof COLS)[number];

/** Header cell → column name. "price (USD)" as exported (BUG-22) and plain "price" both match; "cost" means avg_cost. */
function colName(h: string): string {
  const n = h.trim().toLowerCase().replace(/\s*\((usd|%)\)$/, "").replace(/\s+/g, "_");
  return n === "cost" ? "avg_cost" : n;
}

function money(cell: string, what: string): { value?: number; error?: string } {
  const s = cell.trim();
  if (/^-/.test(s)) return { error: `${what} can't be negative` };
  const v = parseMoney(s.replace(/^\$|^US\$/, ""));
  if (Number.isNaN(v)) return { error: `${what} "${s}" isn't an amount like 1.50` };
  return { value: v };
}

function wholeNumber(cell: string, what: string): { value?: number; error?: string } {
  const s = cell.trim();
  if (!/^-?\d+$/.test(s)) return { error: `${what} "${s}" must be a whole number` };
  const v = Number(s);
  if (v < 0) return { error: `${what} can't be negative` };
  return { value: v };
}

const yes = (s: string) => ["yes", "y", "true", "1", "★"].includes(s.trim().toLowerCase());

export function planImport(products: Product[], rows: string[][]): ImportPlan {
  const [head = [], ...body] = rows;
  const plan: ImportPlan = { creates: [], updates: [], unchanged: 0, errors: [], notes: [], head };
  const idx = Object.fromEntries(COLS.map((c) => [c, head.findIndex((h) => colName(h) === c)])) as Record<Col, number>;
  if (idx.name < 0 && idx.sku < 0 && idx.barcode < 0) {
    plan.errors.push({ row: 1, reason: 'The first row must name the columns, with at least "name" and "price"', cells: head });
    return plan;
  }

  const bySku = new Map(products.filter((p) => p.sku).map((p) => [p.sku.toLowerCase(), p]));
  const byBarcode = new Map(products.filter((p) => p.barcode).map((p) => [p.barcode, p]));
  const byName = new Map(products.map((p) => [p.name.trim().toLowerCase(), p]));
  // Within the file: barcodes, SKUs and products already claimed by an earlier row.
  const fileBarcodes = new Map<string, number>();
  const fileSkus = new Map<string, number>();
  const fileNames = new Map<string, number>();
  const seenProduct = new Map<string, number>();
  let stockIgnored = 0;

  body.forEach((cells, i) => {
    const row = i + 2;
    if (cells.every((c) => !c.trim())) return; // blank line
    const cell = (c: Col) => (idx[c] >= 0 ? (cells[idx[c]] ?? "").trim() : "");
    const has = (c: Col) => cell(c) !== "";
    const fail = (reason: string) => plan.errors.push({ row, reason: `Row ${row}: ${reason}`, cells });

    const sku = cell("sku");
    const barcode = cell("barcode");
    const name = cell("name");
    const existing =
      (sku && bySku.get(sku.toLowerCase())) || (barcode && byBarcode.get(barcode)) || (name && byName.get(name.toLowerCase())) || undefined;

    if (existing) {
      const earlier = seenProduct.get(existing.id);
      if (earlier) return fail(`same product as row ${earlier} (${existing.name})`);
    }

    // Values that every row must get right.
    const price = has("price") ? money(cell("price"), "price") : {};
    if (price.error) return fail(price.error);
    if (!existing && !name) return fail("name is empty");
    if (!existing && price.value === undefined) return fail("price is empty");
    if (barcode) {
      const owner = byBarcode.get(barcode);
      if (owner && owner.id !== existing?.id) return fail(`barcode ${barcode} is already used by ${owner.name}`);
      const dup = fileBarcodes.get(barcode);
      if (dup) return fail(`barcode ${barcode} is also on row ${dup}`);
    }
    const reorder = has("reorder_at") ? wholeNumber(cell("reorder_at"), "reorder level") : {};
    if (reorder.error) return fail(reorder.error);

    if (existing) {
      if (has("avg_cost")) {
        const c = money(cell("avg_cost"), "cost");
        if (c.error) return fail(c.error);
        if (Math.round(c.value!) !== Math.round(existing.avgCostMinor)) return fail("cost can only change through Correct cost");
      }
      if (has("stock") && cell("stock") !== String(existing.stock)) stockIgnored++;
      const next: Product = {
        ...existing,
        name: name || existing.name,
        category: cell("category") || existing.category,
        priceMinor: price.value ?? existing.priceMinor,
        barcode: barcode || existing.barcode,
        reorderAt: reorder.value ?? existing.reorderAt,
        favourite: has("favourite") ? yes(cell("favourite")) : existing.favourite,
      };
      const changes = (
        [
          ["name", existing.name, next.name],
          ["category", existing.category, next.category],
          ["price", existing.priceMinor, next.priceMinor],
          ["barcode", existing.barcode, next.barcode],
          ["reorder level", existing.reorderAt, next.reorderAt],
          ["favourite", existing.favourite, next.favourite],
        ] as const
      )
        .filter(([, a, b]) => a !== b)
        .map(([what]) => what);
      if (barcode) fileBarcodes.set(barcode, row);
      seenProduct.set(existing.id, row);
      if (changes.length) plan.updates.push({ row, product: existing, next, changes });
      else plan.unchanged++;
      return;
    }

    // A new product.
    if (sku && fileSkus.get(sku.toLowerCase())) return fail(`SKU ${sku} is also on row ${fileSkus.get(sku.toLowerCase())}`);
    const dupName = fileNames.get(name.toLowerCase());
    if (dupName) return fail(`${name} is also on row ${dupName}`);
    const cost = has("avg_cost") ? money(cell("avg_cost"), "cost") : { value: 0 };
    if (cost.error) return fail(cost.error);
    const stock = has("stock") ? wholeNumber(cell("stock"), "stock") : { value: 0 };
    if (stock.error) return fail(stock.error);
    if (barcode) fileBarcodes.set(barcode, row);
    if (sku) fileSkus.set(sku.toLowerCase(), row);
    fileNames.set(name.toLowerCase(), row);
    plan.creates.push({
      row, sku, name, category: cell("category") || "Other", priceMinor: price.value!, avgCostMinor: cost.value!, stock: stock.value!,
      barcode, reorderAt: reorder.value ?? 0, favourite: has("favourite") && yes(cell("favourite")),
    });
  });

  if (stockIgnored)
    plan.notes.push(
      `Stock in the file was not applied to ${stockIgnored} existing product${stockIgnored === 1 ? "" : "s"}: stock changes go through a count or adjustment.`,
    );
  return plan;
}

/** "2 new · 1 update · 2 errors" */
export function planSummary(p: ImportPlan): string {
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  return [n(p.creates.length, "new", "new"), n(p.updates.length, "update"), ...(p.unchanged ? [`${p.unchanged} unchanged`] : []), n(p.errors.length, "error")].join(" · ");
}

/** The rejected rows as they were, with a reason column, for "Download rejected rows". */
export function rejectedRows(p: ImportPlan): string[][] {
  return [[...p.head, "reason"], ...p.errors.filter((e) => e.row > 1).map((e) => [...p.head.map((_, i) => e.cells[i] ?? ""), e.reason])];
}
