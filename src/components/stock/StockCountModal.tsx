"use client";

import { useState } from "react";
import { Button, ErrorText, Input, Modal, attempt, useErrorAbout } from "../ui";
import { useShop } from "@/lib/data/store";
import { qtyChars, roundQty } from "@/lib/domain/units";

/**
 * Count the shelves (BUG-25). `blind` hides the system quantities, for cashiers. Saving submits the
 * count; nothing changes in stock until an owner or manager approves it.
 */
export function StockCountModal({ blind, onClose }: { blind: boolean; onClose: () => void }) {
  const { db, submitStockTake } = useShop();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  const [error, setError] = useErrorAbout([counts]);
  const entered = Object.entries(counts).filter(([, v]) => v.trim() !== "");
  const shown = db.products.filter((p) => p.active && (!filter || p.name.toLowerCase().includes(filter.toLowerCase()) || p.barcode === filter));

  return (
    <Modal open onClose={onClose} title="Stock take" wide>
      <p className="mb-3 text-sm text-muted">
        Count each item on the shelf and type what you see. Leave blank to skip. An owner or manager approves the count before stock changes.
      </p>
      <ErrorText error={error} />
      <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a product or scan a barcode" aria-label="Find a product" className="mb-2" />
      <div className="max-h-[55vh] divide-y divide-line overflow-y-auto">
        {shown.map((p) => {
          const v = counts[p.id] ?? "";
          const diff = blind || v.trim() === "" ? null : roundQty((Number(v) || 0) - p.stock);
          return (
            <div key={p.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex-1">
                {p.name}
                {!blind && <span className="text-sm text-subtle"> · system {p.stock}</span>}
              </span>
              {diff !== null && diff !== 0 && <span className={`text-sm tabular ${diff < 0 ? "text-red-600" : "text-emerald-700"}`}>{diff > 0 ? `+${diff}` : diff}</span>}
              <Input inputMode={p.decimalQty ? "decimal" : "numeric"} value={v} onChange={(e) => setCounts({ ...counts, [p.id]: qtyChars(e.target.value, p.decimalQty) })} className="w-24 text-right" aria-label={`${p.name} counted`} />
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
          onClick={() => void attempt(() => submitStockTake(entered.map(([productId, v]) => ({ productId, counted: Number(v) || 0 }))), setError).then((ok) => ok && onClose())}
        >
          Submit count ({entered.length})
        </Button>
      </div>
    </Modal>
  );
}
