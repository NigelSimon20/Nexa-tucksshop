"use client";

import { SearchKeyed } from "@/components/SearchKeyed";
import { useState, type ReactNode } from "react";
import { CashierSelect } from "@/components/PeriodPicker";
import { Button, Card, Empty, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { useShop } from "@/lib/data/store";
import { byMethod, completedSales, dailySeries, productStats, slowMovers, userName } from "@/lib/data/selectors";
import { downloadCsv, isMoneyCell, isPctCell, type CsvCell, type MoneyCell, type PctCell } from "@/lib/csv";
import { profitForPeriod, type LossLine } from "@/lib/domain/profit";
import { addDays, harareDate, money, PERIODS, periodRange, pct, type Period } from "@/lib/format";
import type { Currency, DB } from "@/lib/types";


const LOSS_LABEL: Record<LossLine["reason"], string> = {
  damaged: "damaged",
  expired: "expired",
  theft: "theft",
  own_use: "own use",
  count: "stock-take differences",
};

type Cell = CsvCell;
// Amounts and percentages stay numbers until shown: on screen as US$1,234.50, in the CSV as 1234.50 (BUG-22).
const m = (minor: number, currency: Currency = "USD"): MoneyCell => ({ minor, currency });
const pc = (n: number): PctCell => ({ pct: n });
const show = (c: Cell): ReactNode => (isMoneyCell(c) ? money(c.minor, c.currency) : isPctCell(c) ? pct(c.pct) : c);
type Row = { cells: Cell[]; bold?: boolean; negative?: boolean };
type Report = { title: string; columns: string[]; rows: Row[]; notes?: string[]; dated?: boolean };

const REPORTS: [string, string][] = [
  ["pl", "Profit and loss"],
  ["daily", "Sales by day"],
  ["product", "Sales by product"],
  ["category", "Sales by category"],
  ["cashier", "Sales by cashier"],
  ["method", "Money received by method"],
  ["expenses", "Expenses by category"],
  ["valuation", "Stock valuation"],
  ["slow", "Slow-moving stock"],
  ["reorder", "Reorder list"],
  ["debtors", "Customers who owe"],
  ["creditors", "Supplier balances"],
];

function build(db: DB, key: string, range: { from: string; to: string }, cashier: string): Report {
  const sales = completedSales(db, range, cashier || undefined);
  const stats = productStats(sales);
  switch (key) {
    case "daily":
      return {
        title: "Sales by day",
        dated: true,
        columns: ["Day", "Sales", "Revenue"],
        rows: dailySeries(sales, range).map((d) => ({ cells: [d.day, sales.filter((s) => harareDate(s.at) === d.day).length, m(d.total)] })),
      };
    case "product":
      return {
        title: "Sales by product",
        dated: true,
        columns: ["Product", "Qty sold", "Revenue", "Cost", "Profit", "Margin"],
        rows: stats.sort((a, b) => b.revenue - a.revenue).map((r) => ({ cells: [r.name, r.qty, m(r.revenue), m(r.cost), m(r.profit), pc(r.margin)] })),
      };
    case "category": {
      const map = new Map<string, { qty: number; revenue: number; cost: number }>();
      for (const r of stats) {
        const cat = db.products.find((p) => p.id === r.productId)?.category ?? "Other";
        const m = map.get(cat) ?? { qty: 0, revenue: 0, cost: 0 };
        m.qty += r.qty;
        m.revenue += r.revenue;
        m.cost += r.cost;
        map.set(cat, m);
      }
      return {
        title: "Sales by category",
        dated: true,
        columns: ["Category", "Qty sold", "Revenue", "Profit"],
        rows: [...map].sort((a, b) => b[1].revenue - a[1].revenue).map(([c, t]) => ({ cells: [c, t.qty, m(t.revenue), m(t.revenue - t.cost)] })),
      };
    }
    case "cashier":
      return {
        title: "Sales by cashier",
        dated: true,
        columns: ["Cashier", "Sales", "Revenue", "Voided"],
        rows: db.users.map((u) => {
          const mine = sales.filter((s) => s.cashierId === u.id);
          const voided = db.sales.filter((s) => s.cashierId === u.id && s.status === "voided" && harareDate(s.at) >= range.from && harareDate(s.at) <= range.to).length;
          return { cells: [u.fullName, mine.length, m(mine.reduce((a, s) => a + s.totalMinor, 0)), voided] };
        }),
      };
    case "method":
      return {
        title: "Money received by method",
        dated: true,
        columns: ["Method", "Currency", "Payments", "Amount"],
        rows: byMethod(sales).map((r) => ({ cells: [r.label, r.currency === "ZWG" ? "ZiG" : r.currency, r.count, m(r.amount, r.currency)], negative: r.amount < 0 })),
        notes: ["Currencies are never added together."],
      };
    case "expenses": {
      const map = new Map<string, number>();
      db.expenses
        .filter((e) => e.status === "recorded" && e.date >= range.from && e.date <= range.to)
        .forEach((e) => map.set(`${e.category}|${e.currency}`, (map.get(`${e.category}|${e.currency}`) ?? 0) + e.amountMinor));
      return {
        title: "Expenses by category",
        dated: true,
        columns: ["Category", "Currency", "Amount"],
        rows: [...map].map(([k, v]) => {
          const [cat, cur] = k.split("|") as [string, "USD" | "ZWG"];
          return { cells: [cat, cur === "ZWG" ? "ZiG" : cur, m(v, cur)] };
        }),
      };
    }
    case "valuation":
      return {
        title: "Stock valuation",
        columns: ["Product", "In stock", "Avg cost", "Value at cost", "Value at price"],
        rows: [
          ...db.products.map((p) => ({ cells: [p.name, p.stock, m(p.avgCostMinor), m(Math.max(0, p.stock) * p.avgCostMinor), m(Math.max(0, p.stock) * p.priceMinor)] })),
          {
            bold: true,
            cells: ["Total", "", "", m(db.products.reduce((s, p) => s + Math.max(0, p.stock) * p.avgCostMinor, 0)), m(db.products.reduce((s, p) => s + Math.max(0, p.stock) * p.priceMinor, 0))],
          },
        ],
      };
    case "slow":
      return {
        title: "Slow-moving stock (last 30 days)",
        columns: ["Product", "In stock", "Sold in 30 days", "Money tied up"],
        rows: slowMovers(db).map((r) => ({ cells: [r.product.name, r.product.stock, r.sold, m(r.tiedUp)] })),
      };
    case "reorder":
      return {
        title: "Reorder list",
        columns: ["Product", "In stock", "Reorder at", "Suggested order"],
        rows: db.products.filter((p) => p.stock <= p.reorderAt).map((p) => ({ cells: [p.name, p.stock, p.reorderAt, Math.max(1, p.reorderAt * 2 - p.stock)] })),
      };
    case "debtors":
      return {
        title: "Customers who owe",
        columns: ["Customer", "Phone", "Owes", "Credit limit"],
        rows: db.customers.filter((c) => c.balanceMinor > 0).map((c) => ({ cells: [c.name, c.phone, m(c.balanceMinor), m(c.creditLimitMinor)] })),
      };
    case "creditors":
      return {
        title: "Supplier balances",
        columns: ["Supplier", "Phone", "You owe"],
        rows: db.suppliers.map((s) => ({ cells: [s.name, s.phone, m(s.balanceMinor)] })),
      };
    default: {
      const pl = profitForPeriod(db, range, cashier || undefined);
      const s = pl.summary;
      return {
        title: "Profit and loss",
        dated: true,
        columns: ["Item", "Amount"],
        rows: [
          { cells: ["Sales revenue (after discounts and voids)", m(s.revenue)], bold: true },
          { cells: ["Cost of goods sold", m(-s.cost)], negative: true },
          ...(pl.returnsValue ? [
            { cells: ["Returns (refunded to customers)", m(-pl.returnsValue)], negative: true },
            { cells: ["Cost of goods returned to stock", m(pl.returnsCost)] },
          ] : []),
          { cells: ["Gross profit", m(pl.gross)], bold: true },
          ...pl.expensesByCategory.map(([c, v]) => ({ cells: [`Expense: ${c}`, m(-v)], negative: true })),
          ...pl.losses.map((l) => ({ cells: [`Stock loss: ${LOSS_LABEL[l.reason]}`, m(l.valueMinor)], negative: l.valueMinor < 0 })),
          ...(pl.costCorrections ? [{ cells: ["Stock revaluation (cost corrections)", m(pl.costCorrections)], negative: pl.costCorrections < 0 }] : []),
          ...(pl.cashOverShort ? [{ cells: ["Cash over/short (approved cash-ups)", m(pl.cashOverShort)], negative: pl.cashOverShort < 0 }] : []),
          { cells: ["Net operating profit", m(pl.net)], bold: true },
        ],
        notes: [
          `${s.count} sales. Credit sales included in revenue: ${money(s.credit)}.`,
          ...(cashier ? ["Filtered to one cashier: expenses, stock losses and cost corrections belong to the shop and are left out."] : []),
          "Revenue counts credit sales when sold, not when paid. Cost of goods uses weighted-average cost at the time of each sale. ZiG expenses count at the rate in force on their date, fixed when they were recorded. Stock losses are valued at the cost when they happened.",
        ],
      };
    }
  }
}

function ReportsInner({ initial }: { initial: string }) {
  const { db } = useShop();
  const [key, setKey] = useState(REPORTS.some(([k]) => k === initial) ? initial : "pl");
  const [period, setPeriod] = useState<Period>("30d");
  const [custom, setCustom] = useState({ from: addDays(harareDate(), -6), to: harareDate() });
  const [cashier, setCashier] = useState("");
  const range = periodRange(period, custom);
  const report = build(db, key, range, cashier);

  const exportCsv = () => downloadCsv(`${report.title.toLowerCase().replace(/\W+/g, "-")}-${range.from}-${range.to}.csv`, [report.columns, ...report.rows.map((r) => r.cells)]);

  return (
    <div>
      <PageHeader
        title="Reports"
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv}>
              CSV (opens in Excel)
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              Print / PDF
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={key} onChange={(e) => setKey(e.target.value)} className="w-64" aria-label="Report">
          {REPORTS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
        {report.dated && (
          <>
            <Select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="w-44" aria-label="Period">
              {PERIODS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
            {period === "custom" && (
              <>
                <Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="w-40" aria-label="From" />
                <Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="w-40" aria-label="To" />
              </>
            )}
            <CashierSelect db={db} value={cashier} onChange={setCashier} />
          </>
        )}
      </div>
      <Card className="print-area">
        <h2 className="text-xl font-bold">{report.title}</h2>
        <p className="mb-4 text-sm text-slate-500">
          {report.dated ? `${range.from} to ${range.to}` : `As at ${harareDate()}`}
          {cashier && ` · ${userName(db, cashier)}`} · amounts in USD unless shown
        </p>
        {!report.rows.length ? (
          <Empty title="Nothing to show for this report" />
        ) : (
          <Table head={report.columns} align={report.columns.map((_, i) => (i === 0 ? "left" : "right"))}>
            {report.rows.map((r, i) => (
              <tr key={i} className={r.bold ? "font-semibold" : ""}>
                {r.cells.map((c, j): ReactNode => (
                  <Td key={j} className={j === 0 ? "" : `text-right tabular ${r.negative && j === r.cells.length - 1 ? "text-red-600" : ""}`}>
                    {show(c)}
                  </Td>
                ))}
              </tr>
            ))}
          </Table>
        )}
        {report.notes?.map((n) => (
          <p key={n} className="mt-3 text-sm text-slate-500">
            {n}
          </p>
        ))}
      </Card>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <SearchKeyed>{(q) => <ReportsInner initial={q.get("r") ?? "pl"} />}</SearchKeyed>
  );
}
