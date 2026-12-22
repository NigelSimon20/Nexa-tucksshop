// Round 2, Phase 6.7: the first-day checklist. Each step is ticked from what the shop has done,
// not from a button, so it can never say "done" when it isn't.

import { harareDate } from "@/lib/format";
import type { DB } from "@/lib/types";
import { STARTER_PRODUCTS, type StarterProduct } from "@/lib/data/starterProducts";

export interface SetupStep {
  id: string;
  label: string;
  hint: string;
  href: string;
  done: boolean;
}

export function setupChecklist(db: DB): SetupStep[] {
  const active = db.products.filter((p) => p.active);
  const today = harareDate();
  return [
    { id: "products", label: "Add your products", hint: "Pick from the starter list and fix the prices.", href: "/products?starter=1", done: active.length >= 5 },
    { id: "stock", label: "Enter what is on the shelf", hint: "Receive stock or do a stock count.", href: "/stock", done: active.some((p) => p.stock > 0) },
    { id: "rate", label: "Set today's ZiG rate", hint: "Every sale uses it.", href: "/settings#rate", done: db.rates.some((r) => harareDate(r.at) === today) },
    { id: "staff", label: "Add your cashier", hint: "Each person signs in with their own name.", href: "/staff", done: db.users.filter((u) => u.status === "active").length >= 2 },
    {
      id: "practice",
      label: "Practise a sale",
      hint: "Turn on training mode, sell something, then Start fresh.",
      href: "/settings#training",
      done: db.sales.length > 0 || Boolean(db.settings.trainingMode),
    },
    { id: "shift", label: "Open the first shift", hint: "Count the float into the drawer.", href: "/cash", done: db.shifts.length > 0 },
  ];
}

/** Starter products whose name the shop doesn't have yet (ignoring case). */
export function starterNotYetAdded(db: Pick<DB, "products">, list: StarterProduct[] = STARTER_PRODUCTS): StarterProduct[] {
  const have = new Set(db.products.map((p) => p.name.trim().toLowerCase()));
  return list.filter((s) => !have.has(s.name.toLowerCase()));
}
