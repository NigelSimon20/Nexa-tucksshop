// Sales waiting to be uploaded, kept in IndexedDB so they survive a closed tab or a dead battery.
// Each item carries a client_tx_id that the server stores with a unique index, so sending the same
// item twice (a retry after a timeout, two tabs flushing at once) still makes one sale.

import { createStore, del, entries, set, type UseStore } from "idb-keyval";

export interface OutboxItem {
  clientTxId: string;
  shopId: string;
  payload: Record<string, unknown>; // complete_sale's argument
  createdAt: string;
  attempts: number;
  /** Set when the server refused the sale (for example, a credit limit reached meanwhile). */
  error?: string;
}

let store: UseStore | null = null;
const db = () => (store ??= createStore("nexa-tuckshop", "outbox"));

export async function addToOutbox(item: OutboxItem): Promise<void> {
  await set(item.clientTxId, item, db());
}

export async function removeFromOutbox(clientTxId: string): Promise<void> {
  await del(clientTxId, db());
}

export async function updateOutbox(item: OutboxItem): Promise<void> {
  await set(item.clientTxId, item, db());
}

export async function listOutbox(shopId: string): Promise<OutboxItem[]> {
  if (typeof indexedDB === "undefined") return [];
  const all = await entries<string, OutboxItem>(db());
  return all.map(([, v]) => v).filter((v) => v.shopId === shopId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** True when a request failed because the network is down, not because the server said no. */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  return /failed to fetch|fetch failed|networkerror|load failed|network request failed|timeout/i.test(msg);
}
