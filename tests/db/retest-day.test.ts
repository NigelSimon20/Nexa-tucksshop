// Phase 0 safety net for round 2: the retest of 22 Dec 2026, run through the real database
// functions and loaded back the way the owner's app loads it.
//
// The retest report's step list was not available, so this day is rebuilt from the figures the
// brief gives: rate 30 → 25, sales, a ZiG expense fixed at the rate of its date, a damaged item,
// a stock-take shortage, a cost correction and a cash return. Every P&L line matches the retest:
// revenue 14.80, COGS 11.80, returns −1.00 / +0.75, expenses 10.00, losses 0.88 + 1.50,
// revaluation +7.28, net −2.35.

import { beforeAll, describe, expect, it } from "vitest";
import { profitForPeriod } from "@/lib/domain/profit";
import { cashOnHand, expectedDrawer } from "@/lib/data/selectors";
import type { Currency, DB, Shift } from "@/lib/types";
import { addCustomer, addProduct, call, loadDb, makeShop, saleInput, stockTake, type TestShop } from "./helpers";

type Sale = { id: string };

async function lastSale(s: TestShop): Promise<Sale> {
  const { data } = await s.admin.from("sales").select("id").eq("shop_id", s.shopId).order("created_at", { ascending: false }).limit(1).single();
  return data as Sale;
}

