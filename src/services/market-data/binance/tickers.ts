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

const TICKERS_CACHE_KEY = "pq_binance_tickers_v2";
const TICKERS_CACHE_TTL_MS = 5 * 60_000;

function readSavedTickers(): BinanceSearchResult[] | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(TICKERS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; rows?: BinanceSearchResult[] };
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    if (typeof parsed.at === "number" && Date.now() - parsed.at < TICKERS_CACHE_TTL_MS) {
      return parsed.rows;
    }
  } catch {
    /* ignore */
  }
  return null;
}

const initialSaved = readSavedTickers();
let _cachedTickers: BinanceSearchResult[] =
  initialSaved ??
  Object.entries(CRYPTO_NAMES).map(([base, name]) => {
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
let _lastFetchTime = initialSaved ? Date.now() : 0;
let _inflightTickers: Promise<BinanceSearchResult[]> | null = null;
let _lastSavedPricesJson = "";
let _lastSavedChangesJson = "";
let _lastSavedRowsJson = "";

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

async function fetchSpotTickersFast(): Promise<RawTickerRow[]> {
  return Promise.any(
    ["https://api.binance.com", "https://api1.binance.com", "https://api2.binance.com"].map((h) =>
      fetchTickerRows(`${h}/api/v3/ticker/24hr`),
    ),
  );
}

export async function getBinanceTickers(): Promise<BinanceSearchResult[]> {
  const now = Date.now();
  // Cache for 60 seconds
  if (
    _cachedTickers.length > 0 &&
    now - _lastFetchTime < 60_000 &&
    _cachedTickers[0]?.price &&
    _cachedTickers[0].price > 0
  ) {
    return _cachedTickers;
  }
  if (_inflightTickers) return _inflightTickers;

  _inflightTickers = (async () => {
    const [spot, futures] = await Promise.allSettled([
      fetchSpotTickersFast(),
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
      _lastFetchTime = Date.now();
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
        const pricesJson = JSON.stringify(Object.fromEntries(_priceMap));
        if (pricesJson !== _lastSavedPricesJson) {
          localStorage.setItem(LAST_PRICES_KEY, pricesJson);
          _lastSavedPricesJson = pricesJson;
        }
        const changesJson = JSON.stringify(Object.fromEntries(_changeMap));
        if (changesJson !== _lastSavedChangesJson) {
          localStorage.setItem(LAST_CHANGES_KEY, changesJson);
          _lastSavedChangesJson = changesJson;
        }
        const topRows = sorted.slice(0, 1500);
        const rowsJson = JSON.stringify(topRows);
        if (rowsJson !== _lastSavedRowsJson) {
          localStorage.setItem(
            TICKERS_CACHE_KEY,
            JSON.stringify({ at: Date.now(), rows: topRows }),
          );
          _lastSavedRowsJson = rowsJson;
        }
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
  })().finally(() => {
    _inflightTickers = null;
  });

  return _inflightTickers;
}

if (import.meta.env.MODE !== "test" && typeof window !== "undefined") {
  setTimeout(() => void getBinanceTickers(), 1500);
}
