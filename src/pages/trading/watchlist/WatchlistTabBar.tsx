import { useState, useRef, useEffect, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTradingStore } from "../../../services/store.tsx";
import { RibbonFlagIcon } from "./RibbonFlagIcon";
import type { ActiveTab } from "./types";

export interface WatchlistTabBarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  allItemCount: number;
}

const WATCHLIST_PREFIX = "watchlist:";

export function WatchlistTabBar({
  activeTab,
  setActiveTab,
  allItemCount,
}: WatchlistTabBarProps) {
  const watchlists = useTradingStore((s) => s.watchlists);
  const activeWatchlistId = useTradingStore((s) => s.activeWatchlistId);
  const flaggedSymbols = useTradingStore((s) => s.flaggedSymbols);
  const setActiveWatchlist = useTradingStore((s) => s.setActiveWatchlist);

  const tabsRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkScroll = useCallback(() => {
    if (!tabsRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = tabsRef.current;
    setCanScrollLeft(scrollLeft > 2);
    setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 2);
  }, []);

  useEffect(() => {
    checkScroll();
    const el = tabsRef.current;
    if (!el) return;
    el.addEventListener("scroll", checkScroll, { passive: true });
    window.addEventListener("resize", checkScroll);
    return () => {
      el.removeEventListener("scroll", checkScroll);
      window.removeEventListener("resize", checkScroll);
    };
  }, [checkScroll, watchlists]);

  const tabsValue =
    activeTab === "flagged"
      ? "flagged"
      : activeTab === "all"
        ? "all"
        : `${WATCHLIST_PREFIX}${activeWatchlistId}`;

  const handleValueChange = (value: string) => {
    if (value === "flagged") {
      setActiveTab("flagged");
      return;
    }
    if (value === "all") {
      setActiveTab("all");
      return;
    }
    if (value.startsWith(WATCHLIST_PREFIX)) {
      setActiveWatchlist(value.slice(WATCHLIST_PREFIX.length));
      setActiveTab("watchlist");
    }
  };

  const triggerClass = (isActive: boolean) =>
    cn(
      "px-2.5 py-1 rounded-md whitespace-nowrap flex items-center gap-1.5 text-xs transition-colors shrink-0 select-none",
      isActive
        ? "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:font-semibold"
        : "text-foreground hover:text-foreground hover:bg-surface-hover font-medium",
    );

  const badgeClass = (isActive: boolean) =>
    cn(
      "text-2xs px-1.5 py-0.5 rounded-full font-mono font-semibold leading-none shrink-0",
      isActive
        ? "bg-primary-foreground/20 text-primary-foreground"
        : "bg-background text-muted-foreground border border-border",
    );

  return (
    <Tabs
      value={tabsValue}
      onValueChange={handleValueChange}
      className="relative flex-1 min-w-0 bg-card border border-border rounded-lg p-1 overflow-hidden"
    >
      {/* Carousel Tabs Container */}
      <TabsList
        ref={tabsRef}
        onWheel={(e) => {
          if (e.deltaY !== 0) {
            e.currentTarget.scrollLeft -= e.deltaY;
          }
        }}
        className="flex h-auto w-full items-center justify-start gap-1.5 overflow-x-auto no-scrollbar scroll-smooth rounded-none bg-transparent px-0.5 py-0.5 text-muted-foreground"
      >
        {/* 1. Flagged Tab */}
        <TabsTrigger
          value="flagged"
          data-testid="tab-flagged"
          onClick={(e) => {
            if (e.detail === 0) handleValueChange("flagged");
          }}
          className={triggerClass(activeTab === "flagged")}
        >
          <RibbonFlagIcon className="h-3.5 w-3.5 text-destructive" filled />
          <span>Flagged</span>
          <span className={badgeClass(activeTab === "flagged")}>
            {flaggedSymbols.length}
          </span>
        </TabsTrigger>

        {/* 2. User Watchlists Tabs */}
        {watchlists.map((wl) => {
          const isActive = activeTab === "watchlist" && wl.id === activeWatchlistId;
          return (
            <TabsTrigger
              key={wl.id}
              value={`${WATCHLIST_PREFIX}${wl.id}`}
              data-testid={`tab-watchlist-${wl.id}`}
              onClick={(e) => {
                if (e.detail === 0) handleValueChange(`${WATCHLIST_PREFIX}${wl.id}`);
              }}
              className={triggerClass(isActive)}
              title={`${wl.name} (${wl.symbols.length} symbols)`}
            >
              <span>{wl.name}</span>
              <span className={badgeClass(isActive)}>{wl.symbols.length}</span>
            </TabsTrigger>
          );
        })}

        {/* 3. "All" Tab - AT THE VERY LAST */}
        <TabsTrigger
          value="all"
          data-testid="tab-all"
          onClick={(e) => {
            if (e.detail === 0) handleValueChange("all");
          }}
          className={triggerClass(activeTab === "all")}
          title={`All symbols (${allItemCount})`}
        >
          <span>All</span>
          <span className={badgeClass(activeTab === "all")}>{allItemCount}</span>
        </TabsTrigger>
      </TabsList>

      {/* Edge fade cues when overflowing */}
      {canScrollRight && (
        <div className="absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-card to-transparent pointer-events-none rounded-r-lg" />
      )}
      {canScrollLeft && (
        <div className="absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-card to-transparent pointer-events-none rounded-l-lg" />
      )}
    </Tabs>
  );
}
