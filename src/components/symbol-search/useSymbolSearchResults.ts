import { useState, useEffect, useMemo, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getBinanceTickers,
  getCachedTickers,
  createSymbolDefinition,
  saveKnownPrice,
  type BinanceSearchResult,
} from "../../services/market-data/binance.ts";
import { api } from "../../services/api.ts";
import { queryKeys } from "../../services/queries.ts";
import { useTradingStore } from "../../services/store.tsx";
import type { Symbol as TradingSymbol } from "../../services/schemas.ts";
import { toast } from "../../services/toast.ts";
import type { SearchCategory } from "./types.ts";
import { buildCombinedResults, filterSearchResults } from "./searchResults.ts";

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
  const [loading, setLoading] = useState(false);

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

  // Filtered results list
  const filteredResults = useMemo(
    () =>
      filterSearchResults(
        buildCombinedResults(symbols, tickers),
        query,
        category,
        watchlistSymbols,
      ),
    [query, category, symbols, tickers, watchlistSymbols],
  );

  // Handle selection
  const handleSelect = useCallback(
    (item: BinanceSearchResult) => {
      // 1. Register symbol in backend instrument registry
      const def = createSymbolDefinition(item.symbol, item.displayName, item.tickSize, item.market ?? "spot");
      void api
        .registerInstrument({
          symbol: item.symbol,
          displayName: item.displayName,
          tickSize: item.tickSize,
          market: item.market ?? "spot",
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
    loading,
    filteredResults,
    handleSelect,
    activeWatchlist,
    watchlistSymbols,
    addToWatchlist,
    removeFromWatchlist,
    activeWatchlistId,
  };
}
