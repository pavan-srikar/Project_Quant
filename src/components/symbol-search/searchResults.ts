import type { BinanceSearchResult } from "../../services/market-data/binance.ts";
import { inferMarket } from "../../services/market-data/binance/symbolMapping.ts";
import type { Symbol as TradingSymbol } from "../../services/schemas.ts";

/** Local loaded crypto symbols first, then all fetched Binance tickers, deduped by symbol. */
export function buildCombinedResults(
  symbols: TradingSymbol[],
  tickers: BinanceSearchResult[],
): BinanceSearchResult[] {
  // The search modal is Binance-backed and crypto-only; never fabricate a
  // Binance pair for a forex/futures/equity catalog symbol.
  const cryptoOnly = symbols.filter((s) => (s.category ?? "CRYPTO").toUpperCase() === "CRYPTO");

  const localResults: BinanceSearchResult[] = cryptoOnly.map((s) => {
    const baseAsset = s.name.replace(/USD[T]?$/, "");
    const matchedTicker =
      tickers.find((t) => t.symbol === s.name) ??
      tickers.find((t) => t.baseAsset === baseAsset);
    return {
      symbol: s.name,
      binancePair: `${baseAsset}USDT`,
      baseAsset,
      displayName: s.displayName || baseAsset,
      price: matchedTicker?.price ?? 0,
      change24h: matchedTicker?.change24h ?? 0,
      volume24h: matchedTicker?.volume24h ?? 1000000,
      tickSize: s.tickSize,
      category: s.category ?? "CRYPTO",
      market: s.market ?? inferMarket(s.name),
    };
  });

  const seen = new Set<string>();
  const combined: BinanceSearchResult[] = [];
  for (const item of localResults) {
    if (!seen.has(item.symbol)) {
      seen.add(item.symbol);
      combined.push(item);
    }
  }
  for (const item of tickers) {
    if (!seen.has(item.symbol)) {
      seen.add(item.symbol);
      combined.push({ ...item, market: item.market ?? inferMarket(item.symbol) });
    }
  }
  return combined;
}

const RESULT_LIMIT = 80;

/** Category filter + case-insensitive query over symbol/baseAsset/displayName. */
export function filterSearchResults(
  combined: BinanceSearchResult[],
  query: string,
  category: string,
  watchlistSymbols: string[],
): BinanceSearchResult[] {
  let results = combined;

  if (category === "watchlist") {
    results = results.filter((r) => watchlistSymbols.includes(r.symbol));
  } else if (category === "crypto") {
    results = results.filter((r) => (r.category ?? "CRYPTO").toUpperCase() === "CRYPTO");
  }

  const q = query.trim().toUpperCase();
  if (!q) return results.slice(0, RESULT_LIMIT);

  return results
    .filter(
      (r) =>
        r.symbol.toUpperCase().includes(q) ||
        r.baseAsset.toUpperCase().includes(q) ||
        r.displayName.toUpperCase().includes(q),
    )
    .slice(0, RESULT_LIMIT);
}
