import { useQuery, type QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { MarketDataCandlesPayload } from "../api/market-data";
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

export interface EconomicCalendarEvent {
  id: string;
  time: string;
  currency: string;
  impact: "low" | "medium" | "high";
  event: string;
  forecast?: string;
  previous?: string;
  actual?: string;
  country: string;
}

export function useEconomicCalendar(currencies: string[]) {
  return useQuery<EconomicCalendarEvent[]>({
    queryKey: queryKeys.market.economicCalendar(currencies),
    queryFn: async () => {
      const now = new Date();
      const from = new Date(now);
      from.setDate(from.getDate() - 14);
      const to = new Date(now);
      to.setDate(to.getDate() + 14);
      const res = await api.getEconomicCalendar(
        currencies,
        from.toISOString().split("T")[0],
        to.toISOString().split("T")[0],
      );
      return res as EconomicCalendarEvent[];
    },
    enabled: currencies.length > 0,
    staleTime: 10 * 60_000, // refresh every 10min
  });
}

export function useCandles(
  symbol: string,
  timeframe: string,
  limit?: number,
  replayVersion?: number,
  targetTimeSec?: number,
) {
  const alpacaFeedMode = useFeedStatusStore((s) => s.alpacaFeedMode);
  return useQuery<MarketDataCandlesPayload, Error, Candle[]>({
    // Include replayVersion, targetTimeSec, and alpacaFeedMode cleanly in the query key.
    queryKey: [
      ...queryKeys.market.candles(symbol, timeframe),
      limit ?? "auto",
      replayVersion ?? 0,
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
        prevKey[6] === alpacaFeedMode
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

export function useMarketDataHealth() {
  return useQuery({
    queryKey: ["market-data-health"] as const,
    queryFn: () => api.getMarketDataHealth(),
    staleTime: 5_000,
    refetchInterval: 5_000,
  });
}

export function prefetchCandles(
  queryClient: QueryClient,
  symbol: string,
  timeframe: string,
  limit: number = 2_000,
) {
  const alpacaFeedMode = useFeedStatusStore.getState().alpacaFeedMode;
  return queryClient.prefetchQuery({
    queryKey: ["candles", symbol, timeframe, limit, 0, 0, alpacaFeedMode],
    queryFn: () =>
      api.getCandlesWithMeta(
        symbol,
        timeframe,
        limit,
        undefined,
        0,
      ) as unknown as Promise<MarketDataCandlesPayload>,
    staleTime: 30_000,
  });
}
