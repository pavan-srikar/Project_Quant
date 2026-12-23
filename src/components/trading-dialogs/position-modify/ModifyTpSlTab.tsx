import { cn, formatCurrency, formatNumber } from "@/lib/utils";
import { Shield, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Position } from "./types";

export interface ModifyTpSlTabProps {
  position: Position;
  tp: string;
  setTp: (val: string) => void;
  sl: string;
  setSl: (val: string) => void;
  saving: boolean;
  isFeedConnected: boolean;
  onModify: () => void;
  onSetBreakeven: () => void;
}

export function ModifyTpSlTab({
  position,
  tp,
  setTp,
  sl,
  setSl,
  saving,
  isFeedConnected,
  onModify,
  onSetBreakeven,
}: ModifyTpSlTabProps) {
  // Risk/reward calculation
  const tpVal = parseFloat(tp);
  const slVal = parseFloat(sl);
  const riskReward =
    !isNaN(tpVal) && !isNaN(slVal) && slVal !== position.entryPrice
      ? Math.abs((tpVal - position.entryPrice) / (position.entryPrice - slVal))
      : null;

  // Estimated P&L at TP/SL — use per-instrument contractSize if available.
  const contractSize = position.contractSize ?? 100000;
  const tpPnl = !isNaN(tpVal)
    ? (position.side === "LONG" ? tpVal - position.entryPrice : position.entryPrice - tpVal) *
      position.quantity *
      contractSize
    : null;
  const slPnl = !isNaN(slVal)
    ? (position.side === "LONG" ? slVal - position.entryPrice : position.entryPrice - slVal) *
      position.quantity *
      contractSize
    : null;

  return (
    <>
      {/* Take Profit */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <Label className="flex items-center gap-1 font-bold tracking-wider">
            <Target className="h-3.5 w-3.5 text-buy" /> Take Profit
          </Label>
          {tpPnl !== null && (
            <span
              className={cn(
                "text-2xs font-mono font-semibold tabular-nums",
                tpPnl >= 0 ? "text-buy" : "text-sell",
              )}
            >
              Est: {tpPnl >= 0 ? "+" : ""}
              {formatCurrency(tpPnl)}
            </span>
          )}
        </div>
        <Input
          type="number"
          value={tp}
          onChange={(e) => setTp(e.target.value)}
          placeholder={position.takeProfit ? String(position.takeProfit) : "Not set"}
          className="font-mono"
          step="0.00001"
        />
        {tp && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setTp("")}
            className="mt-1 h-auto px-0 text-2xs text-muted-foreground hover:bg-transparent hover:text-sell"
          >
            Remove TP
          </Button>
        )}
      </div>

      {/* Stop Loss */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <Label className="flex items-center gap-1 font-bold tracking-wider">
            <Shield className="h-3.5 w-3.5 text-sell" /> Stop Loss
          </Label>
          {slPnl !== null && (
            <span
              className={cn(
                "text-2xs font-mono font-semibold tabular-nums",
                slPnl >= 0 ? "text-buy" : "text-sell",
              )}
            >
              Est: {slPnl >= 0 ? "+" : ""}
              {formatCurrency(slPnl)}
            </span>
          )}
        </div>
        <Input
          type="number"
          value={sl}
          onChange={(e) => setSl(e.target.value)}
          placeholder={position.stopLoss ? String(position.stopLoss) : "Not set"}
          className="font-mono"
          step="0.00001"
        />
        <div className="flex items-center gap-2 mt-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={onSetBreakeven}
            className="h-auto px-0 text-2xs text-muted-foreground hover:bg-transparent hover:text-primary"
          >
            Breakeven ({formatNumber(position.entryPrice, 5)})
          </Button>
          {sl && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSl("")}
              className="h-auto px-0 text-2xs text-muted-foreground hover:bg-transparent hover:text-sell"
            >
              Remove SL
            </Button>
          )}
        </div>
      </div>

      {/* Risk/Reward */}
      {riskReward !== null && (
        <div className="bg-card border border-border rounded-lg p-2.5 text-center">
          <span className="text-2xs font-bold uppercase text-muted-foreground">Risk : Reward</span>
          <span
            className={cn(
              "text-sm font-mono font-bold tabular-nums ml-2",
              riskReward >= 2
                ? "text-buy"
                : riskReward >= 1
                  ? "text-foreground"
                  : "text-sell",
            )}
          >
            1:{riskReward.toFixed(2)}
          </span>
        </div>
      )}

      <Button
        type="button"
        size="lg"
        className="w-full font-bold"
        onClick={onModify}
        disabled={saving || !isFeedConnected}
      >
        {saving ? "Saving..." : !isFeedConnected ? "Disconnected" : "Save Changes"}
      </Button>
    </>
  );
}
