import { useState, useEffect } from "react";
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

function seedMissingTicks(
  rows: ReturnType<typeof getCachedTickers>,
  watchNames: string[] = [],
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
  for (const sym of watchNames) {
    const cur = ticks[sym];
    if (cur && now - cur.timestamp <= 60_000) continue;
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
}

export function useTickerChanges(watchNames: string[] = []) {
  const [tickerChanges, setTickerChanges] = useState<Record<string, number>>(() =>
    buildChangeIndex(getCachedTickers()),
  );
  const watchKey = watchNames.join(",");

  useEffect(() => {
    let cancelled = false;
    const names = watchKey ? watchKey.split(",") : [];
    const applyTickers = (res: ReturnType<typeof getCachedTickers>) => {
      if (cancelled) return;
      seedMissingTicks(res, names);
      const map = buildChangeIndex(res);
      setTickerChanges((prev) => ({ ...prev, ...map }));
    };

    const cached = getCachedTickers();
    seedMissingTicks(cached, names);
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