describe("Phase 0: the retest day's P&L", () => {
  let s: TestShop;
  let db: DB;

  beforeAll(async () => {
    s = await makeShop({ requireShift: true });
    const bread = await addProduct(s, "QA Bread", 100, 75, 10);
    const sugar = await addProduct(s, "Sugar 2kg", 260, 205, 11);
    const mazoe = await addProduct(s, "Mazoe 2L", 100, 80, 4);
    // Average cost 0.8833: 4 at 0.80 and 2 at 1.05 (the stored 4-decimal cost of RT-03).
    await call(s.owner, "receive_stock", { p: { supplier_id: s.supplierId, invoice_ref: "INV-1", paid: false, items: [{ product_id: mazoe, qty: 2, unit_cost_minor: 105 }] } });

    await call(s.owner, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    await call(s.owner, "set_rate", { p_rate: 30 });
    // ZiG300 at 30 = US$10.00, and it stays 10.00 after the rate changes.
    await call(s.owner, "record_expense", { p: { date: s.today, description: "Rent share", reference: "EC-1", category: "Rent", currency: "ZWG", amount_minor: 30000, method: "EcoCash (ZiG)" } });

    await call(s.owner, "complete_sale", { p: saleInput([[bread, 4]], [{ method_id: s.method["cash-usd"]!, amount_minor: 400 }]) });
    const breadSale = await lastSale(s);
    await call(s.owner, "complete_sale", { p: saleInput([[mazoe, 3]], [{ method_id: s.method["cash-usd"]!, amount_minor: 300 }]) });
    await call(s.owner, "set_rate", { p_rate: 25 });
    // US$7.80 paid in ZiG cash at 25.
    await call(s.owner, "complete_sale", { p: saleInput([[sugar, 3]], [{ method_id: s.method["cash-zwg"]!, amount_minor: 19500 }]) });

    await call(s.owner, "adjust_stock", { p: { product_id: mazoe, qty: -1, reason: "damaged", note: "Burst" } }); // −0.88
    await stockTake(s, [{ product_id: bread, counted: 4 }]); // 6 expected, 2 short at 0.75: −1.50
    await call(s.owner, "return_sale", { p: { sale_id: breadSale.id, lines: [{ line: 1, qty: 1 }], reason: "Stale", refund_method_id: s.method["cash-usd"] } });
    // 8 sugar on hand, cost 2.05 → 2.96: +7.28.
    await call(s.owner, "correct_cost", { p: { product_id: sugar, new_cost_minor: 296, note: "Invoice was 2.96" } });

    db = await loadDb(s);
  });

  it("revenue 14.80, cost of goods 11.80", () => {
    const p = profitForPeriod(db, { from: s.today, to: s.today });
    expect([p.summary.revenue, Math.round(p.summary.cost)]).toEqual([1480, 1180]);
  });

  it("returns −1.00 revenue / +0.75 cost, expenses 10.00, losses 0.88 + 1.50, revaluation +7.28", () => {
    const p = profitForPeriod(db, { from: s.today, to: s.today });
    expect([p.returnsValue, p.returnsCost]).toEqual([100, 75]);
    expect(p.expenses).toBe(1000);
    expect(p.losses).toEqual(expect.arrayContaining([{ reason: "damaged", valueMinor: -88 }, { reason: "count", valueMinor: -150 }]));
    expect(p.lossValue).toBe(-238);
    expect(p.costCorrections).toBe(728);
  });

  it("net −2.35", () => {
    expect(profitForPeriod(db, { from: s.today, to: s.today }).net).toBe(-235);
  });
});

/** Float + every cash movement of the shift, per currency, read straight from the database. */
async function dbExpected(s: TestShop, shiftId: string): Promise<Record<Currency, number>> {
  const { data: sh } = await s.admin.from("shifts").select("float_usd_minor, float_zwg_minor").eq("id", shiftId).single();
  const { data: mv } = await s.admin.from("cash_movements").select("currency, amount_minor").eq("shift_id", shiftId);
  const out: Record<Currency, number> = { USD: Number(sh!.float_usd_minor), ZWG: Number(sh!.float_zwg_minor) };
  for (const m of mv ?? []) out[m.currency as Currency] += Number(m.amount_minor);
  return out;
}

async function openShift(s: TestShop): Promise<Shift> {
  const db = await loadDb(s);
  return db.shifts.find((x) => x.status === "open")!;
}

describe("Phase 0: cash on hand follows the drawer (RT-01)", () => {
  let s: TestShop;
  let bread: string;
  let customer: string;

  beforeAll(async () => {
    s = await makeShop({ requireShift: true });
    await call(s.owner, "set_rate", { p_rate: 25 });
    bread = await addProduct(s, "QA Bread", 100, 75, 50);
    customer = await addCustomer(s, 500);
    await call(s.cashier, "open_shift", { p_float_usd: 1000, p_float_zwg: 0 });
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 2]], [{ method_id: s.method["cash-usd"]!, amount_minor: 500 }]) }); // +5.00, change −3.00
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 4]], [{ method_id: s.method["cash-usd"]!, amount_minor: 400 }]) });
    await call(s.cashier, "receive_customer_payment", { p: { customer_id: customer, method_id: s.method["cash-zwg"], amount_minor: 5000 } }); // ZiG50 = US$2
    await call(s.cashier, "cash_drawer", { p: { kind: "float", currency: "USD", amount_minor: 2000, note: "Added by owner" } });
  });

  it("the shift's Expected is the float plus every cash movement, per currency", async () => {
    const shift = await openShift(s);
    const db = await loadDb(s);
    const fromDb = await dbExpected(s, shift.id);
    expect(fromDb).toEqual({ USD: 1000 + 500 - 300 + 400 + 2000, ZWG: 5000 });
    expect(expectedDrawer(db, shift)).toEqual(fromDb);
  });

  // RT-01: the cards leave out the float while a shift is open. Fixed in Phase 1.
  it.fails("while a shift is open, the Cash on hand cards equal the shift's Expected", async () => {
    const shift = await openShift(s);
    expect(cashOnHand(await loadDb(s))).toEqual(await dbExpected(s, shift.id));
  });

  it.fails("after the count, and through the next shift, the cards keep following every cash movement", async () => {
    const first = await openShift(s);
    const counted = await dbExpected(s, first.id);
    await call(s.cashier, "close_shift", { p: { shift_id: first.id, counted_usd: counted.USD, counted_zwg: counted.ZWG } });
    expect(cashOnHand(await loadDb(s))).toEqual(counted);

    // The next shift starts with what was counted in the drawer.
    await call(s.cashier, "open_shift", { p_float_usd: counted.USD, p_float_zwg: counted.ZWG });
    await call(s.cashier, "complete_sale", { p: saleInput([[bread, 1]], [{ method_id: s.method["cash-zwg"]!, amount_minor: 5000 }], { change_currency: "ZWG" }) }); // ZiG50 paid, ZiG25 change
    const second = await openShift(s);
    expect(cashOnHand(await loadDb(s))).toEqual(await dbExpected(s, second.id));
  });
});
