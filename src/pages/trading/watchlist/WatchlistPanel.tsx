import { useCallback, useState, useMemo } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PanelHeader } from "@/components/ui/panel-header";
import { toast } from "../../../services/toast.ts";
import { useTradingStore } from "../../../services/store.tsx";
import { useFeedStatusStore } from "../../../services/stores/feedStatusStore.ts";
import { getKnownChange24h } from "../../../services/market-data/binance.ts";
import { getMarketSessionState } from "../marketSession.ts";
import type { WatchlistPanelProps, ActiveTab } from "./types";
import { RibbonFlagIcon } from "./RibbonFlagIcon";
import { useTickerChanges } from "./useTickerChanges";
import { WatchlistBurgerMenu } from "./WatchlistBurgerMenu";
import { WatchlistTabBar } from "./WatchlistTabBar";
import { WatchlistSymbolRow } from "./WatchlistSymbolRow";

function toWatchlistFallback(name: string) {
  const baseAsset = name.replace(/USD[T]?$/, "");
  return {
    id: name,
    name,
    displayName: baseAsset,
    category: "CRYPTO",
    isActive: true,
  };
}

export function WatchlistPanel({
  symbols,
  ticks,
  selectedSymbol,
  onSelect,
  onOpenSymbolSearch,
  oneClick,
  accountId,
  isFeedConnected = true,
}: WatchlistPanelProps) {
  const watchlists = useTradingStore((s) => s.watchlists);
  const activeWatchlistId = useTradingStore((s) => s.activeWatchlistId);
  const symbolFeeds = useFeedStatusStore((s) => s.symbolFeeds);
  const flaggedSymbols = useTradingStore((s) => s.flaggedSymbols);
  const toggleFlagSymbol = useTradingStore((s) => s.toggleFlagSymbol);
  const removeFromWatchlist = useTradingStore((s) => s.removeFromWatchlist);
  const reorderWatchlist = useTradingStore((s) => s.reorderWatchlist);

  // Active view: "watchlist" | "flagged" | "all"
  const [activeTab, setActiveTab] = useState<ActiveTab>("watchlist");

  // Drag & drop state (only active when in "watchlist" view)
  const [draggedSymbol, setDraggedSymbol] = useState<string | null>(null);
  const [dragOverSymbol, setDragOverSymbol] = useState<string | null>(null);

  // Current active watchlist object
  const activeWatchlist = useMemo(
    () => watchlists.find((w) => w.id === activeWatchlistId) || watchlists[0],
    [watchlists, activeWatchlistId],
  );
  const tickerChanges = useTickerChanges(activeWatchlist?.symbols ?? []);

  // Map user's ordered watchlist symbols to symbol data
  const currentWatchlistItems = useMemo(() => {
    const symbolMap = new Map(symbols.map((s) => [s.name, s]));
    const list = activeWatchlist?.symbols || [];
    return list.map((name) => symbolMap.get(name) ?? toWatchlistFallback(name));
  }, [symbols, activeWatchlist]);

  // Map flagged symbols
  const flaggedItems = useMemo(() => {
    const symbolMap = new Map(symbols.map((s) => [s.name, s]));
    return flaggedSymbols.map((name) => symbolMap.get(name) ?? toWatchlistFallback(name));
  }, [symbols, flaggedSymbols]);

  // Map all catalog symbols + any custom symbols from watchlists/flagged
  const allItems = useMemo(() => {
    const knownMap = new Map(symbols.map((s) => [s.name, s]));
    const allKnownNames = new Set<string>();
    for (const wl of watchlists) {
      for (const sym of wl.symbols) allKnownNames.add(sym);
    }
    for (const sym of flaggedSymbols) allKnownNames.add(sym);

    const list = [...symbols];
    for (const name of allKnownNames) {
      if (!knownMap.has(name)) list.push(toWatchlistFallback(name));
    }
    return list;
  }, [symbols, watchlists, flaggedSymbols]);

  const displayItems = useMemo(() => {
    if (activeTab === "flagged") return flaggedItems;
    if (activeTab === "all") return allItems;
    return currentWatchlistItems;
  }, [activeTab, flaggedItems, allItems, currentWatchlistItems]);

  const filtered = useMemo(() => {
    // Inactive catalog symbols stay visible inside a user watchlist/flag list so
    // the trader can still see and remove them; only the "All" catalog hides them.
    if (activeTab !== "all") return displayItems;
    return displayItems.filter((s) => s.isActive !== false);
  }, [activeTab, displayItems]);

  const allItemCount = useMemo(
    () => allItems.filter((s) => s.isActive !== false).length,
    [allItems],
  );

  // Drag & drop handlers
  const isDragAllowed = activeTab === "watchlist";

  const handleDragStart = useCallback((e: React.DragEvent, symbolName: string) => {
    if (!isDragAllowed) return;
    setDraggedSymbol(symbolName);
    e.dataTransfer.setData("text/plain", symbolName);
    e.dataTransfer.effectAllowed = "move";
  }, [isDragAllowed]);

  const handleDragOver = useCallback((e: React.DragEvent, targetSymbol: string) => {
    if (!isDragAllowed) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (draggedSymbol && draggedSymbol !== targetSymbol && dragOverSymbol !== targetSymbol) {
      setDragOverSymbol(targetSymbol);
    }
  }, [isDragAllowed, draggedSymbol, dragOverSymbol]);

  const handleDrop = useCallback((e: React.DragEvent, targetSymbol: string) => {
    if (!isDragAllowed || !activeWatchlist) return;
    e.preventDefault();
    const source = draggedSymbol || e.dataTransfer.getData("text/plain");
    if (!source || source === targetSymbol) {
      setDraggedSymbol(null);
      setDragOverSymbol(null);
      return;
    }

    const currentList = activeWatchlist.symbols;
    const fromIdx = currentList.indexOf(source);
    const toIdx = currentList.indexOf(targetSymbol);
    if (fromIdx >= 0 && toIdx >= 0) {
      const next = [...currentList];
      const [moved] = next.splice(fromIdx, 1);
      if (moved !== undefined) {
        const insertIdx = fromIdx < toIdx ? toIdx - 1 : toIdx;
        next.splice(insertIdx, 0, moved);
        reorderWatchlist(next, activeWatchlist.id);
      }
    }

    setDraggedSymbol(null);
    setDragOverSymbol(null);
  }, [isDragAllowed, activeWatchlist, draggedSymbol, reorderWatchlist]);

  const handleDragEnd = useCallback(() => {
    setDraggedSymbol(null);
    setDragOverSymbol(null);
  }, []);

  const handleRemoveSymbol = useCallback((name: string) => {
    if (activeTab === "flagged") {
      toggleFlagSymbol(name);
      toast.success("Watchlist Flag", `Unflagged ${name}`);
    } else if (activeWatchlist) {
      removeFromWatchlist(name, activeWatchlist.id);
      toast.success("Watchlist", `Removed ${name} from ${activeWatchlist.name}`);
    }
  }, [activeTab, activeWatchlist, toggleFlagSymbol, removeFromWatchlist]);

  const addSymbolTitle =
    activeTab === "watchlist" && activeWatchlist
      ? `Add Symbol to ${activeWatchlist.name}`
      : "Add Symbol to watchlist";

  return (
    <div className="flex flex-col h-full bg-card">
      {/* Top Header */}
      <PanelHeader
        title={<span className="font-bold uppercase tracking-wider">Watchlist</span>}
        actions={
          onOpenSymbolSearch && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenSymbolSearch}
              className="gap-1 px-2 text-primary hover:text-primary"
              title={addSymbolTitle}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Symbol
            </Button>
          )
        }
      />

      {/* Floating Watchlist Carousel Bar */}
      <div className="px-2.5 shrink-0 mb-2 mt-2">
        <div className="relative flex items-center gap-2 bg-background p-1.5 rounded-lg border border-border">
          <WatchlistBurgerMenu activeTab={activeTab} setActiveTab={setActiveTab} />
          <WatchlistTabBar
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            allItemCount={allItemCount}
          />
        </div>
      </div>

      {/* Pairs Block - Distinct Panel with Rounded Corners and Gap */}
      <div className="flex-1 min-h-0 px-2.5 pb-2.5 flex flex-col">
        <div className="flex-1 min-h-0 flex flex-col bg-background border border-border rounded-lg overflow-hidden">
          <div className="flex-1 overflow-y-auto divide-y divide-border no-scrollbar">
            {filtered.length === 0 ? (
              activeTab === "flagged" ? (
                <div className="py-12 px-4 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                  <div className="p-3 rounded-full bg-destructive/10 text-destructive">
                    <RibbonFlagIcon className="h-6 w-6" filled />
                  </div>
                  <span className="font-semibold text-foreground">No flagged pairs</span>
                  <span className="text-xs text-muted-foreground max-w-xs">
                    Click the red flag icon on any pair in your watchlists to pin it here.
                  </span>
                </div>
              ) : activeTab === "watchlist" ? (
                <EmptyState
                  className="py-12"
                  message={
                    <span className="flex flex-col items-center gap-2">
                      <span>Watchlist "{activeWatchlist?.name || "Watchlist"}" is empty</span>
                      {onOpenSymbolSearch && (
                        <Button
                          variant="link"
                          size="sm"
                          onClick={onOpenSymbolSearch}
                          className="h-auto p-0 text-xs font-medium"
                        >
                          + Add symbol to {activeWatchlist?.name || "watchlist"}
                        </Button>
                      )}
                    </span>
                  }
                />
              ) : (
                <EmptyState className="py-12" message="No symbols found" />
              )
            ) : (
              filtered.map((s) => {
                const t = ticks?.[s.name];
                const isFlagged = flaggedSymbols.includes(s.name);
                const isSelected = s.name === selectedSymbol;
                const isMarketClosed = !getMarketSessionState(
                  s.name,
                  symbolFeeds[s.name.toUpperCase()],
                  s,
                ).marketOpen;
                const baseAsset = s.name.replace(/USD[T]?$/, "");
                const change =
                  tickerChanges[s.name] ??
                  tickerChanges[`${baseAsset}USDT`] ??
                  tickerChanges[baseAsset] ??
                  getKnownChange24h(s.name) ??
                  getKnownChange24h(`${baseAsset}USDT`) ??
                  getKnownChange24h(baseAsset);

                return (
                  <WatchlistSymbolRow
                    key={s.id || s.name}
                    symbol={s}
                    tick={t}
                    useStoreTick={ticks === undefined}
                    isSelected={isSelected}
                    isFlagged={isFlagged}
                    isMarketClosed={isMarketClosed}
                    change={change}
                    oneClick={oneClick}
                    accountId={accountId}
                    isFeedConnected={isFeedConnected}
                    activeTab={activeTab}
                    isDragAllowed={isDragAllowed}
                    draggedSymbol={draggedSymbol}
                    dragOverSymbol={dragOverSymbol}
                    onSelect={onSelect}
                    onToggleFlag={toggleFlagSymbol}
                    onRemove={handleRemoveSymbol}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                    onDragEnd={handleDragEnd}
                  />
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
