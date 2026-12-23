import { useState, useEffect } from "react";
import { api } from "../../services/api";
import { toast } from "../../services/toast";
import { formatNumber } from "@/lib/utils";
import { X, SlidersHorizontal } from "lucide-react";
import { useInstrumentLabels } from "../../hooks/useInstrumentLabels.ts";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

interface OrderModifyDialogProps {
  order: {
    id: string;
    symbolName: string;
    side: string;
    type: string;
    quantity: number;
    price?: number | null;
    stopPrice?: number | null;
    takeProfit?: number | null;
    stopLoss?: number | null;
  } | null;
  onClose: () => void;
  onSaved: () => void;
  tick?: { bid: number; ask: number };
}

export function OrderModifyDialog({ order, onClose, onSaved, tick }: OrderModifyDialogProps) {
  const { unitLabelCap, isFutures } = useInstrumentLabels();
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("");
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (order) {
      setPrice(
        order.price != null
          ? String(order.price)
          : order.stopPrice != null
            ? String(order.stopPrice)
            : "",
      );
      setQuantity(String(order.quantity));
      setTp(order.takeProfit != null ? String(order.takeProfit) : "");
      setSl(order.stopLoss != null ? String(order.stopLoss) : "");
    }
  }, [order?.id]);

  if (!order) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      const modifications: {
        price?: number;
        stopPrice?: number;
        quantity?: number;
        takeProfit?: number | null;
        stopLoss?: number | null;
      } = {};
      const newPrice = parseFloat(price);
      const newQty = parseFloat(quantity);
      const tpTrim = tp.trim();
      const slTrim = sl.trim();
      const newTp = tpTrim !== "" ? parseFloat(tpTrim) : null;
      const newSl = slTrim !== "" ? parseFloat(slTrim) : null;

      if (newTp !== null && (!Number.isFinite(newTp) || newTp <= 0)) {
        toast.warning("Invalid Take Profit", "Take Profit must be a positive number");
        setSaving(false);
        return;
      }
      if (newSl !== null && (!Number.isFinite(newSl) || newSl <= 0)) {
        toast.warning("Invalid Stop Loss", "Stop Loss must be a positive number");
        setSaving(false);
        return;
      }

      if (Number.isFinite(newPrice) && newPrice > 0) {
        if (order.type === "STOP") {
          if (newPrice !== order.stopPrice) modifications.stopPrice = newPrice;
        } else if (newPrice !== order.price) {
          modifications.price = newPrice;
        }
      }
      if (Number.isFinite(newQty) && newQty > 0 && newQty !== order.quantity)
        modifications.quantity = newQty;
      if (tpTrim !== "" && newTp !== null && newTp !== order.takeProfit) modifications.takeProfit = newTp;
      if (slTrim !== "" && newSl !== null && newSl !== order.stopLoss) modifications.stopLoss = newSl;
      if (tpTrim === "" && order.takeProfit != null) modifications.takeProfit = null;
      if (slTrim === "" && order.stopLoss != null) modifications.stopLoss = null;

      if (Object.keys(modifications).length === 0) {
        toast.info("No Changes", "No modifications to apply");
        setSaving(false);
        return;
      }

      await api.modifyOrder(order.id, modifications);
      toast.success("Order Modified", "Pending order has been updated");
      onSaved();
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      if (e?.code === "REQUEST_TIMEOUT") {
        toast.error(
          "Request Timed Out",
          "The server didn't respond in time. Check your connection and try again.",
        );
      } else {
        toast.error("Modify Failed", e?.message || "Could not modify order");
      }
    } finally {
      setSaving(false);
    }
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
        className="max-w-sm gap-0 overflow-hidden rounded-lg bg-background p-0"
      >
        <div className="flex items-center justify-between border-b border-border bg-secondary px-5 py-3.5">
          <DialogTitle className="flex items-center gap-2 text-sm font-bold text-foreground">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            Modify {order.side} {order.type} — {order.symbolName}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Modify the price, quantity, take profit, and stop loss for this order
          </DialogDescription>
          <IconButton variant="ghost" size="md" onClick={onClose} aria-label="Close">
            <X />
          </IconButton>
        </div>

        <div className="space-y-3.5 bg-background px-5 py-4">
          <div>
            <Label>Price</Label>
            <Input
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="mt-1 font-mono"
              step="0.00001"
            />
          </div>
          <div>
            <Label>Quantity ({unitLabelCap})</Label>
            <Input
              type="number"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="mt-1 font-mono"
              step={isFutures ? "1" : "0.01"}
              min={isFutures ? "1" : "0.01"}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>Take Profit</Label>
              <Input
                type="number"
                value={tp}
                onChange={(e) => setTp(e.target.value)}
                className="mt-1 font-mono"
                step="0.00001"
              />
            </div>
            <div>
              <Label>Stop Loss</Label>
              <Input
                type="number"
                value={sl}
                onChange={(e) => setSl(e.target.value)}
                className="mt-1 font-mono"
                step="0.00001"
              />
            </div>
          </div>

          {tick && (
            <div className="flex gap-4 pt-1 text-xs text-muted-foreground">
              <span>
                Bid:{" "}
                <span className="font-mono font-semibold tabular-nums text-destructive">
                  {formatNumber(tick.bid, 5)}
                </span>
              </span>
              <span>
                Ask:{" "}
                <span className="font-mono font-semibold tabular-nums text-success">
                  {formatNumber(tick.ask, 5)}
                </span>
              </span>
            </div>
          )}
        </div>

        <div className="flex gap-2 border-t border-border bg-secondary px-5 py-3.5">
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="flex-1 text-muted-foreground"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="lg"
            className="flex-1 font-bold"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
