import { useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LOT_PRESETS } from "./types";

export interface MobileOrderTabProps {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  accountBalance: number;
  openPositionCount: number;
  onPlaceOrder: (order: {
    side: "BUY" | "SELL";
    quantity: number;
    type: "MARKET" | "LIMIT" | "STOP";
    price?: number;
    stopLoss?: number;
    takeProfit?: number;
    symbol: string;
    accountId?: string;
  }) => void;
}

export function MobileOrderTab({
  symbol,
  bid,
  ask,
  spread,
  accountBalance,
  openPositionCount,
  onPlaceOrder,
}: MobileOrderTabProps) {
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT" | "STOP">("MARKET");
  const [quantity, setQuantity] = useState(0.1);
  const [limitPrice, setLimitPrice] = useState<string>("");
  const [stopLoss, setStopLoss] = useState<string>("");
  const [takeProfit, setTakeProfit] = useState<string>("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleOrder = (side: "BUY" | "SELL") => {
    onPlaceOrder({
      side,
      quantity,
      type: orderType,
      symbol,
      price: orderType !== "MARKET" && limitPrice ? Number(limitPrice) : undefined,
      stopLoss: stopLoss ? Number(stopLoss) : undefined,
      takeProfit: takeProfit ? Number(takeProfit) : undefined,
    });
  };

  return (
    <div className="p-3 space-y-3">
      {/* Symbol + Spread */}
      <div className="flex items-center justify-between">
        <span className="text-sm font-bold text-foreground">{symbol}</span>
        <span className="text-xs text-muted-foreground">
          Spread: <span className="text-warning">{spread.toFixed(1)} pts</span>
        </span>
      </div>

      {/* Order type selector */}
      <div className="flex gap-1.5">
        {(["MARKET", "LIMIT", "STOP"] as const).map((t) => (
          <Button
            key={t}
            variant={orderType === t ? "default" : "secondary"}
            size="default"
            onClick={() => setOrderType(t)}
            className="flex-1"
          >
            {t}
          </Button>
        ))}
      </div>

      {/* Limit/Stop price input */}
      {orderType !== "MARKET" && (
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">
            {orderType === "LIMIT" ? "Limit Price" : "Stop Price"}
          </label>
          <Input
            type="number"
            step="any"
            value={limitPrice}
            onChange={(e) => setLimitPrice(e.target.value)}
            placeholder={bid.toFixed(5)}
            className="h-9 font-mono text-center"
          />
        </div>
      )}

      {/* Lot size presets */}
      <div>
        <label className="text-xs text-muted-foreground mb-1.5 block">
          Lot Size: <span className="text-foreground font-mono">{quantity}</span>
        </label>
        <div className="grid grid-cols-3 min-[400px]:grid-cols-6 gap-1.5">
          {LOT_PRESETS.map((lot) => (
            <Button
              key={lot}
              variant={quantity === lot ? "default" : "secondary"}
              size="sm"
              onClick={() => setQuantity(lot)}
              className={cn(
                "font-mono active:scale-95",
                quantity === lot && "ring-1 ring-primary",
              )}
            >
              {lot}
            </Button>
          ))}
        </div>
        {/* Custom input */}
        <Input
          type="number"
          step="0.01"
          min="0.01"
          value={quantity}
          onChange={(e) => setQuantity(Number(e.target.value) || 0.01)}
          className="mt-2 h-9 font-mono text-center"
        />
      </div>

      {/* Advanced (SL/TP) toggle */}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setShowAdvanced(!showAdvanced)}
        className="w-full text-xs text-muted-foreground"
      >
        {showAdvanced ? "▾ Hide SL/TP" : "▸ Set Stop Loss / Take Profit"}
      </Button>

      {showAdvanced && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-sell mb-1 block">Stop Loss</label>
            <Input
              type="number"
              step="any"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              placeholder="Optional"
              className="h-8 font-mono text-center border-destructive/30"
            />
          </div>
          <div>
            <label className="text-xs text-buy mb-1 block">Take Profit</label>
            <Input
              type="number"
              step="any"
              value={takeProfit}
              onChange={(e) => setTakeProfit(e.target.value)}
              placeholder="Optional"
              className="h-8 font-mono text-center border-buy/30"
            />
          </div>
        </div>
      )}

      {/* BUY / SELL buttons — large touch targets */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="sell"
          onClick={() => handleOrder("SELL")}
          className="h-auto flex-col py-3 font-bold active:scale-[0.98]"
        >
          <div className="text-lg">SELL</div>
          <div className="text-xs font-mono opacity-80">{bid.toFixed(5)}</div>
        </Button>
        <Button
          variant="buy"
          onClick={() => handleOrder("BUY")}
          className="h-auto flex-col py-3 font-bold active:scale-[0.98]"
        >
          <div className="text-lg">BUY</div>
          <div className="text-xs font-mono opacity-80">{ask.toFixed(5)}</div>
        </Button>
      </div>

      {/* Account info */}
      <div className="flex justify-between text-xs text-muted-foreground pt-1">
        <span>
          Balance: ${accountBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </span>
        <span>Open: {openPositionCount} pos</span>
      </div>
    </div>
  );
}
