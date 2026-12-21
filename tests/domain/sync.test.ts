import { describe, expect, it } from "vitest";
import { syncStatus } from "@/lib/domain/sync";

describe("honest sync status", () => {
  const base = { pending: 0, failed: 0, online: true, remote: true };
  it("says All saved only when nothing is waiting", () => {
    expect(syncStatus(base).label).toBe("All saved");
    expect(syncStatus({ ...base, pending: 3 }).label).toBe("3 sales waiting to upload");
    expect(syncStatus({ ...base, pending: 1, online: false }).label).toBe("Offline · 1 sale waiting to upload");
  });
  it("puts refused sales first", () => {
    const s = syncStatus({ ...base, failed: 1, pending: 2 });
    expect(s.tone).toBe("error");
    expect(s.label).toBe("1 sale refused by the server · 2 sales waiting to upload");
  });
  it("is honest in demo mode", () => {
    expect(syncStatus({ ...base, remote: false }).label).toMatch(/this device only/);
  });
});
