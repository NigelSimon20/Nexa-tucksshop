"use client";

// Phase 6.7: add products from the starter list, checking the prices first.

import { useMemo, useState } from "react";
import { Button, Checkbox, ErrorText, Input, Modal, attempt } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { STARTER_PRODUCTS } from "@/lib/data/starterProducts";
import { starterNotYetAdded } from "@/lib/domain/setup";
import { money, parseMoney } from "@/lib/format";

export function StarterProductsModal({ onClose }: { onClose: () => void }) {
  const { db, saveProduct, refresh } = useShop();
  const left = useMemo(() => starterNotYetAdded(db, STARTER_PRODUCTS), [db]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(left.map((p) => p.name)));
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(left.map((p) => [p.name, (p.priceMinor / 100).toFixed(2)])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const categories = [...new Set(left.map((p) => p.category))];
  const toggle = (name: string, on: boolean) => setPicked((s) => (on ? new Set(s).add(name) : new Set([...s].filter((x) => x !== name))));

  const add = () => {
    const chosen = left.filter((p) => picked.has(p.name));
    const bad = chosen.find((p) => Number.isNaN(parseMoney(prices[p.name] ?? "")));
    if (bad) return setError(`${bad.name}: enter a price like 1.50`);
    setBusy(true);
    void attempt(async () => {
      let n = 0;
      for (const p of chosen) {
        await saveProduct(
          {
            name: p.name, category: p.category, priceMinor: parseMoney(prices[p.name]!), avgCostMinor: p.costMinor, stock: 0, barcode: "",
            reorderAt: p.decimalQty ? 1 : 5, unit: p.unit ?? "pcs", favourite: false, active: true, decimalQty: Boolean(p.decimalQty),
          },
          { reload: false },
        );
        n++;
      }
      await refresh(["products", "stock"]);
      setAdded(n);
    }, setError).then(() => setBusy(false));
  };

  if (added !== null)
    return (
      <Modal open onClose={onClose} title="Products added">
        <div className="space-y-4">
          <p>
            {added} product{added === 1 ? "" : "s"} added with no stock. Next, enter what is on the shelf: receive stock from your supplier, or do a stock count.
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      </Modal>
    );

  return (
    <Modal open onClose={onClose} title="Starter list" wide>
      <div className="space-y-4">
        <p className="text-sm text-muted">What tuck shops usually sell. Untick what you don&apos;t sell and fix the prices; costs are a guess you can correct when you receive stock.</p>
        <ErrorText error={error} />
        <div className="flex gap-3 text-sm">
          <button className="font-semibold text-link hover:underline" onClick={() => setPicked(new Set(left.map((p) => p.name)))}>
            Select all
          </button>
          <button className="font-semibold text-link hover:underline" onClick={() => setPicked(new Set())}>
            Select none
          </button>
        </div>
        {!left.length && <p>You already have everything on the starter list.</p>}
        <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
          {categories.map((c) => (
            <section key={c}>
              <h3 className="mb-1 font-semibold">{c}</h3>
              <ul className="divide-y divide-line">
                {left
                  .filter((p) => p.category === c)
                  .map((p) => (
                    <li key={p.name} className="flex items-center justify-between gap-3 py-1.5">
                      <Checkbox label={p.name} hint={p.decimalQty ? `Sold by ${p.unit}` : undefined} checked={picked.has(p.name)} onChange={(v) => toggle(p.name, v)} />
                      <Input
                        aria-label={`${p.name} price (USD)`}
                        inputMode="decimal"
                        className="w-24 text-right"
                        value={prices[p.name] ?? ""}
                        onChange={(e) => setPrices({ ...prices, [p.name]: e.target.value })}
                        disabled={!picked.has(p.name)}
                      />
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted">
            {picked.size} chosen · typical cost {money(left.filter((p) => picked.has(p.name)).reduce((t, p) => t + p.costMinor, 0))} for one of each
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={add} loading={busy} disabled={!picked.size}>
              Add {picked.size} product{picked.size === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
