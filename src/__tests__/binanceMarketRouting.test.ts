import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchBinanceKlinesBatch, fetchBinanceKlinesRaw } from "../services/market-data/binanceClient.ts";

const ROW = [1700000000000, "1", "2", "0.5", "1.5", "100", 1700000059999, "150", 10, "60", "90", "0"];

function stubFetch(rows: unknown[] = [ROW]) {
  const mock = vi.fn(async (_url: string) => ({ ok: true, json: async () => rows }) as any);
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function urls(mock: ReturnType<typeof stubFetch>): string[] {
  return mock.mock.calls.map((c) => String(c[0]));
}

describe("Binance klines market routing", () => {
  it("sends spot pairs to /api/v3/klines across spot mirrors", async () => {
    const mock = stubFetch();
    const candles = await fetchBinanceKlinesRaw("BTCUSDT", "1m", 10, undefined, "spot");

    expect(candles).toHaveLength(1);
    expect(candles[0]).toMatchObject({ time: 1700000000, open: 1, close: 1.5, volume: 100 });
    const called = urls(mock);
    expect(called.every((u) => u.includes("/api/v3/klines"))).toBe(true);
    expect(called.some((u) => u.includes("fapi.binance.com"))).toBe(false);
  });

  it("sends futures pairs to fapi /fapi/v1/klines", async () => {
    const mock = stubFetch();
    await fetchBinanceKlinesRaw("AGTUSDT", "1m", 10, undefined, "futures");

    const called = urls(mock);
    expect(called).toHaveLength(1);
    expect(called[0]).toContain("https://fapi.binance.com/fapi/v1/klines");
    expect(called[0]).toContain("symbol=AGTUSDT");
  });

  it("derives the market from the app symbol in the batch loader", async () => {
    const mock = stubFetch();
    await fetchBinanceKlinesBatch("AGTUSDT", "1m", 10);
    expect(urls(mock).some((u) => u.includes("/fapi/v1/klines"))).toBe(true);

    mock.mockClear();
    await fetchBinanceKlinesBatch("BTCUSD", "1m", 10);
    const spotUrls = urls(mock);
    expect(spotUrls.some((u) => u.includes("/api/v3/klines"))).toBe(true);
    expect(spotUrls.some((u) => u.includes("fapi.binance.com"))).toBe(false);
  });

  it("merges spot and futures 24h tickers and prices futures symbols from fapi", async () => {
    const mock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("fapi") && u.includes("/ticker/24hr")) {
        return {
          ok: true,
          json: async () => [
            { symbol: "AGTUSDT", lastPrice: "0.0387", priceChangePercent: "-1.5", quoteVolume: "2734" },
            { symbol: "BTCUSDT", lastPrice: "60000", priceChangePercent: "9.9", quoteVolume: "950000" },
          ],
        } as any;
      }
      if (u.includes("/ticker/24hr")) {
        return {
          ok: true,
          json: async () => [
            { symbol: "BTCUSDT", lastPrice: "60000", priceChangePercent: "1.2", quoteVolume: "900000" },
          ],
        } as any;
      }
      return { ok: true, json: async () => ({ price: "1.23" }) } as any;
    });
    vi.stubGlobal("fetch", mock);
    vi.resetModules();

    const { fetchSinglePrice, getBinanceTickers } = await import(
      "../services/market-data/binance/tickers.ts"
    );
    const { getKnownChange24h } = await import(
      "../services/market-data/binance/priceStorage.ts"
    );
    const tickers = await getBinanceTickers();

    expect(tickers.find((t) => t.symbol === "BTCUSD")?.market).toBe("spot");
    expect(tickers.find((t) => t.symbol === "AGTUSDT")?.market).toBe("futures");
    // Spot alias must not clobber the futures symbol's own 24h change.
    expect(getKnownChange24h("BTCUSD")).toBe(1.2);
    expect(getKnownChange24h("BTCUSDT")).toBe(9.9);
    expect(getKnownChange24h("BTC")).toBe(1.2);

    const price = await fetchSinglePrice("ZZZUSDT");
    expect(price).toBe(1.23);
    const called = mock.mock.calls.map((c) => String(c[0]));
    expect(called).toContain("https://fapi.binance.com/fapi/v1/ticker/price?symbol=ZZZUSDT");

    // A failed venue must keep its previously cached rows instead of wiping them.
    mock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("fapi") && u.includes("/ticker/24hr")) {
        return { ok: false, status: 503, json: async () => ({}) } as any;
      }
      return {
        ok: true,
        json: async () => [
          { symbol: "BTCUSDT", lastPrice: "60000", priceChangePercent: "1.2", quoteVolume: "900000" },
        ],
      } as any;
    });
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 31_000);
    const second = await getBinanceTickers();
    vi.useRealTimers();

    expect(second.find((t) => t.symbol === "AGTUSDT")?.market).toBe("futures");
    expect(second.find((t) => t.symbol === "BTCUSD")?.market).toBe("spot");
  });
});
