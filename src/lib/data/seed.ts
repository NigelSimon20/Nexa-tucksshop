// Dummy data used until Supabase is connected. Everything is generated relative to "now",
// so the dashboard always shows recent activity. The generator is seeded, so it is the same on every load.

import type {
  Currency,
  CustomerLedgerEntry,
  DB,
  Notification,
  PaymentMethod,
  Product,
  Sale,
  SalePayment,
  StockMovement,
} from "../types";
import { addDays, harareDate } from "../format";

export const DB_VERSION = 3;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number, w = 6) => n.toString().padStart(w, "0");

/** Harare is UTC+2 all year. */
function harareToIso(ymd: string, hour: number, minute: number): string {
  return new Date(`${ymd}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+02:00`).toISOString();
}

const PRODUCTS: [string, string, number, number, number, number, boolean][] = [
  // name, category, price cents, avg cost cents, stock, reorder at, favourite
  ["Bread loaf", "Bakery", 100, 80, 35, 10, true],
  ["Buns (pack of 6)", "Bakery", 120, 85, 0, 5, false],
  ["Orange crush 2L", "Drinks", 350, 260, 1, 6, true],
  ["Cola 500ml", "Drinks", 80, 55, 17, 12, true],
  ["Maheu 500ml", "Drinks", 70, 48, 4, 10, false],
  ["Roller meal 10kg", "Groceries", 750, 620, 4, 5, true],
  ["Cooking oil 2L", "Groceries", 380, 310, 4, 5, true],
  ["Sugar 2kg", "Groceries", 280, 230, 12, 6, true],
  ["Rice 2kg", "Groceries", 250, 190, 9, 5, false],
  ["Salt 1kg", "Groceries", 70, 45, 1, 4, false],
  ["Kapenta 250g", "Groceries", 150, 100, 0, 4, false],
  ["Eggs (each)", "Fresh", 20, 13, 23, 30, true],
  ["Tomatoes (each)", "Fresh", 20, 12, 3, 20, false],
  ["Candles (each)", "Household", 20, 12, 0, 20, false],
  ["Bath soap", "Household", 60, 40, 0, 8, false],
  ["Matches (box)", "Household", 10, 5, 2, 20, false],
  ["Maputi pack", "Snacks", 50, 30, 13, 10, true],
  ["Freezits", "Snacks", 10, 5, 43, 30, false],
];

export const PAYMENT_METHODS: PaymentMethod[] = [
  { id: "pm-cash-usd", name: "Cash (USD)", kind: "cash", currency: "USD", requiresReference: false },
  { id: "pm-cash-zwg", name: "Cash (ZiG)", kind: "cash", currency: "ZWG", requiresReference: false },
  { id: "pm-eco-usd", name: "EcoCash (USD)", kind: "mobile_money", currency: "USD", requiresReference: true },
  { id: "pm-eco-zwg", name: "EcoCash (ZiG)", kind: "mobile_money", currency: "ZWG", requiresReference: true },
  { id: "pm-card", name: "Card / Swipe", kind: "card", currency: "USD", requiresReference: false },
  { id: "pm-bank", name: "Bank transfer", kind: "bank", currency: "USD", requiresReference: true },
];

const UNDECIDED = { decidedAt: null, decidedByName: null, decisionReason: null, decisionNote: null, paidUntil: null, reversedAt: null, reversedByName: null, reverseReason: null };
const SHIFT_HISTORY = { countedAt: null, differenceReason: null, approvedBy: null, approvedAt: null, approvalNote: null, overShortUsdMinor: 0 };

