import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { MarketDataCandlesPayload } from "../api/marketDataTypes";
import type { Candle, Symbol } from "../schemas";
import { useFeedStatusStore } from "../stores/feedStatusStore";
import { queryKeys } from "./keys";

export function useSymbols() {
  return useQuery<Symbol[]>({
    queryKey: queryKeys.market.symbols,
    queryFn: () => api.getSymbols(),
    staleTime: 5 * 60_000, // 5min
  });
}

export function useCandles(
  symbol: string,
  timeframe: string,
  limit?: number,
  targetTimeSec?: number,
) {
  const alpacaFeedMode = useFeedStatusStore((s) => s.alpacaFeedMode);
  return useQuery<MarketDataCandlesPayload, Error, Candle[]>({
    // Include targetTimeSec and alpacaFeedMode cleanly in the query key.
    queryKey: [
      ...queryKeys.market.candles(symbol, timeframe),
      limit ?? "auto",
      targetTimeSec ?? 0,
      alpacaFeedMode,
    ],
    queryFn: () =>
      api.getCandlesWithMeta(
        symbol,
        timeframe,
        limit,
        undefined,
        targetTimeSec,
      ) as unknown as Promise<MarketDataCandlesPayload>,
    // Extract just the candles array for consumers — raw payload (with isPartial)
    // is still accessible via query.state.data inside refetchInterval below.
    select: (data) => data.candles,
    staleTime: 30_000,
    gcTime: 90_000,
    // Keep previously-fetched candles visible while a new depth query (different
    // limit in the key) is in-flight for the EXACT same symbol & timeframe.
    // When switching symbols, placeholderData should be undefined so old symbol
    // data does not persist.
    placeholderData: (prev, prevQuery) => {
      const prevKey = prevQuery?.queryKey;
      if (
        prevKey &&
        prevKey[1] === symbol &&
        prevKey[2] === timeframe &&
        prevKey[5] === alpacaFeedMode
      ) {
        return prev;
      }
      return undefined;
    },
    // When the server signals the response is partial (backfill queued), poll
    // at 3 s until data fills in. Otherwise use the 5-min safety-net cadence.
    refetchInterval: (query) => (query.state.data?.metadata?.isPartial ? 3_000 : 5 * 60_000),
  });
}
