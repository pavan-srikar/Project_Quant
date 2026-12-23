import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Position } from "./types";

export interface PartialCloseTabProps {
  position: Position;
  partialQty: string;
  setPartialQty: (val: string) => void;
  saving: boolean;
  isFeedConnected: boolean;
  onPartialClose: () => void;
  unitLabel: string;
  isFutures: boolean;
}

export function PartialCloseTab({
  position,
  partialQty,
  setPartialQty,
  saving,
  isFeedConnected,
  onPartialClose,
  unitLabel,
  isFutures,
}: PartialCloseTabProps) {
  return (
    <>
      <div>
        <Label className="font-bold tracking-wider">Close Volume ({unitLabel})</Label>
        <Input
          type="number"
          value={partialQty}
          onChange={(e) => setPartialQty(e.target.value)}
          placeholder={`Max: ${position.quantity}`}
          className="mt-1 font-mono"
          step={isFutures ? "1" : "0.01"}
          min={isFutures ? "1" : "0.01"}
          max={position.quantity}
        />
      </div>

      {/* Quick partial close buttons */}
      <div className="grid grid-cols-4 gap-1.5">
        {[25, 50, 75, 100].map((pct) => {
          const rawAmt = (position.quantity * pct) / 100;
          const amt = isFutures
            ? Math.min(position.quantity, Math.max(1, Math.round(rawAmt)))
            : Math.min(position.quantity, Math.max(0.01, Math.round(rawAmt * 100) / 100));
          const displayAmt = isFutures ? String(amt) : amt.toFixed(2);
          return (
            <Button
              key={pct}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPartialQty(displayAmt)}
              className={cn(
                "h-auto flex-col gap-0.5 rounded-md py-2 text-2xs font-medium",
                Math.abs(parseFloat(partialQty) - amt) < 1e-9
                  ? "bg-accent-soft text-accent border-primary/40 font-bold"
                  : "text-muted-foreground",
              )}
            >
              {pct}%
              <div className="text-2xs text-muted-foreground font-mono tabular-nums">
                {displayAmt}
              </div>
            </Button>
          );
        })}
      </div>

      <Button
        type="button"
        variant="sell"
        size="lg"
        className="w-full font-bold"
        onClick={onPartialClose}
        disabled={saving || !partialQty || !isFeedConnected}
      >
        {saving
          ? "Closing..."
          : !isFeedConnected
            ? "Disconnected"
            : `Close ${partialQty || "?"} ${unitLabel}`}
      </Button>
    </>
  );
}