export function createSeed(now = new Date()): DB {
  const rand = mulberry32(20261215);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)]!;
  const today = harareDate(now);
  const shopCreated = harareToIso(addDays(today, -14), 8, 5);
  const rate = 26.75;

  const products: Product[] = PRODUCTS.map(([name, category, price, cost, stock, reorder, fav], i) => ({
    id: `p-${pad(i + 1, 3)}`,
    sku: `P-${pad(i + 1, 5)}`,
    barcode: `600110000${pad(i + 1, 2)}`,
    name,
    category,
    priceMinor: price,
    avgCostMinor: cost,
    stock,
    reorderAt: reorder,
    unit: "pcs",
    favourite: fav,
    active: true,
  }));

  const users = [
    { id: "u-chipo", fullName: "Chipo Moyo", login: "chipo", phone: "0772 123 456", role: "owner" as const, status: "active" as const, lastLoginAt: now.toISOString() },
    { id: "u-tatenda", fullName: "Tatenda Chikwanha", login: "tatenda", phone: "0773 222 333", role: "cashier" as const, status: "active" as const, lastLoginAt: harareToIso(today, 7, 42) },
  ];

  const customers = [
    { id: "c-1", name: "Baba Tendai", phone: "0771 234 567", creditLimitMinor: 3000, balanceMinor: 0, lastPaymentAt: null as string | null },
    { id: "c-2", name: "Mai Ruvimbo", phone: "0783 456 789", creditLimitMinor: 2000, balanceMinor: 0, lastPaymentAt: null as string | null },
    { id: "c-3", name: "Sekuru Moyo", phone: "0712 987 654", creditLimitMinor: 1500, balanceMinor: 0, lastPaymentAt: null as string | null },
  ];

  // ---- Sales ----
  const sales: Sale[] = [];
  const movements: StockMovement[] = [];
  const ledger: CustomerLedgerEntry[] = [];
  let saleNo = 0;
  const weights = products.map((p) => (p.priceMinor <= 100 ? 5 : p.priceMinor <= 300 ? 2 : 1));
  const weightTotal = weights.reduce((a, b) => a + b, 0);
  const weightedProduct = () => {
    let r = rand() * weightTotal;
    for (let i = 0; i < products.length; i++) {
      r -= weights[i]!;
      if (r <= 0) return products[i]!;
    }
    return products[0]!;
  };
  const nowHarareHour = Number(now.toLocaleString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", hour12: false }));

  for (let d = -13; d <= 0; d++) {
    const ymd = addDays(today, d);
    const count = d === 0 ? 4 + Math.floor(rand() * 4) : 5 + Math.floor(rand() * 6);
    const lastHour = d === 0 ? Math.max(7, Math.min(19, nowHarareHour)) : 19;
    const times = Array.from({ length: count }, () => [7 + Math.floor(rand() * (lastHour - 7 + 1)), Math.floor(rand() * 60)] as const).sort(
      (a, b) => a[0] * 60 + a[1] - (b[0] * 60 + b[1]),
    );
    for (const [h, m] of times) {
      const at = harareToIso(ymd, h, m);
      if (new Date(at) > now) continue;
      const lineCount = 1 + Math.floor(rand() * 3);
      const lines = new Map<string, Sale["items"][number]>();
      for (let l = 0; l < lineCount; l++) {
        const p = weightedProduct();
        const qty = p.priceMinor <= 20 ? 1 + Math.floor(rand() * 6) : 1 + Math.floor(rand() * 2);
        const existing = lines.get(p.id);
        if (existing) existing.qty += qty;
        else lines.set(p.id, { productId: p.id, name: p.name, qty, unitPriceMinor: p.priceMinor, unitCostMinor: p.avgCostMinor });
      }
      const items = [...lines.values()];
      const total = items.reduce((s, i) => s + i.qty * i.unitPriceMinor, 0);
      saleNo++;
      const number = `MAIN-S-${pad(saleNo)}`;
      const roll = rand();
      let payments: SalePayment[] = [];
      let changeMinor = 0;
      let changeCurrency: Currency = "USD";
      let creditMinor = 0;
      let customerId: string | null = null;

      if (roll < 0.06 && d < 0) {
        const c = pick(customers);
        customerId = c.id;
        creditMinor = total;
        payments = [];
      } else if (roll < 0.25) {
        const zig = Math.round(total * rate);
        const tender = Math.ceil(zig / 1000) * 1000;
        payments = [{ methodId: "pm-cash-zwg", methodName: "Cash (ZiG)", kind: "cash", currency: "ZWG", amountMinor: tender }];
        changeMinor = tender - zig;
        changeCurrency = "ZWG";
      } else if (roll < 0.43) {
        payments = [
          {
            methodId: "pm-eco-usd",
            methodName: "EcoCash (USD)",
            kind: "mobile_money",
            currency: "USD",
            amountMinor: total,
            reference: `MP${ymd.slice(2).replace(/-/g, "")}.${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}.${String.fromCharCode(65 + Math.floor(rand() * 26))}${Math.floor(10000 + rand() * 89999)}`,
          },
        ];
      } else {
        const notes = [100, 200, 500, 1000, 2000];
        const tender = rand() < 0.35 ? total : notes.find((n) => n >= total) ?? Math.ceil(total / 1000) * 1000;
        payments = [{ methodId: "pm-cash-usd", methodName: "Cash (USD)", kind: "cash", currency: "USD", amountMinor: tender }];
        changeMinor = tender - total;
      }

      const cashierId = rand() < 0.6 ? "u-tatenda" : "u-chipo";
      sales.push({ id: `s-${saleNo}`, number, at, cashierId, customerId, items, discountMinor: 0, totalMinor: total, payments, changeMinor, changeCurrency, creditMinor, rate, status: "completed" });
      for (const it of items) {
        movements.push({ id: `mv-s${saleNo}-${it.productId}`, productId: it.productId, at, type: "sale", qty: -it.qty, unitCostMinor: it.unitCostMinor, ref: number, userId: cashierId });
      }
      if (customerId) {
        const c = customers.find((x) => x.id === customerId)!;
        c.balanceMinor += creditMinor;
        ledger.push({ id: `cl-${saleNo}`, customerId, at, kind: "sale", ref: number, amountMinor: creditMinor });
      }
    }
  }
  // A part-payment so one statement shows both kinds of entry.
  const owing = customers.find((c) => c.balanceMinor > 300);
  if (owing) {
    const at = harareToIso(addDays(today, -2), 17, 10);
    ledger.push({ id: "cl-pay-1", customerId: owing.id, at, kind: "payment", ref: "Cash (USD)", amountMinor: -200 });
    owing.balanceMinor -= 200;
    owing.lastPaymentAt = at;
  }

  // ---- Buying ----
  const grnAt = harareToIso(addDays(today, -5), 10, 15);
  const receipts = [
    {
      id: "grn-1",
      number: "MAIN-GRN-000001",
      at: grnAt,
      supplierId: "sup-1",
      invoiceRef: "GW-20418",
      items: [
        { productId: "p-006", qty: 10, unitCostMinor: 620 },
        { productId: "p-008", qty: 12, unitCostMinor: 230 },
        { productId: "p-007", qty: 6, unitCostMinor: 317 },
      ],
      totalMinor: 10860,
      paid: false,
    },
    {
      id: "grn-2",
      number: "MAIN-GRN-000002",
      at: harareToIso(addDays(today, -9), 9, 30),
      supplierId: "sup-2",
      invoiceRef: "BB-7731",
      items: [
        { productId: "p-001", qty: 40, unitCostMinor: 80 },
        { productId: "p-002", qty: 10, unitCostMinor: 85 },
      ],
      totalMinor: 4050,
      paid: true,
    },
  ];
  for (const r of receipts)
    for (const it of r.items)
      movements.push({ id: `mv-${r.id}-${it.productId}`, productId: it.productId, at: r.at, type: "receipt", qty: it.qty, unitCostMinor: it.unitCostMinor, ref: r.number, userId: "u-chipo" });

  const suppliers = [
    { id: "sup-1", name: "Gift's Wholesale", phone: "0774 555 010", balanceMinor: 10860 },
    { id: "sup-2", name: "Bakers Inn depot", phone: "0242 700 800", balanceMinor: 0 },
    { id: "sup-3", name: "Mbare Musika (fresh)", phone: "0719 300 400", balanceMinor: 0 },
  ];

  // ---- Expenses ----
  const expenses = [
    { id: "e-1", number: "MAIN-EX-000001", date: addDays(today, -12), category: "Rent", description: "Stall rent, December", currency: "USD" as const, amountMinor: 1500, rate: 26.5, amountUsdMinor: 1500, method: "Cash (USD)", reference: null, status: "recorded" as const, attachmentPath: null },
    { id: "e-2", number: "MAIN-EX-000002", date: addDays(today, -7), category: "Electricity", description: "ZESA tokens", currency: "USD" as const, amountMinor: 1000, rate: 26.5, amountUsdMinor: 1000, method: "EcoCash (USD)", reference: "MP261208.0915.K44120", status: "recorded" as const, attachmentPath: null },
    { id: "e-3", number: "MAIN-EX-000003", date: addDays(today, -5), category: "Transport", description: "Kombi to Gift's Wholesale", currency: "USD" as const, amountMinor: 200, rate: 26.5, amountUsdMinor: 200, method: "Cash (USD)", reference: null, status: "recorded" as const, attachmentPath: null },
    { id: "e-4", number: "MAIN-EX-000004", date: addDays(today, -1), category: "Transport", description: "Fresh produce run", currency: "USD" as const, amountMinor: 200, rate: 26.75, amountUsdMinor: 200, method: "Cash (USD)", reference: null, status: "recorded" as const, attachmentPath: null },
  ];

  // ---- Notifications ----
  const notifications: Notification[] = [];
  let nId = 0;
  for (const p of products) {
    if (p.stock <= 0)
      notifications.push({ id: `n-${++nId}`, at: harareToIso(today, 7, 0), kind: "out_of_stock", title: `${p.name} is out of stock`, body: "Customers cannot buy it until you receive more.", read: false, href: "/stock" });
    else if (p.stock <= p.reorderAt)
      notifications.push({ id: `n-${++nId}`, at: harareToIso(today, 7, 0), kind: "low_stock", title: `${p.name} is running low`, body: `${p.stock} left (reorder at ${p.reorderAt}).`, read: false, href: "/stock" });
  }
  notifications.push({ id: `n-${++nId}`, at: shopCreated, kind: "subscription", title: "Your free trial has started", body: "30 days on the Tuckshop plan. Pay any time from Subscription.", read: true, href: "/subscription" });

  const trialEnds = addDays(harareDate(shopCreated), 30);
  const lastSale = sales[sales.length - 1];

  return {
    version: DB_VERSION,
    shop: {
      id: "shop-1",
      name: "Mai Chipo's Tuckshop",
      code: "mai-chipo-s-tuckshop-siui",
      phone: "0772 123 456",
      address: "Stand 1142, Glen View 3, Harare",
      plan: "tuckshop",
      subscriptionStatus: "trial",
      trialEndsAt: trialEnds,
      createdAt: shopCreated,
    },
    users,
    products,
    categories: ["Bakery", "Drinks", "Fresh", "Groceries", "Household", "Snacks"],
    customers,
    customerLedger: ledger,
    suppliers,
    supplierLedger: [], // opening balances are written by backfill_shop() on import
    receipts,
    paymentMethods: PAYMENT_METHODS,
    sales,
    returns: [],
    expenses,
    expenseCategories: ["Rent", "Electricity", "Transport", "Wages", "Repairs", "Council levy", "Other"],
    // Shifts from before blind cash-ups (BUG-09) carry no reason or approval.
    shifts: [
      { id: "sh-1", number: "MAIN-SH-000001", cashierId: "u-tatenda", openedAt: harareToIso(addDays(today, -1), 7, 30), closedAt: harareToIso(addDays(today, -1), 19, 5), float: { USD: 1000, ZWG: 20000 }, counted: { USD: 5420, ZWG: 61000 }, expected: { USD: 5450, ZWG: 61000 }, status: "closed", ...SHIFT_HISTORY, countedAt: harareToIso(addDays(today, -1), 19, 5) },
      { id: "sh-2", number: "MAIN-SH-000002", cashierId: "u-tatenda", openedAt: harareToIso(today, 7, 35), closedAt: null, float: { USD: 1000, ZWG: 20000 }, counted: null, expected: null, status: "open", ...SHIFT_HISTORY },
    ],
    movements,
    cashMovements: [], // written by backfill_shop() on import, from the sales and expenses
    adjustments: [],
    costCorrections: [],
    priceHistory: [],
    stockTakes: [],
    rates: [
      { id: "r-2", at: harareToIso(addDays(today, -1), 16, 23), rate: 26.75, setBy: "Chipo Moyo" },
      { id: "r-1", at: shopCreated, rate: 26.5, setBy: "Chipo Moyo" },
    ],
    notifications,
    subscriptionPayments: [
      { id: "sp-1", shopId: "shop-1", at: harareToIso(addDays(today, -1), 16, 23), method: "EcoCash", reference: "MP261215.0912.C48213", months: 1, currency: "USD", amountMinor: 500, status: "pending", ...UNDECIDED },
      { id: "sp-2", shopId: "shop-2", at: harareToIso(addDays(today, -3), 11, 2), method: "EcoCash", reference: "MP261213.1102.T90411", months: 12, currency: "USD", amountMinor: 5000, status: "pending", ...UNDECIDED },
      { id: "sp-3", shopId: "shop-3", at: harareToIso(addDays(today, -2), 9, 48), method: "Bank transfer", reference: "CBZ-88213", months: 1, currency: "USD", amountMinor: 500, status: "pending", ...UNDECIDED },
    ],
    settings: { receiptWidth: "58", maxDiscountPct: 0, requireShift: false, receiptFooter: "", vatRegistered: false, tin: "" },
    held: [],
    audit: [],
    platformShops: [
      { id: "shop-2", name: "Tariro Mini Mart", code: "tariro-mini-mart-nbor", phone: "0774 000 111", subscriptionStatus: "trial", trialDaysLeft: 30, users: 1, products: 0, sales30d: 0, voided30d: 0, lastSaleAt: null, createdAt: harareToIso(addDays(today, -3), 9, 0) },
      { id: "shop-3", name: "Sekuru Banda General Dealer", code: "sekuru-banda-general-dea-nc6z", phone: "0774 000 112", subscriptionStatus: "trial", trialDaysLeft: 28, users: 1, products: 0, sales30d: 0, voided30d: 0, lastSaleAt: null, createdAt: harareToIso(addDays(today, -2), 9, 0) },
      { id: "shop-1", name: "Mai Chipo's Tuckshop", code: "mai-chipo-s-tuckshop-siui", phone: "0772 123 456", subscriptionStatus: "trial", trialDaysLeft: 0, users: 2, products: products.length, sales30d: sales.filter((x) => x.status === "completed").length, voided30d: sales.filter((x) => x.status === "voided").length, lastSaleAt: lastSale?.at ?? null, createdAt: shopCreated },
    ],
    counters: { sale: saleNo, grn: receipts.length, expense: expenses.length, shift: 2, adjustment: 0, stockTake: 0 },
  };
}
