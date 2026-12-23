import { useState, useRef, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/empty-state";
import type { MobileTradingPanelProps, Tab } from "./types";
import { TABS } from "./types";
import { MobileOrderTab } from "./MobileOrderTab";
import { MobilePositionsTab } from "./MobilePositionsTab";

export function MobileTradingPanel({
  symbol,
  bid = 0,
  ask = 0,
  spread: spreadProp,
  accountBalance = 0,
  onPlaceOrder,
  positions,
  onClosePosition,
  onCloseAllPositions,
  closingPositionId = null,
  closingAll = false,
}: MobileTradingPanelProps) {
  const spread = spreadProp ?? ask - bid;
  const [activeTab, setActiveTab] = useState<Tab>("order");

  // Swipe tracking
  const touchStartX = useRef(0);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]!.clientX;
  }, []);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      const dx = e.changedTouches[0]!.clientX - touchStartX.current;
      if (Math.abs(dx) > 60) {
        const currentIdx = TABS.indexOf(activeTab);
        if (dx > 0 && currentIdx > 0) {
          setActiveTab(TABS[currentIdx - 1]!);
        } else if (dx < 0 && currentIdx < TABS.length - 1) {
          setActiveTab(TABS[currentIdx + 1]!);
        }
      }
    },
    [activeTab],
  );

  const openPositionCount = positions.filter((p) => (p.symbol ?? p.symbolName) === symbol).length;

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as Tab)}
      className="md:hidden flex flex-col bg-background border-t border-border safe-area-bottom"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Tab bar */}
      <TabsList className="flex h-auto w-full items-stretch justify-start gap-0 rounded-none border-b border-border bg-transparent p-0 text-muted-foreground">
        {[
          { key: "order" as const, label: "Order" },
          { key: "positions" as const, label: `Positions (${positions.length})` },
          { key: "alerts" as const, label: "Alerts" },
        ].map((tab) => (
          <TabsTrigger
            key={tab.key}
            value={tab.key}
            onClick={(e) => {
              if (e.detail === 0) setActiveTab(tab.key);
            }}
            className={cn(
              "flex flex-1 items-center justify-center rounded-none px-0 py-3 text-xs font-semibold uppercase tracking-wider transition text-muted-foreground data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none",
            )}
          >
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>

      {/* ORDER TAB */}
      {activeTab === "order" && (
        <MobileOrderTab
          symbol={symbol}
          bid={bid}
          ask={ask}
          spread={spread}
          accountBalance={accountBalance}
          openPositionCount={openPositionCount}
          onPlaceOrder={onPlaceOrder}
        />
      )}

      {/* POSITIONS TAB */}
      {activeTab === "positions" && (
        <MobilePositionsTab
          positions={positions}
          onClosePosition={onClosePosition}
          onCloseAllPositions={onCloseAllPositions}
          closingPositionId={closingPositionId}
          closingAll={closingAll}
        />
      )}

      {/* ALERTS TAB */}
      {activeTab === "alerts" && (
        <div className="p-3 space-y-3">
          <EmptyState
            className="py-8"
            message={
              <>
                <span className="block text-sm text-muted-foreground">Price alerts coming soon</span>
                <span className="block text-xs text-muted-foreground mt-1">
                  Set alerts for price levels and get push notifications
                </span>
              </>
            }
          />
        </div>
      )}
    </Tabs>
  );
}
