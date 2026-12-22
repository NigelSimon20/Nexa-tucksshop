"use client";

import { syncStatus } from "@/lib/domain/sync";
import { ThemeToggle } from "@/components/ThemeToggle";
import { setTheme, useTheme } from "@/lib/theme";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FullScreenSpinner, OfflineBanner, TrainingBanner } from "@/components/Shell";
import { Icons } from "@/components/icons";
import { Button, ErrorText, Input, Modal } from "@/components/ui";
import { PaymentModal } from "@/components/till/PaymentModal";
import { ShiftModal } from "@/components/till/ShiftModal";
import { Receipt } from "@/components/Receipt";
import { can, useStore, type CartLine } from "@/lib/data/store";
import { scanLookup } from "@/lib/domain/actions";
import { cashOnHand, completedSales, expectedDrawer, productStats } from "@/lib/data/selectors";
import { overDrawerLimit } from "@/lib/domain/owner";
import { addDays, cn, dateTime, harareDate, money, parseMoney } from "@/lib/format";
import type { Product, Sale } from "@/lib/types";
import { bulkText, lineTotal, parseQty, qtyText, unitPrice } from "@/lib/domain/units";
import { expiryText, sellFirst } from "@/lib/domain/expiry";
import { escpos, receiptLines, receiptMessage } from "@/lib/domain/receiptText";
import { waLink } from "@/lib/domain/owner";
import { bluetoothAvailable, printBluetooth } from "@/lib/bluetoothPrinter";

const noSubscribe = () => () => {};

export default function TillPage() {
  return (
    <Suspense>
      <Till />
    </Suspense>
  );
}

