import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getBinanceTickers,
  getCachedTickers,
  createSymbolDefinition,
  saveKnownPrice,
  type BinanceSearchResult,
} from "../../services/market-data/binance.ts";
import { api } from "../../services/api.ts";
import { multiAssetApi } from "../../services/api/multiAssetClient.ts";
import { queryKeys } from "../../services/queries.ts";
import { useTradingStore } from "../../services/store.tsx";
import type { Symbol as TradingSymbol } from "../../services/schemas.ts";
import { toast } from "../../services/toast.ts";
import type { SearchCategory } from "./types.ts";
import {
  buildCombinedResults,
  buildMultiAssetResults,
  filterSearchResults,
  resolveRemoteSearchQuery,
} from "./searchResults.ts";

export interface UseSymbolSearchResultsParams {
  isOpen: boolean;
  query: string;
  category: SearchCategory;
  mode: "switch" | "add_to_watchlist";
  onSelectSymbol: (symbol: string) => void;
  onClose: () => void;
}

export function useSymbolSearchResults({
  isOpen,
  query,
  category,
  mode,
  onSelectSymbol,
  onClose,
}: UseSymbolSearchResultsParams) {
  const queryClient = useQueryClient();
  const [tickers, setTickers] = useState<BinanceSearchResult[]>(getCachedTickers);
  type RemoteItem = Awaited<ReturnType<typeof multiAssetApi.searchMultiAsset>>["results"][number];
  const [remoteState, setRemoteState] = useState<{ query: string; results: RemoteItem[] }>({
    query: "",
    results: [],
  });
  const [loading, setLoading] = useState(false);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const remoteCacheRef = useRef<Map<string, { ts: number; results: RemoteItem[] }>>(new Map());

  const symbols = useTradingStore((s) => s.symbols);
  const loadSymbols = useTradingStore((s) => s.loadSymbols);
  const watchlistSymbols = useTradingStore((s) => s.watchlistSymbols);
  const watchlists = useTradingStore((s) => s.watchlists);
  const activeWatchlistId = useTradingStore((s) => s.activeWatchlistId);
  const addToWatchlist = useTradingStore((s) => s.addToWatchlist);
  const removeFromWatchlist = useTradingStore((s) => s.removeFromWatchlist);

  const activeWatchlist = useMemo(
    () => watchlists.find((w) => w.id === activeWatchlistId),
    [watchlists, activeWatchlistId],
  );

  // Fetch Binance tickers on open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    getBinanceTickers()
      .then((res) => {
        if (!cancelled) setTickers(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const activeRemoteQuery = useMemo(
    () => (isOpen ? resolveRemoteSearchQuery(query, category) : ""),
    [isOpen, query, category],
  );

  // Fetch remote India/US stocks & Forex matches via backend Yahoo/MT5/Alpaca search
  useEffect(() => {
    if (!isOpen) return;
    if (!activeRemoteQuery) {
      setRemoteState({ query: "", results: [] });
      setRemoteLoading(false);
      return;
    }
    const cacheKey = activeRemoteQuery.toUpperCase();
    const cached = remoteCacheRef.current.get(cacheKey);
    if (cached && Date.now() - cached.ts < 60_000) {
      setRemoteState({ query: cacheKey, results: cached.results });
      setRemoteLoading(false);
      return;
    }
    let cancelled = false;
    setRemoteLoading(true);
    const tid = setTimeout(() => {
      void multiAssetApi
        .searchMultiAsset(activeRemoteQuery)
        .then((res) => {
          const results = res.results ?? [];
          if (results.length > 0) {
            remoteCacheRef.current.set(cacheKey, { ts: Date.now(), results });
          }
          if (!cancelled) {
            setRemoteState({ query: cacheKey, results });
          }
        })
        .catch(() => {
          if (!cancelled) setRemoteState({ query: cacheKey, results: [] });
        })
        .finally(() => {
          if (!cancelled) setRemoteLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(tid);
    };
  }, [isOpen, activeRemoteQuery]);

  // Filtered results list
  const remoteQueryMatched =
    Boolean(activeRemoteQuery) && remoteState.query === activeRemoteQuery.toUpperCase();
  const filteredResults = useMemo(
    () =>
      filterSearchResults(
        [
          ...buildCombinedResults(symbols, tickers),
          ...buildMultiAssetResults(symbols, remoteQueryMatched ? remoteState.results : []),
        ],
        query,
        category,
        watchlistSymbols,
        remoteQueryMatched,
      ),
    [query, category, symbols, tickers, remoteState.results, remoteQueryMatched, watchlistSymbols],
  );

  // Handle selection
  const handleSelect = useCallback(
    (item: BinanceSearchResult) => {
      // 1. Register symbol in backend instrument registry
      const mkt = item.market ?? "spot";
      const def = createSymbolDefinition(
        item.symbol,
        item.displayName,
        item.tickSize,
        mkt,
        item.venue,
      );
      void api
        .registerInstrument({
          symbol: item.symbol,
          displayName: item.displayName,
          tickSize: item.tickSize,
          market: mkt,
          venue: item.venue,
          assetClass:
            mkt === "equities" || mkt === "forex" || mkt === "cfd" ? mkt : "crypto",
        })
        .catch(() => {});

      // 2. Seed known price cache for watchlist display
      if (item.price > 0) {
        saveKnownPrice(item.symbol, item.price);
      }

      // 3. Synchronously update React Query's symbols cache so all components immediately see the new symbol
      queryClient.setQueryData<TradingSymbol[]>(queryKeys.market.symbols, (old) => {
        const list = old ? [...old] : [];
        if (!list.some((s) => s.name === def.name)) {
          list.push(def);
        }
        return list;
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.market.symbols });

      // 4. Update zustand store symbols
      loadSymbols();

      // 5. Invalidate candle queries for the new symbol
      queryClient.invalidateQueries({ queryKey: ["candles", item.symbol] });

      // 6. Only add to user's watchlist if explicitly opened from "+ Add Symbol"
      if (mode === "add_to_watchlist") {
        const alreadyListed = watchlistSymbols.includes(item.symbol);
        addToWatchlist(item.symbol, activeWatchlistId);
        if (!alreadyListed) {
          const targetName = activeWatchlist ? activeWatchlist.name : "watchlist";
          toast.success("Watchlist", `Added ${item.symbol} to ${targetName}`);
        }
      }

      // 7. Select symbol & close modal
      onSelectSymbol(item.symbol);
      onClose();
    },
    [
      queryClient,
      loadSymbols,
      mode,
      addToWatchlist,
      activeWatchlistId,
      activeWatchlist,
      watchlistSymbols,
      onSelectSymbol,
      onClose,
    ],
  );

  return {
    tickers,
    loading: loading || remoteLoading,
    filteredResults,
    handleSelect,
    activeWatchlist,
    watchlistSymbols,
    addToWatchlist,
    removeFromWatchlist,
    activeWatchlistId,
  };
}
