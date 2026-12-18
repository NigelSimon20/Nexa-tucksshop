// The Phase 2 back-fill, run on a shop imported from the browser-only app the way an old export
// looks: no expense rates, no movement costs, no supplier ledger, no cash movements.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { deleteShop, importShopDb } from "@/lib/server/import";
import type { DB } from "@/lib/types";
import { adminClient } from "./helpers";

const admin = adminClient();
const code = `bf${Date.now().toString(36)}`;
let shopId: string;
let seed: DB;

const counts = async () => {
  const n = async (t: string) => (await admin.from(t).select("id", { count: "exact", head: true }).eq("shop_id", shopId)).count;
  return Promise.all(["stock_movements", "supplier_ledger", "customer_ledger", "cash_movements"].map(n));
};

beforeAll(async () => {
  seed = createSeed();
  const old: DB = {
    ...seed,
    expenses: seed.expenses.map((e) => ({ ...e, rate: undefined, amountUsdMinor: undefined }) as unknown as DB["expenses"][number]),
    movements: seed.movements.map((m) => ({ ...m, unitCostMinor: null })),
  };
  ({ shopId } = await importShopDb(admin, old, { code, passwordFor: () => "backfill-test-123" }));
}, 60_000);

afterAll(async () => {
  await deleteShop(admin, code);
});

describe("backfill_shop on an imported shop", () => {
  it("every product's stock matches its movements, and every movement has a cost", async () => {
    const { data } = await admin.rpc("stock_ledger_mismatches", { p_shop: shopId });
    expect(data).toEqual([]);
    const { count } = await admin.from("stock_movements").select("id", { count: "exact", head: true }).eq("shop_id", shopId).is("unit_cost_minor", null);
    expect(count).toBe(0);
  });

  it("expenses get the rate on their date and a USD value", async () => {
    const { data } = await admin.from("expenses").select("number, currency, amount_minor, rate, amount_usd_minor").eq("shop_id", shopId);
    for (const e of data!) {
      const want = seed.expenses.find((x) => x.number === e.number)!;
      expect({ n: e.number, rate: Number(e.rate), usd: e.amount_usd_minor }).toEqual({ n: want.number, rate: want.rate, usd: want.amountUsdMinor });
    }
  });

  it("each supplier's and customer's ledger adds up to their balance", async () => {
    for (const [table, ledger, key] of [["suppliers", "supplier_ledger", "supplier_id"], ["customers", "customer_ledger", "customer_id"]] as const) {
      const { data: people } = await admin.from(table).select("id, balance_minor").eq("shop_id", shopId);
      const { data: rows } = await admin.from(ledger).select(`${key}, amount_minor`).eq("shop_id", shopId);
      for (const p of people!) {
        const sum = rows!.filter((r) => (r as Record<string, unknown>)[key] === p.id).reduce((t, r) => t + Number(r.amount_minor), 0);
        expect({ id: p.id, sum }).toEqual({ id: p.id, sum: p.balance_minor });
      }
    }
  });

  it("goods received appear on the supplier ledger as purchases", async () => {
    const { count } = await admin.from("supplier_ledger").select("id", { count: "exact", head: true }).eq("shop_id", shopId).eq("kind", "purchase");
    expect(count).toBe(seed.receipts.length);
  });

  it("cash sales put cash in, change and voids take it out", async () => {
    const { data } = await admin.from("cash_movements").select("kind, currency, amount_minor, ref").eq("shop_id", shopId);
    const sum = (ref: string) => data!.filter((m) => m.ref === ref).reduce((t, m) => t + Number(m.amount_minor), 0);
    const voided = seed.sales.find((s) => s.status === "voided" && s.payments.some((p) => p.kind === "cash"));
    if (voided) expect(sum(voided.number)).toBe(0);
    const cashSale = seed.sales.find((s) => s.status === "completed" && s.payments.length === 1 && s.payments[0]!.kind === "cash" && s.payments[0]!.currency === s.changeCurrency)!;
    expect(sum(cashSale.number)).toBe(cashSale.payments[0]!.amountMinor - cashSale.changeMinor);
  });

  it("running it again adds nothing", async () => {
    const before = await counts();
    const { error } = await admin.rpc("backfill_shop", { p_shop: shopId });
    expect(error).toBeNull();
    expect(await counts()).toEqual(before);
  });

  it("signed-in staff cannot run it", async () => {
    const { anonClient } = await import("./helpers");
    const { error } = await anonClient().rpc("backfill_shop", { p_shop: shopId });
    expect(error).not.toBeNull();
  });
});
