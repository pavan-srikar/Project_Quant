import {
  type BinanceSearchResult,
  type RawTickerRow,
  CRYPTO_NAMES,
  buildChangeIndex,
  inferMarket,
  mapFuturesTickers,
  mapSpotTickers,
  symbolToBinancePair,
} from "./symbolMapping.ts";
import {
  _savedPrices,
  _savedChanges,
  _priceMap,
  _changeMap,
  saveKnownPrice,
  LAST_PRICES_KEY,
  LAST_CHANGES_KEY,
} from "./priceStorage.ts";

export type TickerListener = (tickers: BinanceSearchResult[]) => void;
const _tickerListeners: TickerListener[] = [];

export function onTickersUpdated(cb: TickerListener): () => void {
  _tickerListeners.push(cb);
  if (_cachedTickers.length > 0 && _cachedTickers[0]?.price && _cachedTickers[0].price > 0) {
    cb(_cachedTickers);
  }
  return () => {
    const idx = _tickerListeners.indexOf(cb);
    if (idx !== -1) _tickerListeners.splice(idx, 1);
  };
}

let _cachedTickers: BinanceSearchResult[] = Object.entries(CRYPTO_NAMES).map(([base, name]) => {
  const symbol = `${base}USD`;
  const saved = _savedPrices[symbol] ?? 0;
  const savedChange = _savedChanges[symbol] ?? _savedChanges[`${base}USDT`] ?? 0;
  return {
    symbol,
    binancePair: `${base}USDT`,
    baseAsset: base,
    displayName: name,
    price: saved,
    change24h: savedChange,
    volume24h: 1000000,
    tickSize: base === "DOGE" ? 0.0001 : base === "SHIB" || base === "PEPE" ? 0.00000001 : 0.01,
    market: "spot",
  };
});
let _lastFetchTime = 0;

export function getCachedTickers(): BinanceSearchResult[] {
  return _cachedTickers;
}

export async function fetchSinglePrice(symbol: string): Promise<number> {
  const existing = _priceMap.get(symbol);
  if (existing && existing > 0) return existing;
  const pair = symbolToBinancePair(symbol);
  const host =
    inferMarket(symbol) === "futures"
      ? `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${pair}`
      : `https://api.binance.com/api/v3/ticker/price?symbol=${pair}`;
  try {
    const res = await fetch(host);
    if (!res.ok) return 0;
    const data = (await res.json()) as { symbol: string; price: string };
    const price = parseFloat(data.price) || 0;
    if (price > 0) {
      saveKnownPrice(symbol, price);
      return price;
    }
  } catch {
    /* safe */
  }
  return 0;
}

async function fetchTickerRows(url: string): Promise<RawTickerRow[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Binance API error: ${res.status}`);
    const data: unknown = await res.json();
    if (!Array.isArray(data)) throw new Error("Unexpected Binance ticker payload");
    return data as RawTickerRow[];
  } finally {
    clearTimeout(timer);
  }
}

export async function getBinanceTickers(): Promise<BinanceSearchResult[]> {
  const now = Date.now();
  // Cache for 30 seconds
  if (
    _cachedTickers.length > 0 &&
    now - _lastFetchTime < 30_000 &&
    _cachedTickers[0]?.price &&
    _cachedTickers[0].price > 0
  ) {
    return _cachedTickers;
  }

  const [spot, futures] = await Promise.allSettled([
    fetchTickerRows("https://api.binance.com/api/v3/ticker/24hr"),
    fetchTickerRows("https://fapi.binance.com/fapi/v1/ticker/24hr"),
  ]);

  if (spot.status === "rejected" && futures.status === "rejected") {
    console.warn("Could not fetch 24hr tickers from Binance (spot + futures), keeping cache");
    return _cachedTickers;
  }

  // A failed venue keeps its previously cached rows; the surviving venue replaces its own.
  const previous = _cachedTickers;
  const spotRows =
    spot.status === "fulfilled"
      ? mapSpotTickers(spot.value)
      : previous.filter((t) => (t.market ?? "spot") === "spot");
  const futuresRows =
    futures.status === "fulfilled"
      ? mapFuturesTickers(futures.value)
      : previous.filter((t) => t.market === "futures");

  const combined = [...spotRows, ...futuresRows];

  if (combined.length > 0) {
    const sorted = combined.sort((a, b) => b.volume24h - a.volume24h);
    _cachedTickers = sorted;
    _lastFetchTime = now;
    for (const item of sorted) {
      if (item.price > 0) {
        _priceMap.set(item.symbol, item.price);
      }
    }
    const changes = buildChangeIndex(sorted);
    for (const [key, value] of Object.entries(changes)) {
      _changeMap.set(key, value);
    }
    try {
      const obj = Object.fromEntries(_priceMap);
      localStorage.setItem(LAST_PRICES_KEY, JSON.stringify(obj));
      const changeObj = Object.fromEntries(_changeMap);
      localStorage.setItem(LAST_CHANGES_KEY, JSON.stringify(changeObj));
    } catch {
      /* ignore */
    }

    // Notify all feed listeners immediately
    for (const listener of _tickerListeners) {
      try {
        listener(sorted);
      } catch {
        /* safe */
      }
    }

    return _cachedTickers;
  }

  console.warn("Could not fetch 24hr tickers from Binance (spot + futures), falling back");
  return _cachedTickers;
}

// Eagerly prefetch in background so live prices and full list of pairs are ready immediately
void getBinanceTickers();
