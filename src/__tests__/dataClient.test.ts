import { afterEach, describe, expect, it, vi } from "vitest";
import { dataApi } from "../services/api/dataClient";

function mockResponse(payload: unknown) {
  return { ok: true, status: 200, headers: new Headers(), json: async () => payload };
}

describe("dataApi.getCoverage normalization", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a coverage payload missing downloads/months", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse({ venue_symbol: "BTCUSDT" })));

    const cov = await dataApi.getCoverage("BTCUSD");
    expect(cov.downloads).toEqual([]);
    expect(cov.venue_symbol).toBe("BTCUSDT");
    expect(cov.symbol).toBe("BTCUSD");
  });

  it("keeps valid downloads and defaults missing months arrays", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        mockResponse({
          symbol: "BTCUSD",
          venue: "binance",
          venue_symbol: "BTCUSDT",
          downloads: [
            { interval: "1m", months: ["2025-01"], bar_count: 5, first_ts: null, last_ts: null },
            { interval: "1h" },
          ],
        }),
      ),
    );

    const cov = await dataApi.getCoverage("BTCUSD");
    expect(cov.downloads).toHaveLength(2);
    expect(cov.downloads[0]?.months).toEqual(["2025-01"]);
    expect(cov.downloads[1]?.months).toEqual([]);
  });
});