function Till() {
  const store = useStore();
  // /till?held=1 (the sidebar's "Held sales") opens the held sales list.
  const heldFromUrl = useSearchParams().get("held") === "1";
  const { ready, db, me, session } = store;
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("All");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [discount, setDiscount] = useState("");
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<(Sale & { pending?: boolean }) | null>(null);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [showHeldState, setShowHeld] = useState(false);
  const [menu, setMenu] = useState(false);
  const { theme } = useTheme();
  const [heldUrlClosed, setHeldUrlClosed] = useState(false);
  const showHeld = showHeldState || (heldFromUrl && !heldUrlClosed);
  const closeHeld = () => {
    setShowHeld(false);
    setHeldUrlClosed(true);
  };
  const [showShift, setShowShift] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [weighing, setWeighing] = useState<string | null>(null);
  const [printMsg, setPrintMsg] = useState<string | null>(null);
  // Known only in the browser: false on the server, then the real answer after hydration.
  const canBluetooth = useSyncExternalStore(noSubscribe, bluetoothAvailable, () => false);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const search = useRef<HTMLInputElement>(null);
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = (msg: string) => {
    setScanMsg(msg);
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = setTimeout(() => setScanMsg(null), 3000);
  };

  useEffect(() => {
    if (ready && (!session || session.kind !== "shop")) router.replace("/login");
  }, [ready, session, router]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const mostSold = useMemo(() => {
    if (!db) return new Set<string>();
    const stats = productStats(completedSales(db, { from: addDays(harareDate(), -29), to: harareDate() }));
    return new Set(stats.sort((a, b) => b.qty - a.qty).slice(0, 8).map((s) => s.productId));
  }, [db]);

  if (!ready || !db || !me) return <FullScreenSpinner />;

  const rate = db.rates[0]?.rate ?? 1;
  const products = db.products
    .filter((p) => p.active)
    .filter((p) => cat === "All" || (cat === "Favourites" ? p.favourite : cat === "Most sold" ? mostSold.has(p.id) : p.category === cat))
    .filter((p) => {
      const q = query.trim().toLowerCase();
      return !q || p.name.toLowerCase().includes(q) || p.barcode.includes(q) || p.sku.toLowerCase().includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const qtyIn = (id: string) => cart.find((l) => l.productId === id)?.qty ?? 0;
  const setQty = (id: string, qty: number) => {
    setError(null);
    const p = db.products.find((x) => x.id === id)!;
    if (qty > p.stock) {
      setError(`Only ${qtyText(p.stock, p.unit)} ${p.name} in stock`);
      qty = p.stock;
    }
    setCart((c) => (qty <= 0 ? c.filter((l) => l.productId !== id) : c.some((l) => l.productId === id) ? c.map((l) => (l.productId === id ? { ...l, qty } : l)) : [...c, { productId: id, qty }]));
  };
  // Phase 6.3: a product sold by weight or length asks how much; others add one.
  const add = (id: string) => (db.products.find((p) => p.id === id)?.decimalQty ? setWeighing(id) : setQty(id, qtyIn(id) + 1));

  const lines = cart.map((l) => ({ ...l, product: db.products.find((p) => p.id === l.productId)! }));
  // A weighed line counts as one item.
  const itemCount = cart.reduce((s, l) => s + (Number.isInteger(l.qty) ? l.qty : 1), 0);
  const subtotal = lines.reduce((s, l) => s + lineTotal(l.qty, unitPrice(l.product, l.qty)), 0);
  const discountMinor = discount ? parseMoney(discount) : 0;
  const discountBad = Number.isNaN(discountMinor) || discountMinor > subtotal || (!can(me.role, "manage") && subtotal > 0 && (discountMinor / subtotal) * 100 > db.settings.maxDiscountPct);
  const total = subtotal - (discountBad ? 0 : discountMinor);
  const customer = customerId ? db.customers.find((c) => c.id === customerId) : null;
  const shift = db.shifts.find((s) => s.status === "open" && s.cashierId === me.id);
  // Phase 6.6: printed receipts, WhatsApp receipts (no paper), or the cashier chooses.
  const delivery = db.settings.receiptDelivery ?? "print";
  // Phase 6.2: this till's drawer (the open shift's, or the shop's cash when shifts are off).
  const over = overDrawerLimit(shift ? expectedDrawer(db, shift) : cashOnHand(db), db.settings);

  // BUG-17: after Enter the box is cleared and selected, found or not, so the next scan never joins
  // onto the last one; a miss shows "Barcode … not found" for 3 seconds. A name search that matches
  // several products is kept so one can be tapped.
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !query.trim()) return;
    e.preventDefault();
    const r = scanLookup(db.products, query);
    if (r.kind === "add") add(r.product.id);
    if (r.kind === "out") flash(`${r.product.name} is out of stock`);
    if (r.kind === "not_found" || r.kind === "many") flash(r.message);
    if (r.kind !== "many") setQuery("");
    search.current?.select();
  };

  const reset = () => {
    setCart([]);
    setCustomerId(null);
    setDiscount("");
    setError(null);
    setCartOpen(false);
    search.current?.focus();
  };

  const hold = () => {
    if (!cart.length) return;
    void store.holdCart(cart, customer ? customer.name : `${itemCount} items · ${money(total)}`).then(reset, (e: Error) => alert(e.message));
  };

  const cartPanel = (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-lg font-semibold">
          Current sale <span className="text-subtle">· {itemCount} items</span>
        </h2>
        <div className="flex items-center gap-3">
          {cart.length > 0 && (
            <button onClick={reset} className="font-medium text-red-600">
              Clear
            </button>
          )}
          <button onClick={() => setCartOpen(false)} className="text-subtle lg:hidden" aria-label="Close cart">
            <Icons.x />
          </button>
        </div>
      </div>
      <div className="flex-1 divide-y divide-line overflow-y-auto">
        {!lines.length && <p className="p-6 text-center text-subtle">Tap a product or scan a barcode to start a sale.</p>}
        {lines.map((l) => (
          <div key={l.productId} className="px-4 py-3">
            <div className="flex justify-between font-medium">
              <span>{l.product.name}</span>
              <span className="tabular">{money(lineTotal(l.qty, unitPrice(l.product, l.qty)))}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button className="h-10 w-10 rounded-lg border border-line-strong text-lg font-bold" onClick={() => setQty(l.productId, l.qty - 1)} aria-label={`One less ${l.product.name}`}>
                  −
                </button>
                <QtyInput value={l.qty} decimal={Boolean(l.product.decimalQty)} onChange={(v) => setQty(l.productId, v)} label={`${l.product.name} quantity`} />
                <button className="h-10 w-10 rounded-lg border border-line-strong text-lg font-bold" onClick={() => setQty(l.productId, l.qty + 1)} aria-label={`One more ${l.product.name}`}>
                  +
                </button>
              </div>
              <span className="text-right text-sm text-subtle">
                {money(unitPrice(l.product, l.qty))} {l.product.decimalQty ? `per ${l.product.unit}` : "each"}
                {bulkText(l.product, money) && unitPrice(l.product, l.qty) === l.product.priceMinor && <span className="block text-xs">{bulkText(l.product, money)}</span>}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-3 border-t border-line p-4">
        <div className="flex items-center justify-between">
          <span className="text-muted">Customer</span>
          {customer ? (
            <span className="flex items-center gap-2">
              <span className="font-medium">{customer.name}</span>
              <button className="text-sm text-subtle underline" onClick={() => { setCustomerId(null); setError(null); }}>
                remove
              </button>
            </span>
          ) : (
            <button className="font-medium text-link" onClick={() => setPickCustomer(true)}>
              Choose (for credit)
            </button>
          )}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">Discount</span>
          <Input aria-label="Discount (USD)" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0.00" inputMode="decimal" className={cn("w-28 text-right", discount && discountBad && "border-red-500")} />
        </div>
        {discount && discountBad && (
          <p className="text-right text-xs text-red-600">{can(me.role, "manage") ? "Discount is not valid" : `Cashiers may give up to ${db.settings.maxDiscountPct}% discount`}</p>
        )}
        <div className="flex items-end justify-between">
          <span className="text-muted">Total</span>
          <div className="text-right">
            <div className="text-4xl font-bold tabular">{money(total)}</div>
            <div className="text-sm text-subtle">≈ {money(Math.round(total * rate), "ZWG")}</div>
          </div>
        </div>
        <ErrorText error={error} />
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <Button variant="secondary" size="xl" onClick={hold} disabled={!cart.length}>
            Hold
          </Button>
          <Button
            size="xl"
            disabled={!cart.length || discountBad}
            onClick={() => {
              if (db.settings.requireShift && !shift) {
                setError("Open a shift before taking cash.");
                setShowShift(true);
                return;
              }
              setPaying(true);
            }}
          >
            Charge {money(total)}
          </Button>
        </div>
      </div>
    </div>
  );

  const sync = syncStatus({ pending: store.outbox.pending, failed: store.outbox.failed.length, online, remote: store.supabase });
  return (
    <div className="flex h-dvh flex-col bg-surface-3">
      <TrainingBanner />
      <OfflineBanner />
      <header className="flex items-center justify-between gap-3 bg-navy-950 px-4 py-2.5 text-white">
        <div className="flex min-w-0 items-center gap-4">
          <Link href={me.role === "cashier" ? "/sales" : "/dashboard"} aria-label="Back" className="flex items-center gap-1.5 text-slate-200 hover:text-white">
            <Icons.back /> <span className="hidden sm:inline">Back</span>
          </Link>
          <div className="truncate">
            <span className="font-semibold">{db.shop.name}</span>
            <span className="hidden text-slate-300 sm:inline"> · {me.fullName}</span>
          </div>
        </div>
        <div className="flex items-center gap-3 text-sm sm:gap-5">
          <span
            role="status"
            title={sync.label}
            className={cn("rounded-full px-2.5 py-1 text-xs sm:px-3 sm:text-sm", sync.tone === "error" ? "bg-red-500/90" : sync.tone === "waiting" ? "bg-amber-500/80 text-navy-950" : "bg-white/10")}
          >
            <span className="sm:hidden">{sync.short}</span>
            <span className="hidden sm:inline">{sync.label}</span>
          </span>
          <button onClick={() => setShowShift(true)} className="hidden hover:underline sm:inline">
            {shift ? "Close shift" : "Open shift"}
          </button>
          <button onClick={() => setShowHeld(true)} className="hidden hover:underline sm:inline">
            Held sales{db.held.length ? ` (${db.held.length})` : ""}
          </button>
          {/* RT-09: on a phone these two go in a menu, so the shop name keeps its room. */}
          <div className="relative sm:hidden">
            <button
              onClick={() => setMenu((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menu}
              aria-label={`Till menu${db.held.length ? `, ${db.held.length} held` : ""}`}
              className="rounded-lg px-2 py-1 text-lg leading-none hover:bg-white/10"
            >
              ⋯{db.held.length ? <span className="ml-1 text-xs">{db.held.length}</span> : null}
            </button>
            {menu && (
              <div role="menu" className="absolute right-0 top-full z-30 mt-2 w-44 overflow-hidden rounded-lg bg-surface text-fg shadow-lg">
                <button role="menuitem" className="block w-full px-4 py-3 text-left hover:bg-surface-3" onClick={() => { setMenu(false); setShowShift(true); }}>
                  {shift ? "Close shift" : "Open shift"}
                </button>
                <button role="menuitem" className="block w-full px-4 py-3 text-left hover:bg-surface-3" onClick={() => { setMenu(false); setShowHeld(true); }}>
                  Held sales{db.held.length ? ` (${db.held.length})` : ""}
                </button>
                <button role="menuitem" className="block w-full px-4 py-3 text-left hover:bg-surface-3" onClick={() => { setMenu(false); void setTheme(theme === "dark" ? "light" : "dark"); }}>
                  {theme === "dark" ? "Light mode" : "Dark mode"}
                </button>
              </div>
            )}
          </div>
          <span className={cn("h-2.5 w-2.5 rounded-full", online ? "bg-emerald-400" : "bg-amber-400")} title={online ? "Online" : "Offline"} />
          <ThemeToggle className="hidden sm:grid" />
        </div>
      </header>
      {over.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-x-2 bg-amber-100 px-4 py-1.5 text-sm text-amber-950">
          <span>
            {over.map((o) => `Drawer over limit: ${money(o.inDrawer, o.currency)} (limit ${money(o.limit, o.currency)})`).join(" · ")}.
          </span>
          <Link href="/cash" className="font-semibold underline">
            Make a cash drop
          </Link>
        </div>
      )}
      {store.outbox.failed.map((f) => (
        <div key={f.clientTxId} className="flex flex-wrap items-center gap-3 bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">
          <span>
            A sale made offline at {dateTime(f.createdAt)} was refused by the server: {f.error}
          </span>
          <button className="font-semibold underline" onClick={() => void store.retryOutbox(f.clientTxId)}>
            Try again
          </button>
          <button className="underline" onClick={() => confirm("Discard this sale? It will not be recorded anywhere.") && void store.discardOutbox(f.clientTxId)}>
            Discard
          </button>
        </div>
      ))}

      <div className="flex min-h-0 flex-1">
        <section className="flex min-w-0 flex-1 flex-col p-3 sm:p-4">
          <Input
            ref={search}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Scan barcode or type product name"
            aria-label="Scan a barcode or search products"
            className="h-12 text-base"
          />
          <p role="status" aria-live="polite" className={cn("mt-1 min-h-5 text-sm font-medium", scanMsg ? "text-red-700" : "")}>
            {scanMsg ?? ""}
          </p>
          <div className="mt-1 flex gap-2 overflow-x-auto pb-1">
            {["All", "Favourites", "Most sold", ...db.categories].map((c) => {
              // RT-08: products with a blank category gave an empty, unlabelled chip.
              const label = c || "No category";
              return (
                <button
                  key={label}
                  onClick={() => setCat(c)}
                  aria-label={`Show ${label}`}
                  aria-pressed={cat === c}
                  className={cn("flex shrink-0 items-center gap-1 rounded-full border px-4 py-2 text-sm font-medium", cat === c ? "border-navy-950 bg-navy-950 text-white" : "border-line-strong bg-surface text-fg")}
                >
                  {c === "Favourites" && <Icons.star width={14} height={14} aria-hidden />}
                  {label}
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid flex-1 auto-rows-min grid-cols-3 gap-2 overflow-y-auto pb-24 sm:grid-cols-3 sm:gap-3 xl:grid-cols-4 lg:pb-0">
            {products.map((p) => {
              const q = qtyIn(p.id);
              const first = sellFirst(db.expiring, p.id);
              const out = p.stock <= 0;
              return (
                <button
                  key={p.id}
                  onClick={() => !out && add(p.id)}
                  disabled={out}
                  aria-label={`${p.name}, ${money(p.priceMinor)}, ${out ? "out of stock" : `${p.stock} in stock`}${q ? `, ${q} in cart` : ""}${first ? `, sell first: ${qtyText(first.qty)} ${expiryText(first.daysLeft, first.expiryDate)}` : ""}`}
                  className={cn(
                    "relative flex h-20 flex-col justify-between rounded-xl border bg-surface p-2 text-left text-sm shadow-sm sm:h-28 sm:p-3 sm:text-base",
                    q ? "border-focus ring-1 ring-focus" : "border-line hover:border-line-strong",
                    out && "cursor-not-allowed opacity-60",
                  )}
                >
                  <span className={cn("line-clamp-2 pr-5 font-medium leading-tight sm:pr-6", out && "text-subtle")}>{p.name}</span>
                  {first && !out && (
                    <span className={cn("truncate text-xs font-semibold", first.daysLeft < 0 ? "text-red-700" : "text-amber-800")}>
                      Sell first · {expiryText(first.daysLeft, first.expiryDate)}
                    </span>
                  )}
                  {q > 0 && <span className="absolute right-2 top-2 grid h-6 min-w-6 place-items-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white">{qtyText(q)}</span>}
                  <span className="flex items-end justify-between">
                    <span className="font-bold tabular sm:text-lg">{money(p.priceMinor)}</span>
                    <span className={cn("text-sm", out ? "text-red-600" : "text-subtle")}>{out ? "Out" : qtyText(p.stock, p.decimalQty ? p.unit : undefined)}</span>
                  </span>
                </button>
              );
            })}
            {!products.length && <p className="col-span-full py-10 text-center text-subtle">No products match.</p>}
          </div>
        </section>

        <aside className="hidden w-[400px] shrink-0 border-l border-line lg:block">{cartPanel}</aside>
      </div>

      {/* Mobile cart */}
      {!cartOpen && (
        <button onClick={() => setCartOpen(true)} className="fixed inset-x-3 bottom-3 flex items-center justify-between rounded-xl bg-brand-600 px-5 py-4 font-semibold text-white shadow-lg lg:hidden">
          <span>View sale · {itemCount} items</span>
          <span className="tabular">{money(total)}</span>
        </button>
      )}
      {cartOpen && <div className="fixed inset-0 z-40 lg:hidden">{cartPanel}</div>}

      {paying && (
        <PaymentModal
          db={db}
          totalMinor={total}
          customer={customer ?? null}
          onClose={() => setPaying(false)}
          onComplete={async (payments, changeCurrency) => {
            try {
              const sale = await store.completeSale({ lines: cart, customerId, discountMinor: discountBad ? 0 : discountMinor, payments, changeCurrency, allowCredit: !!customerId });
              setPaying(false);
              setDone(sale);
              return null;
            } catch (e) {
              return e instanceof Error ? e.message : "Could not complete the sale";
            }
          }}
        />
      )}

      {done && (
        // BUG-18: only "New sale" or Esc closes the receipt, and taps in the first 400 ms are ignored, so
        // the tap that completed the sale (or a double tap) can't dismiss it before the change is read.
        <Modal
          open
          title="Sale complete"
          dismissable={false}
          ignoreClicksMs={400}
          onClose={() => {
            setDone(null);
            reset();
          }}
        >
          {done.pending && (
            <p className="mb-3 rounded-lg bg-amber-50 p-2 text-center text-sm text-amber-900">No connection: this sale is saved on this device and will upload by itself.</p>
          )}
          {done.changeMinor > 0 && (
            <div className="mb-4 text-center">
              <div className="text-subtle">Give change</div>
              <div className="text-4xl font-bold tabular">{money(done.changeMinor, done.changeCurrency)}</div>
            </div>
          )}
          {done.creditMinor > 0 && <p className="mb-3 text-center text-amber-700">{money(done.creditMinor)} put on {customer?.name}&apos;s account.</p>}
          <div className="rounded-xl border border-line bg-surface-2 py-3">
            <Receipt db={db} sale={done} />
          </div>
          <ErrorText error={printMsg} />
          <div className="mt-4 grid grid-cols-2 gap-2">
            {delivery !== "whatsapp" && (
              <Button variant="secondary" size="lg" onClick={() => window.print()}>
                Print receipt
              </Button>
            )}
            {delivery !== "whatsapp" && canBluetooth && (
              <Button
                variant="secondary"
                size="lg"
                onClick={() => {
                  setPrintMsg(null);
                  void printBluetooth(escpos(receiptLines(db, done))).catch((e: unknown) => setPrintMsg(e instanceof Error && e.name !== "NotFoundError" ? `Bluetooth printer: ${e.message}` : null));
                }}
              >
                Bluetooth printer
              </Button>
            )}
            {delivery !== "print" && (
              <a
                className="grid place-items-center rounded-lg bg-emerald-700 px-4 py-3 text-lg font-semibold text-white hover:bg-emerald-800"
                href={waLink(customer?.phone, receiptMessage(db, done))}
                target="_blank"
                rel="noopener"
              >
                WhatsApp receipt
              </a>
            )}
            <Button
              size="lg"
              onClick={() => {
                setDone(null);
                reset();
              }}
            >
              New sale
            </Button>
          </div>
        </Modal>
      )}

      {weighing && (
        <WeighModal
          product={db.products.find((p) => p.id === weighing)!}
          current={qtyIn(weighing)}
          onClose={() => setWeighing(null)}
          onDone={(v) => {
            setQty(weighing, v);
            setWeighing(null);
          }}
        />
      )}

      <Modal open={pickCustomer} onClose={() => setPickCustomer(false)} title="Choose customer">
        <ul className="divide-y divide-line">
          {db.customers.map((c) => {
            const over = c.creditLimitMinor > 0 && c.balanceMinor >= c.creditLimitMinor;
            const near = !over && c.creditLimitMinor > 0 && c.balanceMinor >= c.creditLimitMinor * 0.8;
            return (
            <li key={c.id}>
              <button
                className="flex w-full items-center justify-between py-3 text-left hover:bg-surface-2"
                onClick={() => {
                  setCustomerId(c.id);
                  setPickCustomer(false);
                }}
              >
                <span>
                  <span className="block font-medium">{c.name}</span>
                  <span className="text-sm text-subtle">{c.phone}</span>
                </span>
                <span className="text-right text-sm">
                  <span className={cn("block", over && "font-semibold text-red-700")}>Owes {money(c.balanceMinor)}</span>
                  <span className="text-subtle">Limit {money(c.creditLimitMinor)}</span>
                  {over && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800">Over limit</span>}
                  {c.creditLimitMinor === 0 && <span className="ml-2 rounded bg-surface-3 px-1.5 py-0.5 text-xs font-semibold text-fg-2">No credit</span>}
                  {near && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">Near limit</span>}
                </span>
              </button>
            </li>
            );
          })}
        </ul>
        <p className="mt-3 text-sm text-subtle">
          Add new customers on the{" "}
          <Link className="underline" href="/customers">
            Customers
          </Link>{" "}
          page.
        </p>
      </Modal>

      <Modal open={showHeld} onClose={closeHeld} title="Held sales">
        {!db.held.length ? (
          <p className="text-subtle">No sales are on hold.</p>
        ) : (
          <ul className="divide-y divide-line">
            {db.held.map((h) => (
              <li key={h.id} className="flex items-center justify-between py-3">
                <span>
                  <span className="block font-medium">{h.label}</span>
                  <span className="text-sm text-subtle">{dateTime(h.at)}</span>
                </span>
                <Button
                  size="sm"
                  onClick={() => {
                    if (cart.length && !confirm("Replace the current sale with this held sale?")) return;
                    void store.takeHeld(h.id).then((lines) => {
                      setCart(lines);
                      closeHeld();
                    }, (e: Error) => alert(e.message));
                  }}
                >
                  Resume
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      {showShift && (
        <ShiftModal
          shift={shift ?? null}
          onClose={() => {
            setShowShift(false);
            setError(null); // BUG-16: "Open a shift first" no longer applies once the dialog is done
          }}
        />
      )}
    </div>
  );
}

/** A cart quantity box: whole numbers, or up to three decimals for products sold by weight or length. */
function QtyInput({ value, decimal, onChange, label }: { value: number; decimal: boolean; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(qtyText(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    // Changed from outside (the + and − buttons): show it.
    setSeen(value);
    setText(qtyText(value));
  }
  return (
    <input
      className={cn("h-10 rounded-lg border border-line-strong text-center tabular", decimal ? "w-20" : "w-14")}
      inputMode={decimal ? "decimal" : "numeric"}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.value.trim() === "" ? 0 : parseQty(e.target.value, decimal);
        if (!Number.isNaN(v)) {
          setSeen(v);
          onChange(v);
        }
      }}
      aria-label={label}
    />
  );
}

/** Phase 6.3: how much of a product sold by weight or length. */
function WeighModal({ product, current, onClose, onDone }: { product: Product; current: number; onClose: () => void; onDone: (qty: number) => void }) {
  const [text, setText] = useState(current ? qtyText(current) : "");
  const qty = parseQty(text, true);
  const ok = !Number.isNaN(qty) && qty > 0;
  return (
    <Modal open onClose={onClose} title={`How much ${product.name}?`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onDone(qty);
        }}
      >
        <div className="flex items-center gap-2">
          <Input autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-label={`Quantity in ${product.unit}`} className="w-32 text-right text-lg" />
          <span className="text-lg">{product.unit}</span>
          <span className="ml-auto text-lg font-bold tabular">{ok ? money(lineTotal(qty, unitPrice(product, qty))) : ""}</span>
        </div>
        <div className="flex gap-2">
          {[0.25, 0.5, 1, 2].map((q) => (
            <Button key={q} type="button" variant="secondary" onClick={() => setText(String(q))}>
              {q} {product.unit}
            </Button>
          ))}
        </div>
        <p className="text-sm text-muted">
          {money(product.priceMinor)} per {product.unit}. Up to three decimals, e.g. 0.75.
        </p>
        <Button type="submit" size="lg" className="w-full" disabled={!ok}>
          Add to sale
        </Button>
      </form>
    </Modal>
  );
}
