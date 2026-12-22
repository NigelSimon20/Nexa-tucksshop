// Domain types. Money is always stored as integer minor units (cents) plus a currency code,
// matching the original Nexa Tuckshop database (bigint minor units + char(3) currency).

export type Currency = "USD" | "ZWG";
export type Role = "owner" | "manager" | "cashier";

export interface Shop {
  id: string;
  name: string;
  code: string;
  phone: string;
  address: string;
  plan: "tuckshop";
  subscriptionStatus: "trial" | "active" | "past_due" | "expired";
  trialEndsAt: string; // ISO date
  createdAt: string;
}

export interface User {
  id: string;
  fullName: string;
  login: string;
  phone: string | null;
  role: Role;
  status: "active" | "disabled";
  lastLoginAt: string | null;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  priceMinor: number; // selling price in USD cents
  avgCostMinor: number; // weighted-average cost in USD cents (may be fractional)
  stock: number;
  reorderAt: number;
  unit: string;
  favourite: boolean;
  active: boolean;
  /** Phase 6.3: sold by weight or length, in up to three decimals (e.g. 0.75 kg). */
  decimalQty?: boolean;
  /** Phase 6.3: units in a pack (e.g. 24 in a case); the bulk price applies from this many. */
  packSize?: number | null;
  bulkPriceMinor?: number | null;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  creditLimitMinor: number;
  balanceMinor: number; // amount the customer owes (USD)
  lastPaymentAt: string | null;
}

/** How a payment on an account was made, as paid. Present on payment entries only. */
export interface PaymentDetails {
  currency?: Currency;
  amountOriginalMinor?: number;
  rate?: number;
  method?: string;
  reference?: string;
}

export interface CustomerLedgerEntry extends PaymentDetails {
  id: string;
  customerId: string;
  at: string;
  kind: "opening" | "sale" | "payment" | "return";
  ref: string;
  amountMinor: number; // USD: + increases what they owe, - reduces it
}

export interface SupplierLedgerEntry extends PaymentDetails {
  id: string;
  supplierId: string;
  at: string;
  kind: "opening" | "purchase" | "payment" | "return";
  ref: string;
  amountMinor: number; // USD: + increases what you owe, - reduces it
  goodsReceivedId?: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  balanceMinor: number; // amount you owe them (USD)
}

export interface GoodsReceiptItem {
  productId: string;
  qty: number;
  unitCostMinor: number;
  /** Phase 6.4: the batch's expiry date (YYYY-MM-DD), if it has one. */
  expiryDate?: string | null;
}

/** Phase 6.4: a batch still on the shelf that expires soon (or has expired). */
export interface ExpiringBatch {
  productId: string;
  name: string;
  expiryDate: string;
  qty: number;
  daysLeft: number;
  grn: string;
}

export interface GoodsReceipt {
  id: string;
  number: string;
  at: string;
  supplierId: string;
  invoiceRef: string;
  items: GoodsReceiptItem[];
  totalMinor: number;
  paid: boolean;
}

export type PaymentKind = "cash" | "mobile_money" | "card" | "bank" | "credit";

export interface PaymentMethod {
  id: string;
  name: string;
  kind: PaymentKind;
  currency: Currency | null; // null = any (card/bank charged in sale currency)
  requiresReference: boolean;
}

/** A payment against a USD balance (customer debt, supplier account), as typed in the payment dialog. */
export interface PaymentEntry {
  methodId: string;
  /** In the method's currency. */
  amountMinor: number;
  reference: string | null;
  /** YYYY-MM-DD */
  date: string;
  recordAsCredit: boolean;
}

export interface SalePayment {
  methodId: string;
  methodName: string;
  kind: PaymentKind;
  currency: Currency;
  amountMinor: number; // tendered, in payment currency
  reference?: string;
}

export interface SaleItem {
  /** sale_items.line, 1-based; returns refer to it. */
  line?: number;
  /** sale_items.id */
  id?: string;
  productId: string;
  name: string;
  qty: number;
  unitPriceMinor: number;
  unitCostMinor: number;
}

export interface Sale {
  id: string;
  number: string;
  at: string;
  cashierId: string;
  customerId: string | null;
  items: SaleItem[];
  discountMinor: number;
  totalMinor: number; // USD cents, after discount
  payments: SalePayment[];
  changeMinor: number;
  changeCurrency: Currency;
  creditMinor: number;
  rate: number; // ZiG per 1 USD at time of sale
  status: "completed" | "voided";
  voidReason?: string;
  /** Who voided it and when (BUG-26). */
  voidedBy?: string;
  voidedAt?: string;
}

