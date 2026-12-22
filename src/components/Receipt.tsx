import type { DB, Sale } from "@/lib/types";
import { dateLong, money } from "@/lib/format";
import { userName } from "@/lib/data/selectors";
import { lineTotal, qtyText } from "@/lib/domain/units";

function Row({ l, r, bold }: { l: string; r: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? "font-bold" : ""}`}>
      <span>{l}</span>
      <span>{r}</span>
    </div>
  );
}

export function Receipt({ db, sale }: { db: DB; sale: Sale }) {
  const customer = sale.customerId ? db.customers.find((c) => c.id === sale.customerId) : null;
  const hr = <div className="my-1.5 border-t border-dashed border-line-strong" />;
  return (
    <div id="receipt" className={`theme-light mx-auto bg-surface px-3 py-3 font-mono text-[12px] leading-snug text-black ${db.settings.receiptWidth === "80" ? "w-[300px]" : "w-[240px]"}`}>
      <div className="text-center">
        <div className="text-[14px] font-bold">{db.shop.name}</div>
        {db.shop.address && <div>{db.shop.address}</div>}
        <div>Tel {db.shop.phone}</div>
        {db.settings.vatRegistered && <div className="font-bold">TAX INVOICE{db.settings.tin ? ` · TIN ${db.settings.tin}` : ""}</div>}
      </div>
      {db.settings.trainingMode && <div className="mt-1 text-center font-bold">*** TRAINING – NOT A RECEIPT ***</div>}
      {hr}
      <div className="font-bold">{sale.number}</div>
      <div>{dateLong(sale.at)}</div>
      <div>Served by {userName(db, sale.cashierId)}</div>
      {customer && <div>Customer: {customer.name}</div>}
      {sale.status === "voided" && (
        <div>
          <div className="font-bold">*** VOIDED ***</div>
          {sale.voidedAt && <div>{dateLong(sale.voidedAt)}</div>}
          {sale.voidedBy && <div>By {userName(db, sale.voidedBy)}</div>}
          {sale.voidReason && <div>{sale.voidReason}</div>}
        </div>
      )}
      {hr}
      {sale.items.map((i) => (
        <div key={i.productId}>
          <div>{i.name}</div>
          <Row l={`${qtyText(i.qty)} × ${money(i.unitPriceMinor)}`} r={money(lineTotal(i.qty, i.unitPriceMinor))} />
        </div>
      ))}
      {hr}
      {sale.discountMinor > 0 && <Row l="Discount" r={`-${money(sale.discountMinor)}`} />}
      <Row l="TOTAL" r={money(sale.totalMinor)} bold />
      {sale.payments.map((p, i) => (
        <div key={i}>
          <Row l={p.methodName} r={money(p.amountMinor, p.currency)} />
          {p.reference && <div className="pl-2">Ref {p.reference}</div>}
        </div>
      ))}
      {sale.creditMinor > 0 && <Row l="On account" r={money(sale.creditMinor)} />}
      {sale.changeMinor > 0 && <Row l="CHANGE" r={money(sale.changeMinor, sale.changeCurrency)} bold />}
      {hr}
      <div className="text-center">
        {db.settings.receiptFooter && <div>{db.settings.receiptFooter}</div>}
        <div>Thank you · Powered by Nexa Tuckshop</div>
        {!db.settings.vatRegistered && <div className="mt-1">This receipt is not a fiscal tax invoice.</div>}
      </div>
    </div>
  );
}
