import { describe, expect, it } from "vitest";
import { setupChecklist, starterNotYetAdded } from "@/lib/domain/setup";
import { STARTER_PRODUCTS } from "@/lib/data/starterProducts";
import type { DB } from "@/lib/types";

const empty = { products: [], rates: [], users: [{ status: "active" }], sales: [], shifts: [], settings: {} } as unknown as DB;

describe("6.7 faster set-up", () => {
  it("a new shop has every step to do; steps tick themselves from the data", () => {
    expect(setupChecklist(empty).filter((s) => s.done)).toEqual([]);
    const product = (name: string, stock: number) => ({ name, stock, active: true });
    const db = {
      ...empty,
      products: ["a", "b", "c", "d", "e"].map((n) => product(n, 0)),
      rates: [{ at: new Date().toISOString(), rate: 26.75 }],
    } as unknown as DB;
    expect(setupChecklist(db).filter((s) => s.done).map((s) => s.id)).toEqual(["products", "rate"]);
    db.products[0]!.stock = 3;
    expect(setupChecklist(db).find((s) => s.id === "stock")!.done).toBe(true);
  });
  it("the starter list has sensible prices and skips what the shop already has", () => {
    expect(STARTER_PRODUCTS.length).toBeGreaterThanOrEqual(40);
    for (const p of STARTER_PRODUCTS) {
      expect(Number.isInteger(p.priceMinor) && p.priceMinor > p.costMinor && p.costMinor > 0, p.name).toBe(true);
    }
    expect(new Set(STARTER_PRODUCTS.map((p) => p.name)).size).toBe(STARTER_PRODUCTS.length);
    const left = starterNotYetAdded({ products: [{ name: " bread LOAF " }] } as unknown as DB);
    expect(left.some((p) => p.name === "Bread loaf")).toBe(false);
    expect(left.length).toBe(STARTER_PRODUCTS.length - 1);
  });
});