/** Items taken back from a sale, and the money paid back for them. */
export interface SaleReturn {
  id: string;
  number: string;
  saleId: string;
  at: string;
  reason: string;
  /** A payment method's name, or "Customer account". */
  refundMethod: string;
  refundCurrency: Currency;
  refundMinor: number;
  /** USD taken off revenue. */
  refundUsdMinor: number;
  /** Cost of the goods that came back, taken off cost of goods. */
  costMinor: number;
  userId: string;
  lines: { saleItemId: string; productId: string; qty: number; valueMinor: number }[];
}

export interface Expense {
  id: string;
  number: string;
  date: string; // YYYY-MM-DD
  category: string;
  description: string;
  currency: Currency;
  amountMinor: number; // in `currency`
  /** ZiG per 1 USD in force on `date`, fixed when the expense was saved. */
  rate: number;
  /** USD value at `rate`. Reports add this up; it never changes when the rate does. */
  amountUsdMinor: number;
  method: string;
  reference: string | null;
  status: "recorded" | "voided";
  voidReason?: string;
  /** Receipt photo in the private expense-photos bucket: <shop_id>/<expense_id>.jpg (BUG-27). */
  attachmentPath: string | null;
}

export interface Shift {
  id: string;
  number: string;
  cashierId: string;
  openedAt: string;
  closedAt: string | null;
  float: Record<Currency, number>;
  counted: Record<Currency, number> | null;
  expected: Record<Currency, number> | null;
  /** open: selling · counted: a difference awaits a reason and approval · closed */
  status: "open" | "counted" | "closed";
  countedAt: string | null;
  differenceReason: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  /** counted − expected in USD cents, posted when approved: + over, − short. */
  overShortUsdMinor: number;
}

/** What the database worked out when a drawer was counted (blind: shown only after the count). */
export interface CloseShiftResult {
  status: "counted" | "closed";
  expected: Record<Currency, number>;
  difference: Record<Currency, number>;
}

/** Money into (+) or out of (−) the cash drawer. Cash on hand is the sum of these per currency. */
export interface CashMovement {
  id: string;
  at: string;
  shiftId: string | null;
  currency: Currency;
  amountMinor: number;
  kind: "sale" | "change" | "void" | "debt_payment" | "expense" | "supplier_payment" | "float" | "drop" | "petty_cash" | "over_short" | "refund";
  ref: string;
  /** Why cash was added or taken out of the drawer. */
  note: string;
}

export interface StockMovement {
  id: string;
  productId: string;
  at: string;
  type: "opening" | "sale" | "receipt" | "adjustment" | "count" | "void" | "return" | "supplier_return";
  qty: number; // + in, - out
  /** Cost of each unit when it moved, USD cents. Losses are valued at this, never at today's cost. */
  unitCostMinor: number | null;
  ref: string;
  userId: string;
}

/** A correction of a product's cost: revalues the stock on hand, posted to the P&L. */
export interface CostCorrection {
  id: string;
  number: string;
  at: string;
  productId: string;
  qty: number;
  oldCostMinor: number;
  newCostMinor: number;
  /** qty × (new − old), USD cents: + stock worth more, − worth less. */
  valueMinor: number;
  note: string;
  userId: string;
}

export interface PriceHistoryEntry {
  id: string;
  productId: string;
  at: string;
  priceMinor: number;
  avgCostMinor: number;
  userId: string;
}

export interface StockAdjustment {
  id: string;
  number: string;
  at: string;
  productId: string;
  qty: number;
  reason: "damaged" | "expired" | "theft" | "own_use" | "found" | "correction";
  note: string;
  userId: string;
}

/**
 * A count of the shelves (BUG-25). Submitted by anyone; nothing moves until an owner or manager
 * approves. `expected` is the system quantity when counted; cashiers never receive it (no lines).
 */
export interface StockTake {
  id: string;
  number: string;
  at: string;
  userId: string;
  status: "submitted" | "approved" | "rejected";
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  lines: { productId: string; expected: number; counted: number }[];
}

export interface ExchangeRate {
  id: string;
  at: string;
  rate: number; // ZiG per 1 USD
  setBy: string;
}

