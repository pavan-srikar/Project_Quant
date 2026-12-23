import { TrendingDown, TrendingUp } from "lucide-react";
import { cn, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export interface OrderSideSelectorProps {
  side: "BUY" | "SELL";
  onSelectSide: (side: "BUY" | "SELL") => void;
  orderType: "MARKET" | "LIMIT" | "STOP";
  onSelectOrderType: (type: "MARKET" | "LIMIT" | "STOP") => void;
  tick?: { bid: number; ask: number; timestamp: number };
}

export function OrderSideSelector({
  side,
  onSelectSide,
  orderType,
  onSelectOrderType,
  tick,
}: OrderSideSelectorProps) {
  return (
    <>
      {/* Side Selection */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant={side === "BUY" ? "buy" : "outline"}
          className={cn("h-10 gap-1.5 font-bold", side !== "BUY" && "text-muted-foreground")}
          onClick={() => onSelectSide("BUY")}
        >
          <TrendingUp className="h-3.5 w-3.5" />
          BUY {tick ? formatNumber(tick.ask, 5) : ""}
        </Button>
        <Button
          type="button"
          variant={side === "SELL" ? "sell" : "outline"}
          className={cn("h-10 gap-1.5 font-bold", side !== "SELL" && "text-muted-foreground")}
          onClick={() => onSelectSide("SELL")}
        >
          <TrendingDown className="h-3.5 w-3.5" />
          SELL {tick ? formatNumber(tick.bid, 5) : ""}
        </Button>
      </div>

      {/* Order Type (Spot v1 supports MARKET only) */}
      <div>
        <label className="text-2xs text-muted-foreground uppercase tracking-wider font-semibold">
          Order Type (Spot 1× Long-Only)
        </label>
        <div className="mt-1">
          <Button
            type="button"
            variant={orderType === "MARKET" ? "default" : "outline"}
            size="sm"
            className={cn("w-full font-semibold", orderType !== "MARKET" && "text-muted-foreground")}
            onClick={() => onSelectOrderType("MARKET")}
          >
            MARKET
          </Button>
        </div>
      </div>
    </>
  );
}
