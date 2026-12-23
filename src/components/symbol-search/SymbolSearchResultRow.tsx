import React from "react";
import { TrendingUp, TrendingDown, Plus, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BinanceSearchResult } from "../../services/market-data/binance.ts";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export interface SymbolSearchResultRowProps {
  item: BinanceSearchResult;
  isSelected: boolean;
  isFocused: boolean;
  isWatchlisted: boolean;
  onSelect: () => void;
  onMouseEnter: () => void;
  onToggleWatchlist: (e: React.MouseEvent) => void;
}

export function SymbolSearchResultRow({
  item,
  isSelected,
  isFocused,
  isWatchlisted,
  onSelect,
  onMouseEnter,
  onToggleWatchlist,
}: SymbolSearchResultRowProps) {
  const isPositive = item.change24h >= 0;

  return (
    <Button
      variant="ghost"
      onClick={onSelect}
      onMouseEnter={onMouseEnter}
      className={cn(
        "w-full h-auto justify-between gap-0 rounded-none px-4 py-2.5 text-left font-normal transition-colors",
        isFocused ? "bg-muted hover:bg-muted" : "hover:bg-surface-hover",
        isSelected && "border-l-2 border-primary",
      )}
    >
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-full bg-card border border-border flex items-center justify-center font-bold text-xs text-foreground shrink-0">
          {item.baseAsset.slice(0, 3)}
        </div>
        <div className="flex flex-col">
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm text-foreground">{item.symbol}</span>
            <Badge variant="secondary" className="bg-muted text-muted-foreground uppercase">
              {item.exchange ||
                (item.venue === "alpaca_stocks"
                  ? "ALPACA"
                  : item.venue === "mt5"
                    ? "MT5"
                    : item.venue === "yahoo"
                      ? "YAHOO"
                      : "BINANCE")}
            </Badge>
            {item.market === "futures" && (
              <Badge variant="warning" className="uppercase">
                PERP
              </Badge>
            )}
          </div>
          <span className="text-xs text-muted-foreground">{item.displayName}</span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        {item.price > 0 && (
          <div className="flex flex-col items-end">
            <span className="font-mono tabular-nums font-medium text-sm text-foreground">
              ${item.price < 1 ? item.price.toFixed(4) : item.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </span>
            <div
              className={cn(
                "flex items-center gap-0.5 text-xs font-semibold",
                isPositive ? "text-buy" : "text-sell",
              )}
            >
              {isPositive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
              {isPositive ? "+" : ""}
              {item.change24h.toFixed(2)}%
            </div>
          </div>
        )}

        {/* Quick Watchlist Toggle Button */}
        <span
          onClick={onToggleWatchlist}
          className={cn(
            "p-1.5 rounded-sm transition-colors shrink-0 cursor-pointer",
            isWatchlisted
              ? "text-accent bg-accent-soft hover:bg-primary/20"
              : "text-muted-foreground hover:text-foreground hover:bg-muted",
          )}
          title={isWatchlisted ? "Remove from watchlist" : "Add to watchlist"}
        >
          {isWatchlisted ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        </span>
      </div>
    </Button>
  );
}
