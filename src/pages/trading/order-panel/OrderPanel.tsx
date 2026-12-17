import { useState } from "react";
import { usePlaceOrder } from "../../../services/queries.ts";
import { useTradingStore } from "../../../services/store.tsx";
import { readTraderPrefs } from "../../../hooks/useTraderPreferences.ts";
import { DisconnectedTradingBanner } from "../../../components/ConnectionIndicator.tsx";
import type { PlaceOrderInput } from "../../../services/schemas.ts";
import { toast } from "../../../services/toast.ts";
import { cn } from "@/lib/utils";
import type { OrderPanelProps } from "./types";
import { OrderPanelHeader } from "./OrderPanelHeader";
import { OrderSideSelector } from "./OrderSideSelector";
import { OrderQuantityInput } from "./OrderQuantityInput";
import { OrderRiskAnalysis } from "./OrderRiskAnalysis";

const SPOT_ORDER_TYPE = "MARKET" as const;

export function OrderPanel({
  symbol,
  symbolInfo,
  tick,
  accountId,
  oneClick,
  onToggleOneClick,
  onConfirmOrder,
  accountBalance,
  isFeedConnected = true,
  soundMuted,
  onToggleMute,
  onOrderSuccess,
}: OrderPanelProps) {
  const storeTick = useTradingStore((s) => (tick !== undefined ? undefined : s.ticks[symbol]));
  const activeTick = tick ?? storeTick;
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [quantity, setQuantity] = useState(() => {
    const prefs = readTraderPrefs();
    const raw = prefs.defaultQty;
    if (raw) {
      const n = parseFloat(raw);
      if (Number.isFinite(n) && n > 0) return String(Math.round(n * 100) / 100);
    }
    return "0.1";
  });
  const [takeProfit, setTakeProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");

  const placeOrder = usePlaceOrder();

  const handleSubmit = () => {
    if (!isFeedConnected) {
      toast.warning("No Data Feed", "Cannot place orders while disconnected from the data feed");
      return;
    }
    if (!accountId) {
      toast.warning("No Account", "Please select a trading account first");
      return;
    }
    const qty = parseFloat(quantity);
    if (isNaN(qty) || qty <= 0) {
      toast.warning("Invalid Quantity", "Quantity must be a positive number");
      return;
    }
    if (qty > 1000) {
      toast.warning("Invalid Quantity", "Maximum quantity is 1000 lots");
      return;
    }

    const input: PlaceOrderInput = {
      accountId,
      symbol,
      side,
      type: SPOT_ORDER_TYPE,
      quantity: qty,
    };

    if (takeProfit) input.takeProfit = parseFloat(takeProfit) || undefined;
    if (stopLoss) input.stopLoss = parseFloat(stopLoss) || undefined;

    const doSubmit = () =>
      placeOrder.mutateAsync(input, {
        onSuccess: () => {
          toast.success("Order Sent", `${side} ${qty} ${symbol} (${SPOT_ORDER_TYPE})`);
          onOrderSuccess?.();
        },
        onError: (err: unknown) => {
          const e = err as {
            error?: { code?: string; message?: string };
            message?: string;
            code?: string;
          };
          const code = e?.error?.code ?? e?.code;
          const msg = e?.error?.message || e?.message || "Failed to place order";
          if (code === "ACCOUNT_PASSED") {
            toast.success("Account Passed!", msg);
          } else if (code === "ACCOUNT_FAILED") {
            toast.error("Account Failed", msg);
          } else if (code === "REQUEST_TIMEOUT") {
            toast.error(
              "Order Timed Out",
              "The server didn't respond in time. Check your connection and try again.",
            );
          } else {
            toast.error("Order Failed", msg);
          }
        },
      });

    if (oneClick) {
      doSubmit().catch(() => {});
      return;
    }

    if (onConfirmOrder) {
      onConfirmOrder({
        accountId,
        symbol,
        side,
        type: SPOT_ORDER_TYPE,
        quantity: qty,
        takeProfit: input.takeProfit,
        stopLoss: input.stopLoss,
        _submit: doSubmit,
      });
      return;
    }

    doSubmit().catch(() => {});
  };

  return (
    <div className="flex flex-col h-full bg-[#131722]" data-testid="order-form">
      <OrderPanelHeader
        symbol={symbol}
        soundMuted={soundMuted}
        onToggleMute={onToggleMute}
        oneClick={oneClick}
        onToggleOneClick={onToggleOneClick}
      />

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {/* Side Selection & Spot v1 MARKET Badge */}
        <OrderSideSelector
          side={side}
          onSelectSide={setSide}
          orderType={SPOT_ORDER_TYPE}
          onSelectOrderType={() => {}}
          tick={activeTick}
        />

        {/* Quantity */}
        <OrderQuantityInput quantity={quantity} setQuantity={setQuantity} />

        {/* TP / SL */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-neutral-400 uppercase tracking-wider font-semibold">
              Take Profit
            </label>
            <input
              type="number"
              value={takeProfit}
              onChange={(e) => setTakeProfit(e.target.value)}
              className="w-full mt-1 text-sm font-mono rounded-lg bg-[#131722] border border-[#2a2e39] text-neutral-100 px-3 py-1.5 outline-none focus:border-[#2962ff] transition-colors"
              step="0.00001"
            />
          </div>
          <div>
            <label className="text-[10px] text-neutral-400 uppercase tracking-wider font-semibold">
              Stop Loss
            </label>
            <input
              type="number"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              className="w-full mt-1 text-sm font-mono rounded-lg bg-[#131722] border border-[#2a2e39] text-neutral-100 px-3 py-1.5 outline-none focus:border-[#2962ff] transition-colors"
              step="0.00001"
            />
          </div>
        </div>

        {/* Risk & Margin Analysis */}
        <OrderRiskAnalysis
          symbolInfo={symbolInfo}
          tick={activeTick}
          side={side}
          quantity={quantity}
          stopLoss={stopLoss}
          takeProfit={takeProfit}
          accountBalance={accountBalance}
        />

        {!isFeedConnected && <DisconnectedTradingBanner />}
        <button
          type="button"
          className={cn(
            "w-full h-11 rounded-lg font-bold text-sm text-white shadow-lg transition-all flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed",
            side === "BUY"
              ? "bg-[#0ecb81] hover:bg-[#0ecb81]/90 shadow-[#0ecb81]/25"
              : "bg-[#f6465d] hover:bg-[#f6465d]/90 shadow-[#f6465d]/25",
          )}
          onClick={handleSubmit}
          disabled={!accountId || placeOrder.isPending || !isFeedConnected}
        >
          {!isFeedConnected
            ? "Disconnected — Trading Disabled"
            : placeOrder.isPending
              ? "Placing…"
              : `${side === "BUY" ? "Buy" : "Sell"} ${quantity} ${symbol}`}
        </button>

        {placeOrder.isError && (
          <p className="text-[#f6465d] text-xs mt-1 p-2 bg-[#f6465d]/10 border border-[#f6465d]/20 rounded-lg">
            {(placeOrder.error as { message?: string } | null)?.message || "Order failed"}
          </p>
        )}
        {placeOrder.isSuccess && (
          <p className="text-[#0ecb81] text-xs mt-1 p-2 bg-[#0ecb81]/10 border border-[#0ecb81]/20 rounded-lg">
            Order placed successfully
          </p>
        )}
      </div>
    </div>
  );
}
