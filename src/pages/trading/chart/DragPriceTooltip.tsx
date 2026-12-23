import { cn } from "../../../lib/utils.ts";
import type { DragPriceState } from "../useSlTpDrag.ts";

export interface DragPriceTooltipProps {
  dragPrice: DragPriceState | null;
  pipDigits: number;
}

export function DragPriceTooltip({ dragPrice, pipDigits }: DragPriceTooltipProps) {
  if (!dragPrice) return null;

  return (
    <div
      className="absolute left-1/2 -translate-x-1/2 z-20 pointer-events-none"
      style={{ top: dragPrice.y - 32 }}
    >
      <div
        className={cn(
          "px-2 py-1 rounded-sm text-xs font-mono font-bold shadow-panel border",
          dragPrice.field === "TP"
            ? "bg-buy/20 text-buy border-buy/40"
            : "bg-sell/20 text-sell border-sell/40",
        )}
      >
        {dragPrice.field} → {dragPrice.price.toFixed(pipDigits)}
        <span
          className={dragPrice.pnlUsd >= 0 ? "ml-1.5 text-buy" : "ml-1.5 text-sell"}
        >
          {dragPrice.pnlUsd >= 0 ? "+" : ""}${dragPrice.pnlUsd.toFixed(2)}
        </span>
      </div>
    </div>
  );
}
