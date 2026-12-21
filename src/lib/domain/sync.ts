/** What the sync badge says. It never says "All saved" while anything is waiting or was refused. */
export interface SyncStatus {
  tone: "ok" | "waiting" | "error";
  label: string;
  short: string;
}

export function syncStatus({ pending, failed, online, remote }: { pending: number; failed: number; online: boolean; remote: boolean }): SyncStatus {
  const plural = (n: number) => `${n} sale${n === 1 ? "" : "s"}`;
  if (!remote) return { tone: "ok", label: "Demo · saved on this device only", short: "Demo" };
  if (failed) {
    const extra = pending ? ` · ${plural(pending)} waiting to upload` : "";
    return { tone: "error", label: `${plural(failed)} refused by the server${extra}`, short: `${failed} refused` };
  }
  if (pending) return { tone: "waiting", label: `${online ? "" : "Offline · "}${plural(pending)} waiting to upload`, short: `${pending} waiting` };
  if (!online) return { tone: "waiting", label: "Offline · new sales are kept on this device", short: "Offline" };
  return { tone: "ok", label: "All saved", short: "All saved" };
}
