import React, { memo } from "react";
import { GripVertical, Trash2 } from "lucide-react";
import { cn, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "../../../services/toast.ts";
import { usePlaceOrder } from "../../../services/queries.ts";
import { useTradingStore } from "../../../services/store.tsx";
import { RibbonFlagIcon } from "./RibbonFlagIcon";
import type { WatchlistSymbol, ActiveTab } from "./types";

export interface WatchlistSymbolRowProps {
  symbol: WatchlistSymbol;
  tick?: { bid: number; ask: number; timestamp: number };
  useStoreTick?: boolean;
  isSelected: boolean;
  isFlagged: boolean;
  isMarketClosed?: boolean;
  change?: number;
  oneClick?: boolean;
  accountId?: string | null;
  isFeedConnected?: boolean;
  activeTab: ActiveTab;
  isDragAllowed: boolean;
  draggedSymbol: string | null;
  dragOverSymbol: string | null;
  onSelect: (name: string) => void;
  onToggleFlag: (name: string) => void;
  onRemove: (name: string) => void;
  onDragStart: (e: React.DragEvent, name: string) => void;
  onDragOver: (e: React.DragEvent, name: string) => void;
  onDrop: (e: React.DragEvent, name: string) => void;
  onDragEnd: () => void;
}

export const WatchlistSymbolRow = memo(function WatchlistSymbolRow({
  symbol: s,
  tick,
  useStoreTick = true,
  isSelected,
  isFlagged,
  isMarketClosed = false,
  change,
  oneClick,
  accountId,
  isFeedConnected = true,
  activeTab,
  isDragAllowed,
  draggedSymbol,
  dragOverSymbol,
  onSelect,
  onToggleFlag,
  onRemove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: WatchlistSymbolRowProps) {
  const storeTick = useTradingStore((state) => (useStoreTick ? state.ticks[s.name] : undefined));
  const t = useStoreTick ? (tick ?? storeTick) : tick;
  const placeOrder = usePlaceOrder();
  const baseAsset = s.name.replace(/USD[T]?$/, "");
  const isPositive = (change ?? 0) >= 0;

  const handleQuickTrade = (side: "BUY" | "SELL") => {
    if (!isFeedConnected) {
      toast.warning("No Data Feed", "Cannot trade while disconnected");
      return;
    }
    if (!accountId) {
      toast.warning("No Account", "Select an account first");
      return;
    }
    placeOrder.mutate(
      {
        accountId,
        symbol: s.name,
        side,
        type: "MARKET",
        quantity: 0.1,
      },
      {
        onSuccess: () => toast.success("Quick Trade", `${side} 0.1 ${s.name}`),
        onError: (err: unknown) =>
          toast.error("Trade Failed", (err as { message?: string })?.message || "Failed"),
      },
    );
  };

  return (
    <div
      data-watchlist-symbol={s.name}
      draggable={isDragAllowed}
      onDragStart={(e) => onDragStart(e, s.name)}
      onDragOver={(e) => onDragOver(e, s.name)}
      onDrop={(e) => onDrop(e, s.name)}
      onDragEnd={onDragEnd}
      onClick={() => onSelect(s.name)}
      className={cn(
        "w-full flex items-center justify-between gap-1.5 pl-2.5 pr-2 py-1.5 text-xs group cursor-pointer transition-colors select-none relative",
        isSelected ? "bg-card" : "hover:bg-surface-hover",
        draggedSymbol === s.name && "opacity-35 bg-surface-hover",
        dragOverSymbol === s.name && "border-t-2 border-t-primary bg-accent-soft",
      )}
    >
      {/* Selected Active Indicator: Sleek vertical blue pill bar */}
      {isSelected && (
        <div
          data-testid="symbol-active-indicator"
          className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-primary rounded-r-full shadow-glow pointer-events-none"
        />
      )}

      {/* Left side: Grip + Red Flag + Avatar + Name */}
      <div className="flex items-center gap-1.5 flex-1 min-w-0">
        {isDragAllowed && (
          <div
            className="opacity-0 group-hover:opacity-40 hover:!opacity-100 cursor-grab active:cursor-grabbing text-muted-foreground shrink-0 transition-opacity"
            title="Drag to rearrange order"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </div>
        )}

        {/* Red Ribbon Flag Button */}
        <IconButton
          type="button"
          size="sm"
          data-testid="flag-watchlist-symbol"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFlag(s.name);
            toast.success(
              "Watchlist Flag",
              isFlagged ? `Unflagged ${s.name}` : `Flagged ${s.name} (Red Flag)`,
            );
          }}
          className={cn(
            "shrink-0",
            isFlagged ? "text-destructive" : "text-muted-foreground hover:text-destructive",
          )}
          title={isFlagged ? `Unflag ${s.name}` : `Flag ${s.name}`}
        >
          <RibbonFlagIcon className="h-3.5 w-3.5" filled={isFlagged} />
        </IconButton>

        <div className="w-6 h-6 rounded-full bg-card border border-border flex items-center justify-center font-bold text-2xs text-foreground shrink-0">
          {(baseAsset || s.name).slice(0, 3)}
        </div>

        <div className="text-left flex-1 min-w-0 pr-1">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-xs text-foreground truncate">{s.name}</span>
            {s.market === "futures" && (
              <span className="text-2xs font-semibold uppercase px-1 py-0.5 rounded-sm bg-warning/15 text-warning shrink-0">
                PERP
              </span>
            )}
            {s.category && !s.displayName && (
              <span className="text-2xs font-semibold uppercase px-1 py-0.5 rounded-sm bg-muted text-muted-foreground shrink-0">
                {s.category}
              </span>
            )}
          </div>
          {s.displayName && s.displayName !== s.name && (
            <div className="text-2xs text-muted-foreground truncate">{s.displayName}</div>
          )}
        </div>
      </div>

      {/* Right side: Prices (Bid/Ask) / % Change / Actions / Bin Icon */}
      <div className="flex items-center gap-2 shrink-0">
        {t ? (
          (() => {
            const dec =
              s.tickSize && s.tickSize < 0.0001
                ? 8
                : t.bid < 0.1
                  ? 6
                  : t.bid < 10
                    ? 4
                    : 2;
            return (
              <div className="flex items-center gap-1">
                <div className="text-right font-mono text-xs leading-tight tabular-nums">
                  <div className={cn("font-semibold", isMarketClosed ? "text-buy/75" : "text-buy")}>
                    {formatNumber(t.bid, dec)}
                  </div>
                  <div className={cn("font-semibold", isMarketClosed ? "text-sell/75" : "text-sell")}>
                    {formatNumber(t.ask, dec)}
                  </div>
                </div>
                {oneClick && (
                  <div className="hidden group-hover:flex flex-col gap-0.5 ml-0.5">
                    <Button
                      type="button"
                      variant="buy"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleQuickTrade("BUY");
                      }}
                      className="h-5 px-1.5 text-2xs font-bold"
                    >
                      B
                    </Button>
                    <Button
                      type="button"
                      variant="sell"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleQuickTrade("SELL");
                      }}
                      className="h-5 px-1.5 text-2xs font-bold"
                    >
                      S
                    </Button>
                  </div>
                )}
              </div>
            );
          })()
        ) : (
          <span className="text-muted-foreground font-mono text-xs">--</span>
        )}

        {/* 24h % Change */}
        {change !== undefined ? (
          <div
            data-testid="symbol-change-tag"
            className={cn(
              "text-xs font-bold font-mono tracking-tight text-right min-w-[46px] shrink-0 tabular-nums",
              isMarketClosed
                ? isPositive
                  ? "text-buy/70"
                  : "text-sell/70"
                : isPositive
                  ? "text-buy"
                  : "text-sell",
            )}
          >
            {isPositive ? "+" : ""}
            {change.toFixed(2)}%
          </div>
        ) : (
          <div className="text-xs font-mono text-muted-foreground text-right min-w-[46px] shrink-0">
            --
          </div>
        )}

        {/* Bin Icon: appears on hover */}
        {(activeTab === "watchlist" || activeTab === "flagged") && (
          <IconButton
            type="button"
            variant="destructive"
            size="sm"
            data-testid="remove-watchlist-item"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(s.name);
            }}
            className="opacity-0 group-hover:opacity-100 ml-1"
            title={`Remove ${s.name}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
        )}
      </div>
    </div>
  );
});
