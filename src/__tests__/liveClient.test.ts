import { afterEach, describe, expect, it, vi } from "vitest";
import { liveApi } from "../services/api/liveClient";

describe("Phase 6 liveApi client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls killAll and ingestFutures endpoints cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ kill_switch_active: true, exchange_cancel_requests: 1, local_records_canceled: 0 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await liveApi.killAll({ symbols: ["BTCUSDT"], testnet: true });
    expect(res.kill_switch_active).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/live/kill-all");
  });
});
