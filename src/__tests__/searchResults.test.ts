import { describe, expect, it } from "vitest";
import {
  buildCombinedResults,
  filterSearchResults,
} from "../components/symbol-search/searchResults.ts";
import type { BinanceSearchResult } from "../services/market-data/binance.ts";
import type { Symbol as TradingSymbol } from "../services/schemas.ts";

function ticker(
  symbol: string,
  baseAsset: string,
  displayName = baseAsset,
  market?: "spot" | "futures",
): BinanceSearchResult {
  return {
    symbol,
    binancePair: symbol,
    baseAsset,
    displayName,
    price: 1,
    change24h: 0,
    volume24h: 1000,
    tickSize: 0.01,
    market,
  };
}

function localSymbol(name: string, displayName: string, category = "CRYPTO"): TradingSymbol {
  return {
    id: name,
    name,
    displayName,
    category,
    contractSize: 1,
    tickSize: 0.01,
    tickValue: 0.01,
    marginPercent: 1,
    maxLeverage: 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
  } as TradingSymbol;
}

describe("buildCombinedResults", () => {
  it("puts local symbols first and dedupes tickers by symbol", () => {
    const combined = buildCombinedResults(
      [localSymbol("BTCUSD", "Bitcoin"), localSymbol("ETHUSD", "Ethereum")],
      [ticker("BTCUSDT", "BTC"), ticker("BTCUSD", "BTC"), ticker("SOLUSDT", "SOL")],
    );

    expect(combined.map((r) => r.symbol)).toEqual(["BTCUSD", "ETHUSD", "BTCUSDT", "SOLUSDT"]);
  });

  it("derives the base asset and borrows the ticker price for a local symbol", () => {
    const combined = buildCombinedResults(
      [localSymbol("BTCUSD", "Bitcoin")],
      [ticker("BTCUSDT", "BTC")],
    );

    expect(combined[0]).toMatchObject({
      symbol: "BTCUSD",
      baseAsset: "BTC",
      binancePair: "BTCUSDT",
      displayName: "Bitcoin",
      price: 1,
    });
  });

  it("keeps a zero price when no ticker matches", () => {
    const combined = buildCombinedResults([localSymbol("NEWUSD", "New Coin")], []);
    expect(combined[0]!.price).toBe(0);
    expect(combined[0]!.volume24h).toBe(1000000);
  });

  it("excludes non-crypto catalog symbols instead of fabricating a Binance pair", () => {
    const combined = buildCombinedResults(
      [localSymbol("BTCUSD", "Bitcoin"), localSymbol("EURUSD", "Euro", "FOREX")],
      [],
    );
    expect(combined.map((r) => r.symbol)).toEqual(["BTCUSD"]);
  });

  it("keeps spot and futures rows distinct and tagged with their market", () => {
    const combined = buildCombinedResults(
      [localSymbol("BTCUSD", "Bitcoin")],
      [ticker("BGBUSDT", "BGB", "Bitget Token", "futures")],
    );

    expect(combined.map((r) => [r.symbol, r.market])).toEqual([
      ["BTCUSD", "spot"],
      ["BGBUSDT", "futures"],
    ]);
  });

  it("borrows the exact-symbol ticker for a local row, not a same-base futures row", () => {
    const combined = buildCombinedResults(
      [localSymbol("BTCUSD", "Bitcoin")],
      [
        { ...ticker("BTCUSDT", "BTC", "Bitcoin", "futures"), price: 999 },
        { ...ticker("BTCUSD", "BTC", "Bitcoin", "spot"), price: 100 },
      ],
    );

    expect(combined.find((r) => r.symbol === "BTCUSD")?.price).toBe(100);
    expect(combined.find((r) => r.symbol === "BTCUSDT")?.price).toBe(999);
  });
});

describe("filterSearchResults", () => {
  const combined = [
    ticker("BTCUSD", "BTC", "Bitcoin"),
    ticker("ETHUSDT", "ETH", "Ethereum"),
    ticker("SOLUSDT", "SOL", "Solana"),
  ];

  it("matches symbol, base asset, or display name case-insensitively", () => {
    expect(filterSearchResults(combined, "btc", "all", []).map((r) => r.symbol)).toEqual(["BTCUSD"]);
    expect(filterSearchResults(combined, "eth", "all", []).map((r) => r.symbol)).toEqual(["ETHUSDT"]);
    expect(filterSearchResults(combined, "solan", "all", []).map((r) => r.symbol)).toEqual(["SOLUSDT"]);
  });

  it("filters to the active watchlist when the category is watchlist", () => {
    const out = filterSearchResults(combined, "", "watchlist", ["ETHUSDT"]);
    expect(out.map((r) => r.symbol)).toEqual(["ETHUSDT"]);
  });

  it("drops non-crypto rows when the category is crypto", () => {
    const mixed = [...combined, { ...ticker("EURUSD", "EUR", "Euro"), category: "FOREX" }];
    const out = filterSearchResults(mixed, "", "crypto", []);
    expect(out.map((r) => r.symbol)).not.toContain("EURUSD");
    expect(out.map((r) => r.symbol)).toContain("BTCUSD");
  });

  it("keeps futures rows in the crypto category", () => {
    const mixed = [ticker("AGTUSDT", "AGT", "Alaya", "futures")];
    expect(filterSearchResults(mixed, "agt", "crypto", []).map((r) => r.symbol)).toEqual(["AGTUSDT"]);
  });

  it("caps results at 80 for empty and matching queries", () => {
    const many = Array.from({ length: 120 }, (_, i) => ticker(`COIN${i}USD`, `C${i}`));
    expect(filterSearchResults(many, "", "all", [])).toHaveLength(80);
    expect(filterSearchResults(many, "COIN", "all", [])).toHaveLength(80);
  });

  it("returns an empty list when the watchlist category has no matches", () => {
    expect(filterSearchResults(combined, "btc", "watchlist", ["ETHUSDT"])).toEqual([]);
  });
});
