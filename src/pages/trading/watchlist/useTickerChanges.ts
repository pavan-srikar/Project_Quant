import { useState, useEffect } from "react";
import {
  getBinanceTickers,
  getCachedTickers,
  onTickersUpdated,
} from "../../../services/demo/binance.ts";

function buildChangeMap(
  tickers: Array<{ symbol: string; binancePair: string; baseAsset: string; change24h: number }>,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const t of tickers) {
    map[t.symbol] = t.change24h;
    map[t.binancePair] = t.change24h;
    map[t.baseAsset] = t.change24h;
  }
  return map;
}

export function useTickerChanges() {
  const [tickerChanges, setTickerChanges] = useState<Record<string, number>>(() =>
    buildChangeMap(getCachedTickers()),
  );

  useEffect(() => {
    let cancelled = false;
    const applyTickers = (res: ReturnType<typeof getCachedTickers>) => {
      if (cancelled) return;
      const map = buildChangeMap(res);
      setTickerChanges((prev) => ({ ...prev, ...map }));
    };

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
  }, []);

  return tickerChanges;
}