export interface Notification {
  id: string;
  at: string;
  kind: "low_stock" | "out_of_stock" | "credit" | "subscription" | "shift" | "approval" | "void" | "discount";
  title: string;
  body: string;
  read: boolean;
  href?: string;
  /** Stock alerts: the product, and when stock rose back above its reorder level (BUG-28). */
  productId?: string;
  resolvedAt?: string | null;
}

export interface SubscriptionPayment {
  id: string;
  shopId: string;
  at: string;
  method: string;
  reference: string;
  months: number;
  currency: Currency;
  amountMinor: number;
  status: "pending" | "confirmed" | "rejected" | "reversed";
  /** BUG-29/30: who decided and when, why it was rejected, and any reversal. */
  decidedAt: string | null;
  decidedByName: string | null;
  decisionReason: RejectReason | null;
  decisionNote: string | null;
  paidUntil: string | null;
  reversedAt: string | null;
  reversedByName: string | null;
  reverseReason: string | null;
}

export type RejectReason = "reference_not_found" | "amount_wrong" | "duplicate" | "other";

export interface Settings {
  receiptWidth: "58" | "80";
  maxDiscountPct: number;
  requireShift: boolean;
  receiptFooter: string;
  vatRegistered: boolean;
  tin: string;
  /** RT-07: an owner's or manager's own stock count needs someone else's approval. Unset: on when the shop has a manager. */
  countsNeedOtherApprover?: boolean;
  /** Phase 6.1: practice mode; a banner shows on every screen and receipts say TRAINING. */
  trainingMode?: boolean;
  /** Phase 6.2: most cash a drawer should hold, in minor units; 0 or unset = no limit. */
  drawerLimitUsd?: number;
  drawerLimitZwg?: number;
  /** Phase 6.2/6.8: the owner's WhatsApp number for messages from the shop. */
  ownerWhatsApp?: string;
  /** Phase 6.2: after a shift closes with a difference, offer the cashier a WhatsApp message to the owner. */
  shiftDifferenceWhatsApp?: boolean;
  /** Phase 6.5: no new credit (except by the owner) for a customer with debt older than this many days; 0 or unset = off. */
  creditBlockDays?: number;
  /** Phase 6.6: how receipts are given: printed, sent on WhatsApp, or the cashier chooses. */
  receiptDelivery?: "print" | "whatsapp" | "both";
  /** Phase 6.8: tell the owner about voids, and about discounts above the cashier limit. */
  alertOnVoid?: boolean;
  alertOnBigDiscount?: boolean;
}

export interface HeldCart {
  id: string;
  at: string;
  label: string;
  lines: { productId: string; qty: number }[];
}

/** Other shops, shown only in the Infinity Nexa admin console. */
export interface PlatformShop {
  id: string;
  name: string;
  code: string;
  phone: string;
  subscriptionStatus: Shop["subscriptionStatus"];
  trialDaysLeft: number;
  users: number;
  products: number;
  /** Completed sales only (BUG-19/31). */
  sales30d: number;
  voided30d: number;
  lastSaleAt: string | null;
  createdAt: string;
}

/** One line of the audit trail (SEC-8): who did what, with the row before and after. */
export interface AuditEntry {
  id: string;
  at: string;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface DB {
  version: number;
  shop: Shop;
  users: User[];
  products: Product[];
  categories: string[];
  customers: Customer[];
  customerLedger: CustomerLedgerEntry[];
  suppliers: Supplier[];
  supplierLedger: SupplierLedgerEntry[];
  receipts: GoodsReceipt[];
  paymentMethods: PaymentMethod[];
  sales: Sale[];
  returns: SaleReturn[];
  expenses: Expense[];
  expenseCategories: string[];
  shifts: Shift[];
  movements: StockMovement[];
  cashMovements: CashMovement[];
  /** RT-01: cash on hand worked out by the database (owners and managers); absent in demo mode. */
  cashOnHand?: Record<Currency, number> | null;
  /** Phase 6.4: batches on the shelf expiring within 7 days, soonest first. */
  expiring?: ExpiringBatch[];
  adjustments: StockAdjustment[];
  costCorrections: CostCorrection[];
  priceHistory: PriceHistoryEntry[];
  stockTakes: StockTake[];
  rates: ExchangeRate[];
  notifications: Notification[];
  subscriptionPayments: SubscriptionPayment[];
  settings: Settings;
  held: HeldCart[];
  platformShops: PlatformShop[];
  /** Managers and owners only; the latest 500. */
  audit: AuditEntry[];
  counters: Record<string, number>;
}
