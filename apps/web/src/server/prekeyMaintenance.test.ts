import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrekeyMaintenance } from "./prekeyMaintenance";

const outcome = (ok: boolean) => ({ ok, code: ok ? "ok" : "RELAY_UNAVAILABLE", exitCode: ok ? 0 : 4, data: null });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("prekey maintenance", () => {
  it("retries a failed publication after five minutes, then settles into the long interval", async () => {
    const publish = vi.fn().mockResolvedValueOnce(outcome(false)).mockResolvedValue(outcome(true));
    const maintenance = new PrekeyMaintenance({ publish, report: () => {} });
    await maintenance.run();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(publish).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(publish).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5 * 60 * 60_000);
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it("joins a publication that is already running", async () => {
    const publish = vi.fn().mockResolvedValue(outcome(true));
    const maintenance = new PrekeyMaintenance({ publish, report: () => {} });
    await Promise.all([maintenance.run(), maintenance.run()]);
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
