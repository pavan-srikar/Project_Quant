import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useInstrumentLabels } from "../../hooks/useInstrumentLabels.ts";
import type { MobilePosition } from "./types";

export interface MobilePositionsTabProps {
  positions: MobilePosition[];
  onClosePosition?: (positionId: string) => void;
  onCloseAllPositions?: () => void;
  closingPositionId?: string | null;
  closingAll?: boolean;
}

export function MobilePositionsTab({
  positions,
  onClosePosition,
  onCloseAllPositions,
  closingPositionId = null,
  closingAll = false,
}: MobilePositionsTabProps) {
  const { formatQty } = useInstrumentLabels();
  const totalPnl = positions.reduce((sum: number, p) => sum + (p.pnl ?? p.unrealizedPnl ?? 0), 0);

  if (positions.length === 0) {
    return (
      <div className="p-3 space-y-2 max-h-[50vh] overflow-y-auto">
        <EmptyState className="py-8" message="No open positions" />
      </div>
    );
  }

  return (
    <div className="p-3 space-y-2 max-h-[50vh] overflow-y-auto">
      {/* Total P&L bar */}
      <div className="flex items-center justify-between bg-muted rounded-md p-2.5">
        <span className="text-xs text-muted-foreground">
          Total P&L ({positions.length} positions)
        </span>
        <span
          className={cn(
            "font-mono font-bold text-sm tabular-nums",
            totalPnl >= 0 ? "text-buy" : "text-sell",
          )}
        >
          {totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(2)}
        </span>
      </div>

      {/* Position cards */}
      {positions.map((pos) => {
        const posSymbol = pos.symbol ?? pos.symbolName ?? "";
        const posSide =
          pos.side === "LONG" ? "BUY" : pos.side === "SHORT" ? "SELL" : pos.side;
        const posPnl = pos.pnl ?? pos.unrealizedPnl ?? 0;
        return (
          <div
            key={pos.id}
            className="bg-card border border-border rounded-lg p-3"
          >
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-2">
                <Badge variant={posSide === "BUY" ? "buy" : "sell"}>{posSide}</Badge>
                <span className="text-sm font-medium text-foreground">{posSymbol}</span>
                <span className="text-xs text-muted-foreground">
                  {formatQty(pos.quantity ?? 0)}
                </span>
              </div>
              <span
                className={cn(
                  "font-mono text-sm font-bold tabular-nums",
                  posPnl >= 0 ? "text-buy" : "text-sell",
                )}
              >
                {posPnl >= 0 ? "+" : ""}${posPnl.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-mono">
                Entry: {pos.entryPrice?.toFixed(5) ?? "—"}
              </span>
              {onClosePosition && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onClosePosition(pos.id)}
                  disabled={closingPositionId === pos.id || closingAll}
                  className="active:scale-95 hover:bg-destructive/15 hover:text-destructive"
                >
                  {closingPositionId === pos.id ? "Closing…" : "Close"}
                </Button>
              )}
            </div>
          </div>
        );
      })}

      {/* Close all button */}
      {positions.length > 1 && onCloseAllPositions && (
        <Button
          variant="outline"
          size="lg"
          onClick={onCloseAllPositions}
          disabled={closingAll}
          className="w-full border-destructive/30 text-destructive hover:bg-destructive/15 hover:text-destructive font-semibold active:scale-[0.98]"
        >
          {closingAll ? "Closing All…" : "Close All Positions"}
        </Button>
      )}
    </div>
  );
}
