import { cn, formatCurrency, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { TrendingUp, TrendingDown } from "lucide-react";
import { useInstrumentLabels } from "../../hooks/useInstrumentLabels.ts";

interface OrderConfirmDialogProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  order: {
    symbol: string;
    side: "BUY" | "SELL";
    type: string;
    quantity: number;
    price?: number;
    stopPrice?: number;
    takeProfit?: number;
    stopLoss?: number;
  } | null;
  tick?: { bid: number; ask: number };
  symbolInfo?: {
    digits?: number;
    pip?: number;
    contractSize?: number;
    marginPercent?: number;
    commission?: number;
    [key: string]: unknown;
  } | null;
  loading?: boolean;
}

export function OrderConfirmDialog({
  isOpen,
  onConfirm,
  onCancel,
  order,
  tick,
  symbolInfo,
  loading,
}: OrderConfirmDialogProps) {
  const { formatQty } = useInstrumentLabels();
  if (!isOpen || !order) return null;

  const executionPrice =
    order.type === "MARKET"
      ? order.side === "BUY"
        ? tick?.ask
        : tick?.bid
      : order.price || order.stopPrice;

  const contractSize = symbolInfo?.contractSize || 1;
  const notional =
    executionPrice && symbolInfo ? order.quantity * contractSize * executionPrice : null;

  const marginRequired =
    notional != null && symbolInfo
      ? notional * ((symbolInfo.marginPercent ?? 100) / 100)
      : null;

  const commission =
    notional != null && symbolInfo ? notional * (symbolInfo.commission ?? 0.001) : null;

  const tpPnl =
    order.takeProfit && executionPrice
      ? (order.side === "BUY"
          ? order.takeProfit - executionPrice
          : executionPrice - order.takeProfit) *
        order.quantity *
        contractSize
      : null;

  const slPnl =
    order.stopLoss && executionPrice
      ? (order.side === "BUY" ? order.stopLoss - executionPrice : executionPrice - order.stopLoss) *
        order.quantity *
        contractSize
      : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="max-w-sm gap-0 overflow-hidden rounded-xl bg-background p-0">
        <div
          className={cn(
            "flex items-center justify-between border-b px-5 py-3.5 pr-10",
            order.side === "BUY"
              ? "border-success/20 bg-success/10 text-success"
              : "border-destructive/20 bg-destructive/10 text-destructive",
          )}
        >
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
            {order.side === "BUY" ? (
              <TrendingUp className="h-4 w-4 text-success" />
            ) : (
              <TrendingDown className="h-4 w-4 text-destructive" />
            )}
            Confirm {order.side} Order
          </DialogTitle>
          <DialogDescription className="sr-only">
            Review and confirm your {order.side.toLowerCase()} order
          </DialogDescription>
          <span className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {order.type}
          </span>
        </div>

        <div className="space-y-2.5 bg-background px-5 py-4 text-sm">
          <Row label="Symbol" value={order.symbol} bold />
          <Row
            label="Side"
            value={order.side}
            valueClass={order.side === "BUY" ? "text-success" : "text-destructive"}
          />
          <Row label="Type" value={order.type} />
          <Row label="Volume" value={formatQty(order.quantity)} />
          {executionPrice && <Row label="Price" value={formatNumber(executionPrice, 5)} />}
          {order.takeProfit && (
            <Row
              label="Take Profit"
              value={formatNumber(order.takeProfit, 5)}
              extra={
                tpPnl !== null ? `(${tpPnl >= 0 ? "+" : ""}${formatCurrency(tpPnl)})` : undefined
              }
              valueClass="text-success"
            />
          )}
          {order.stopLoss && (
            <Row
              label="Stop Loss"
              value={formatNumber(order.stopLoss, 5)}
              extra={
                slPnl !== null ? `(${slPnl >= 0 ? "+" : ""}${formatCurrency(slPnl)})` : undefined
              }
              valueClass="text-destructive"
            />
          )}
          {marginRequired !== null && (
            <Row label="Margin Required" value={formatCurrency(marginRequired)} />
          )}
          {commission !== null && <Row label="Commission" value={formatCurrency(commission)} />}
        </div>

        <div className="flex gap-2.5 border-t border-border bg-secondary px-5 py-3.5">
          <Button
            variant="outline"
            className="h-9 flex-1 rounded-lg border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            className={cn(
              "h-9 flex-1 rounded-lg text-xs font-bold shadow-md transition-all",
              order.side === "BUY"
                ? "bg-buy text-background hover:bg-buy/90"
                : "bg-sell text-destructive-foreground hover:bg-sell/90",
            )}
            onClick={onConfirm}
            loading={loading}
            disabled={loading}
          >
            {loading ? "Placing..." : `Confirm ${order.side}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  value,
  valueClass,
  bold,
  extra,
}: {
  label: string;
  value: string;
  valueClass?: string;
  bold?: boolean;
  extra?: string;
}) {
  return (
    <div className="flex items-center justify-between py-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={cn(
          "font-mono text-xs text-foreground",
          valueClass,
          bold && "text-sm font-semibold text-foreground",
        )}
      >
        {value}
        {extra && <span className="ml-1 text-[10px] opacity-80">{extra}</span>}
      </span>
    </div>
  );
}
