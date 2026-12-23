import { cn } from "@/lib/utils";

/**
 * Mobile-optimized account summary strip shown at top of trading page.
 */
export function MobileAccountBar({
  balance,
  equity,
  margin,
  pnl,
}: {
  balance: number;
  equity: number;
  margin: number;
  pnl: number;
}) {
  return (
    <div className="md:hidden flex items-center gap-2 px-2 py-1 bg-panel border-b border-border overflow-x-auto no-scrollbar">
      <div className="shrink-0">
        <div className="text-2xs text-muted-foreground uppercase">Bal</div>
        <div className="text-xs font-mono font-bold tabular-nums text-foreground">
          ${balance.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </div>
      </div>
      <div className="w-px h-5 bg-border shrink-0" />
      <div className="shrink-0">
        <div className="text-2xs text-muted-foreground uppercase">Equity</div>
        <div className="text-xs font-mono font-bold tabular-nums text-foreground">
          ${equity.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </div>
      </div>
      <div className="w-px h-5 bg-border shrink-0" />
      <div className="shrink-0">
        <div className="text-2xs text-muted-foreground uppercase">Margin</div>
        <div className="text-xs font-mono font-bold tabular-nums text-foreground">
          ${margin.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </div>
      </div>
      <div className="w-px h-5 bg-border shrink-0" />
      <div className="shrink-0">
        <div className="text-2xs text-muted-foreground uppercase">P&L</div>
        <div
          className={cn(
            "text-xs font-mono font-bold tabular-nums",
            pnl >= 0 ? "text-buy" : "text-sell",
          )}
        >
          {pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}
        </div>
      </div>
    </div>
  );
}
