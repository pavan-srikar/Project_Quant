import { describe, expect, it, vi, beforeEach } from "vitest";
import { multiAssetApi } from "../services/api/multiAssetClient.ts";
import { researchApi } from "../services/api/backtestClient.ts";

describe("Phase 7 Multi-Asset & MT5 Client", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("requests sessions, Alpaca feed policy check, MT5 connect/sync & aligned frontier", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/multi-asset/sessions")) {
        return new Response(
          JSON.stringify({
            utc_now: "2025-01-06T15:00:00+00:00",
            ny_now: "2025-01-06T10:00:00-05:00",
            markets: {
              equities: { timezone: "America/New_York", session: "09:30-16:00", open: true, annualization_days: 252 },
              forex: { timezone: "America/New_York", session: "Sun-Fri 17:00 ET", open: true, annualization_days: 260 },
              crypto: { timezone: "UTC", session: "24/7", open: true, annualization_days: 365 },
            },
            alpaca_feeds: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/multi-asset/alpaca/feed-check")) {
        return new Response(
          JSON.stringify({ feed: "iex", tier_required: "free", auctions_included: false, permitted: true, reason: "ok" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/multi-asset/mt5/connect")) {
        return new Response(
          JSON.stringify({
            credential_id: "cred-mt5-1",
            venue: "mt5",
            health: { connected: true, trade_allowed: true, build: 4620 },
            account: { login: 1001, currency: "USD", balance: 10000, equity: 10000, leverage: 30 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ run_id: "ef-1", job_type: "efficient_frontier", status: "queued" }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const sessions = await multiAssetApi.getSessions();
    expect(sessions.markets.equities.annualization_days).toBe(252);
    expect(sessions.markets.forex.annualization_days).toBe(260);

    const feed = await multiAssetApi.checkAlpacaFeed("iex", false);
    expect(feed.permitted).toBe(true);
    expect(feed.auctions_included).toBe(false);

    const mt5 = await multiAssetApi.connectMt5({
      label: "Win-MT5",
      base_url: "http://127.0.0.1:9001",
      token: "tok-12345",
    });
    expect(mt5.credential_id).toBe("cred-mt5-1");

    const ef = await researchApi.submitEfficientFrontier({
      symbols: ["BTCUSD", "NVDA"],
      start: "2025-01-01T00:00:00Z",
      end: "2025-01-31T23:59:00Z",
      alignment: "intersection",
      seed: 42,
    });
    expect(ef.status).toBe("queued");
    const lastCall = fetchMock.mock.calls.at(-1);
    expect(String(lastCall?.[0])).toContain("/api/research/efficient-frontier");
    expect(JSON.parse(String((lastCall?.[1] as RequestInit).body)).alignment).toBe("intersection");
  });
});
