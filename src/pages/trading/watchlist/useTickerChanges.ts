import { useState, useEffect } from "react";
import { multiAssetApi } from "../../../services/api/multiAssetClient.ts";
import {
  fetchSinglePrice,
  getBinanceTickers,
  getCachedTickers,
  getKnownPrice,
  onTickersUpdated,
} from "../../../services/market-data/binance.ts";
import { buildChangeIndex } from "../../../services/market-data/binance/symbolMapping.ts";
import { useTradingStore } from "../../../services/store.tsx";

const inflightPriceFetches = new Set<string>();
const lastMultiAssetFetchAt = new Map<string, number>();

const FX_PAIR_RE = /^(?:EUR|USD|GBP|JPY|CHF|AUD|NZD|CAD|INR|SGD|CNH){2}$/;

function isLikelyCryptoSymbol(sym: string, rowSymbols: Set<string>): boolean {
  const u = sym.toUpperCase();
  if (rowSymbols.has(u)) return true;
  if (/[.=^]/.test(u) || FX_PAIR_RE.test(u)) return false;
  return u.endsWith("USDT") || u.endsWith("USD") || u.endsWith("BTC") || u.endsWith("ETH");
}

function seedMissingTicks(
  rows: ReturnType<typeof getCachedTickers>,
  watchNames: string[] = [],
  onMultiAssetChanges?: (changes: Record<string, number>) => void,
) {
  const { ticks, updateTick } = useTradingStore.getState();
  const now = Date.now();
  const exactSymbols = new Set<string>();
  for (const row of rows) {
    exactSymbols.add(row.symbol);
    if (row.price <= 0) continue;
    const cur = ticks[row.symbol];
    if (!cur || now - cur.timestamp > 15_000) {
      updateTick(row.symbol, row.price, row.price, now);
    }
  }
  for (const row of rows) {
    if (row.price <= 0 || !row.binancePair || exactSymbols.has(row.binancePair)) continue;
    const cur = ticks[row.binancePair];
    if (!cur || now - cur.timestamp > 15_000) {
      updateTick(row.binancePair, row.price, row.price, now);
    }
  }

  const nonCryptoNeedQuote: string[] = [];
  for (const sym of watchNames) {
    const cur = ticks[sym];
    if (cur && now - cur.timestamp <= 60_000) continue;
    if (!isLikelyCryptoSymbol(sym, exactSymbols)) {
      const prevAt = lastMultiAssetFetchAt.get(sym) ?? 0;
      if (now - prevAt >= 55_000 && !inflightPriceFetches.has(sym)) {
        nonCryptoNeedQuote.push(sym);
      }
      continue;
    }
    const known = getKnownPrice(sym);
    if (known && known > 0 && !cur) {
      updateTick(sym, known, known, now);
      continue;
    }
    if (!inflightPriceFetches.has(sym)) {
      inflightPriceFetches.add(sym);
      void fetchSinglePrice(sym)
        .then((p) => {
          const store = useTradingStore.getState();
          const latest = store.ticks[sym];
          if (p > 0 && (!latest || Date.now() - latest.timestamp > 15_000)) {
            store.updateTick(sym, p, p, Date.now());
          }
        })
        .finally(() => {
          inflightPriceFetches.delete(sym);
        });
    }
  }

  if (nonCryptoNeedQuote.length > 0) {
    for (const sym of nonCryptoNeedQuote) {
      inflightPriceFetches.add(sym);
      lastMultiAssetFetchAt.set(sym, now);
    }
    void multiAssetApi
      .getQuotes(nonCryptoNeedQuote)
      .then(({ quotes }) => {
        const store = useTradingStore.getState();
        const chgMap: Record<string, number> = {};
        const ts = Date.now();
        for (const [sym, q] of Object.entries(quotes || {})) {
          if (q.price > 0) store.updateTick(sym, q.bid || q.price, q.ask || q.price, ts);
          if (Number.isFinite(q.change24h)) chgMap[sym] = q.change24h;
        }
        if (Object.keys(chgMap).length > 0) onMultiAssetChanges?.(chgMap);
      })
      .catch(() => {})
      .finally(() => {
        for (const sym of nonCryptoNeedQuote) inflightPriceFetches.delete(sym);
      });
  }
}

export function useTickerChanges(watchNames: string[] = []) {
  const [tickerChanges, setTickerChanges] = useState<Record<string, number>>(() =>
    buildChangeIndex(getCachedTickers()),
  );
  const watchKey = watchNames.join(",");

  useEffect(() => {
    let cancelled = false;
    const names = watchKey ? watchKey.split(",") : [];
    const mergeChanges = (map: Record<string, number>) => {
      if (!cancelled) setTickerChanges((prev) => ({ ...prev, ...map }));
    };
    const applyTickers = (res: ReturnType<typeof getCachedTickers>) => {
      if (cancelled) return;
      seedMissingTicks(res, names, mergeChanges);
      mergeChanges(buildChangeIndex(res));
    };

    const cached = getCachedTickers();
    seedMissingTicks(cached, names, mergeChanges);
    getBinanceTickers().then(applyTickers).catch(() => {});
    const unsub = onTickersUpdated(applyTickers);
    const interval = setInterval(() => {
      getBinanceTickers().then(applyTickers).catch(() => {});
    }, 15000);

    return () => {
      cancelled = true;
      unsub();
      clearInterval(interval);
    };
  }, [watchKey]);

  return tickerChanges;
}
