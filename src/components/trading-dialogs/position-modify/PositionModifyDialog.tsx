import { useState, useEffect } from "react";
import { api } from "../../../services/api";
import { toast } from "../../../services/toast";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";
import { useInstrumentLabels } from "../../../hooks/useInstrumentLabels.ts";
import {
  X,
  TrendingUp,
  TrendingDown,
  SlidersHorizontal,
  ArrowLeftRight,
  WifiOff,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { PositionModifyDialogProps } from "./types";
import { ModifyTpSlTab } from "./ModifyTpSlTab";
import { PartialCloseTab } from "./PartialCloseTab";

export function PositionModifyDialog({
  position,
  onClose,
  onSaved,
  tick,
  isFeedConnected = true,
}: PositionModifyDialogProps) {
  const { formatQty, unitLabel, isFutures, instrumentType } = useInstrumentLabels();
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [partialQty, setPartialQty] = useState("");
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<"modify" | "partial">("modify");

  // BUG-62 FIX: Reinitialize form fields when the selected position changes.
  // Previously used useState() callback which only runs on initial mount,
  // meaning switching positions kept stale TP/SL values.
  useEffect(() => {
    if (position) {
      setTp(position.takeProfit != null ? String(position.takeProfit) : "");
      setSl(position.stopLoss != null ? String(position.stopLoss) : "");
      setPartialQty("");
    }
  }, [position?.id]);

  if (!position) return null;

  const currentPrice = tick
    ? position.side === "LONG"
      ? tick.bid
      : tick.ask
    : position.currentPrice || position.entryPrice;

  const pnlPerUnit =
    position.side === "LONG"
      ? currentPrice - position.entryPrice
      : position.entryPrice - currentPrice;

  const handleModify = async () => {
    if (!isFeedConnected) {
      toast.error("No Data Feed", "Cannot modify positions while disconnected from the data feed");
      return;
    }
    const mods: { takeProfit?: number | null; stopLoss?: number | null } = {};
    // Empty string means "remove this level". Non-empty means "set to this value".
    // We only send the field if it actually changed from the persisted value.
    if (tp.trim() === "" && position.takeProfit != null) {
      mods.takeProfit = null; // removal
    } else if (tp.trim() !== "") {
      const parsedTp = parseFloat(tp);
      if (!Number.isFinite(parsedTp) || parsedTp <= 0) {
        toast.warning("Invalid Take Profit", "Take Profit must be a positive number");
        return;
      }
      if (parsedTp !== position.takeProfit) mods.takeProfit = parsedTp;
    }
    if (sl.trim() === "" && position.stopLoss != null) {
      mods.stopLoss = null; // removal
    } else if (sl.trim() !== "") {
      const parsedSl = parseFloat(sl);
      if (!Number.isFinite(parsedSl) || parsedSl <= 0) {
        toast.warning("Invalid Stop Loss", "Stop Loss must be a positive number");
        return;
      }
      if (parsedSl !== position.stopLoss) mods.stopLoss = parsedSl;
    }
    if (Object.keys(mods).length === 0) {
      toast.info("No Changes", "No modifications to apply");
      return;
    }
    setSaving(true);
    try {
      await api.modifyPosition(position.id, mods);
      toast.success("Position Modified", "TP/SL updated successfully");
      onSaved();
      onClose();
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      if (e?.code === "REQUEST_TIMEOUT") {
        toast.error(
          "Request Timed Out",
          "The server didn't respond in time. Check your connection and try again.",
        );
      } else {
        toast.error("Modify Failed", e.message || "Could not modify position");
      }
    } finally {
      setSaving(false);
    }
  };

  const handlePartialClose = async () => {
    if (!isFeedConnected) {
      toast.error("No Data Feed", "Cannot close positions while disconnected from the data feed");
      return;
    }
    const qty = parseFloat(partialQty);
    if (isNaN(qty) || qty <= 0 || qty > position.quantity) {
      toast.warning("Invalid Quantity", `Enter a value between 0.01 and ${position.quantity}`);
      return;
    }
    setSaving(true);
    try {
      await api.closePosition(position.id, qty);
      toast.success("Partial Close", `Closed ${formatQty(qty)} of ${formatQty(position.quantity)}`);
      onSaved();
      onClose();
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      if (e?.code === "REQUEST_TIMEOUT") {
        toast.error(
          "Request Timed Out",
          "The server didn't respond in time. Check your connection and try again.",
        );
      } else {
        toast.error("Close Failed", e.message || "Could not partially close position");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSetBreakeven = () => {
    setSl(String(position.entryPrice));
    toast.info("Breakeven", "Stop Loss set to entry price — click Save to apply");
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        hideClose
        className="max-w-md gap-0 overflow-hidden rounded-xl bg-background p-0"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border bg-secondary px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div
              className={cn(
                "rounded-lg border p-2",
                position.side === "LONG"
                  ? "border-primary/30 bg-primary/15 text-primary"
                  : "border-destructive/30 bg-destructive/15 text-destructive",
              )}
            >
              {position.side === "LONG" ? (
                <TrendingUp className="h-4 w-4" />
              ) : (
                <TrendingDown className="h-4 w-4" />
              )}
            </div>
            <div>
              <DialogTitle className="text-sm font-bold text-foreground">
                Modify {position.symbolName}
              </DialogTitle>
              <DialogDescription className="text-[11px] text-muted-foreground">
                {position.side} {position.quantity} @ {formatNumber(position.entryPrice, 5)}
              </DialogDescription>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Current Status */}
        <div className="grid grid-cols-3 gap-3 border-b border-border bg-background px-5 py-3 text-center">
          <div>
            <div className="text-[10px] font-semibold uppercase text-muted-foreground">Current</div>
            <div className="font-mono text-sm font-bold text-foreground">
              {formatNumber(currentPrice, 5)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase text-muted-foreground">P&L</div>
            <div
              className={cn(
                "font-mono text-sm font-bold",
                (position.unrealizedPnl || 0) >= 0 ? "text-success" : "text-destructive",
              )}
            >
              {(position.unrealizedPnl || 0) >= 0 ? "+" : ""}
              {formatCurrency(position.unrealizedPnl || 0)}
            </div>
          </div>
          {instrumentType === "FOREX" && (
            <div>
              <div className="text-[10px] font-semibold uppercase text-muted-foreground">Pips</div>
              <div
                className={cn(
                  "font-mono text-sm font-bold",
                  pnlPerUnit >= 0 ? "text-success" : "text-destructive",
                )}
              >
                {(pnlPerUnit * 10000).toFixed(1)}
              </div>
            </div>
          )}
        </div>

        {/* Disconnected warning */}
        {!isFeedConnected && (
          <div className="mx-5 mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-center">
            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-destructive">
              <WifiOff className="h-3.5 w-3.5" />
              Data Feed Disconnected
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Modifications disabled until connection is restored
            </p>
          </div>
        )}

        {/* Tabs */}
        <div className="flex border-b border-border bg-secondary">
          <button
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition-colors",
              activeTab === "modify"
                ? "border-b-2 border-primary bg-muted/30 text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setActiveTab("modify")}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Modify TP/SL
          </button>
          <button
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition-colors",
              activeTab === "partial"
                ? "border-b-2 border-primary bg-muted/30 text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setActiveTab("partial")}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> Partial Close
          </button>
        </div>

        {/* Content */}
        <div className="space-y-3.5 bg-background px-5 py-4">
          {activeTab === "modify" && (
            <ModifyTpSlTab
              position={position}
              tp={tp}
              setTp={setTp}
              sl={sl}
              setSl={setSl}
              saving={saving}
              isFeedConnected={isFeedConnected}
              onModify={handleModify}
              onSetBreakeven={handleSetBreakeven}
            />
          )}

          {activeTab === "partial" && (
            <PartialCloseTab
              position={position}
              partialQty={partialQty}
              setPartialQty={setPartialQty}
              saving={saving}
              isFeedConnected={isFeedConnected}
              onPartialClose={handlePartialClose}
              unitLabel={unitLabel}
              isFutures={isFutures}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
