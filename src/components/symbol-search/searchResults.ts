import type { BinanceSearchResult } from "../../services/market-data/binance.ts";
import { inferMarket } from "../../services/market-data/binance/symbolMapping.ts";
import type { Symbol as TradingSymbol } from "../../services/schemas.ts";
import type { SearchCategory } from "./types.ts";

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
const MULTI_ASSET_ALL_CAP = 30;

export type SearchResultItem = BinanceSearchResult & { isRemote?: boolean };

function normalizeSearchText(value: string): string {
  return value.toUpperCase().replace(/[\s/=-]+/g, "");
}

function matchesSearchQuery(item: SearchResultItem, q: string, normQ: string, tokens: string[]): boolean {
  const sym = item.symbol.toUpperCase();
  const base = item.baseAsset.toUpperCase();
  const name = item.displayName.toUpperCase();
  if (sym.includes(q) || base.includes(q) || name.includes(q)) return true;
  if (
    normQ &&
    (normalizeSearchText(sym).includes(normQ) ||
      normalizeSearchText(base).includes(normQ) ||
      normalizeSearchText(name).includes(normQ))
  ) {
    return true;
  }
  if (tokens.length > 1) {
    const haystack = `${sym} ${base} ${name}`;
    return tokens.every((tok) => haystack.includes(tok));
  }
  return false;
}

/** Build search rows for non-crypto instruments + Yahoo/MT5/Alpaca remote matches without fabricating Binance pairs. */
export function buildMultiAssetResults(
  symbols: TradingSymbol[],
  remote: Array<{
    symbol: string;
    displayName: string;
    exchange: string;
    assetClass: "equities" | "forex" | "cfd";
    venue: "alpaca_stocks" | "yahoo" | "mt5";
    tickSize: number;
  }>,
): SearchResultItem[] {
  const seen = new Set<string>();
  const out: SearchResultItem[] = [];
  for (const s of symbols) {
    const cat = (s.category ?? "CRYPTO").toUpperCase();
    if (cat === "CRYPTO" || seen.has(s.name)) continue;
    seen.add(s.name);
    out.push({
      symbol: s.name,
      binancePair: "",
      baseAsset: s.name.split(".")[0] ?? s.name,
      displayName: s.displayName || s.name,
      price: 0,
      change24h: 0,
      volume24h: 0,
      tickSize: s.tickSize,
      category: cat,
      market: s.market ?? (cat === "FOREX" ? "forex" : "equities"),
      venue: s.venue,
    });
  }
  for (const r of remote) {
    if (seen.has(r.symbol)) continue;
    seen.add(r.symbol);
    out.push({
      symbol: r.symbol,
      binancePair: "",
      baseAsset: r.symbol.split(".")[0]?.replace(/=X$/, "") ?? r.symbol,
      displayName: r.displayName,
      price: 0,
      change24h: 0,
      volume24h: 0,
      tickSize: r.tickSize,
      category: r.assetClass === "forex" ? "FOREX" : r.assetClass === "cfd" ? "FUTURES" : "EQUITIES",
      market: r.assetClass,
      venue: r.venue,
      exchange: r.exchange,
      isRemote: true,
    });
  }
  return out;
}

/** Return the remote multi-asset query string, or "" for crypto/watchlist tabs or <2-char queries. */
export function resolveRemoteSearchQuery(query: string, category: SearchCategory): string {
  if (category !== "all" && category !== "equities" && category !== "forex") return "";
  const raw = query.trim();
  if (raw.length >= 2) return raw;
  if (category === "equities") return "RELIANCE";
  if (category === "forex") return "EURUSD";
  return "";
}

/** Category filter + normalized/multi-token query over symbol/baseAsset/displayName + remote Yahoo matches. */
export function filterSearchResults(
  combined: SearchResultItem[],
  query: string,
  category: string,
  watchlistSymbols: string[],
  remoteQueryMatched = true,
): SearchResultItem[] {
  let results = combined;

  if (category === "watchlist") {
    results = results.filter((r) => watchlistSymbols.includes(r.symbol));
  } else if (category === "crypto") {
    results = results.filter((r) => (r.category ?? "CRYPTO").toUpperCase() === "CRYPTO");
  } else if (category === "equities") {
    results = results.filter(
      (r) => (r.category ?? "").toUpperCase() === "EQUITIES" || r.symbol.startsWith("^"),
    );
  } else if (category === "forex") {
    results = results.filter((r) => (r.category ?? "").toUpperCase() === "FOREX");
  }

  const q = query.trim().toUpperCase();
  if (!q) return results.slice(0, RESULT_LIMIT);

  const normQ = normalizeSearchText(q);
  const tokens = q.split(/\s+/).filter(Boolean);
  const matched = results.filter(
    (r) => (remoteQueryMatched && r.isRemote) || matchesSearchQuery(r, q, normQ, tokens),
  );

  if (category === "all") {
    const remoteRows = matched.filter((r) => r.isRemote).slice(0, MULTI_ASSET_ALL_CAP);
    if (remoteRows.length > 0) {
      const localRows = matched.filter((r) => !r.isRemote).slice(0, RESULT_LIMIT - remoteRows.length);
      return [...localRows, ...remoteRows].slice(0, RESULT_LIMIT);
    }
  }
  return matched.slice(0, RESULT_LIMIT);
}
