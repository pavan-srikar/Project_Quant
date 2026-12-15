import { useState, useEffect } from "react";
import {
  getBinanceTickers,
  getCachedTickers,
  onTickersUpdated,
} from "../../../services/market-data/binance.ts";
import { buildChangeIndex } from "../../../services/market-data/binance/symbolMapping.ts";

export function useTickerChanges() {
  const [tickerChanges, setTickerChanges] = useState<Record<string, number>>(() =>
    buildChangeIndex(getCachedTickers()),
  );

  useEffect(() => {
    let cancelled = false;
    const applyTickers = (res: ReturnType<typeof getCachedTickers>) => {
      if (cancelled) return;
      const map = buildChangeIndex(res);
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
