import { useState } from "react";
import { X, Scissors } from "lucide-react";
import { formatNumber, formatCurrency, formatDate, cn } from "../../lib/utils.ts";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";

interface PositionRow {
  id: string;
  symbolName: string;
  side: "LONG" | "SHORT" | string;
  quantity: number;
  entryPrice: number;
  currentPrice?: number | null;
  unrealizedPnl: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  openedAt: string | Date;
}

export function PositionsTable({
  positions,
  onClose,
  onModify,
  onPartialClose,
  onSelectSymbol,
}: {
  positions: PositionRow[];
  onClose: (id: string) => void;
  onModify?: (p: PositionRow) => void;
  onPartialClose?: (id: string, quantity: number) => void;
  onSelectSymbol?: (symbolName: string) => void;
}) {
  const [partialCloseId, setPartialCloseId] = useState<string | null>(null);
  const [partialQty, setPartialQty] = useState("");

  if (positions.length === 0) {
    return <EmptyState message="No open positions" />;
  }

  const handlePartialSubmit = (positionId: string, maxQty: number) => {
    const qty = parseFloat(partialQty);
    if (!qty || qty <= 0 || qty >= maxQty) return;
    onPartialClose?.(positionId, qty);
    setPartialCloseId(null);
    setPartialQty("");
  };

  return (
    <Table>
      <TableHeader className="sticky top-0 z-10 bg-card">
        <TableRow>
          <TableHead>Symbol</TableHead>
          <TableHead>Side</TableHead>
          <TableHead>Qty</TableHead>
          <TableHead>Entry</TableHead>
          <TableHead>Current</TableHead>
          <TableHead>P&amp;L</TableHead>
          <TableHead>SL</TableHead>
          <TableHead>TP</TableHead>
          <TableHead>Time</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {positions.map((p) => (
          <TableRow
            key={p.id}
            className={onSelectSymbol ? "cursor-pointer" : undefined}
            onClick={() => onSelectSymbol?.(p.symbolName)}
            onKeyDown={(e) => {
              if (!onSelectSymbol) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectSymbol(p.symbolName);
              }
            }}
            tabIndex={onSelectSymbol ? 0 : undefined}
          >
            <TableCell className="font-bold text-foreground">{p.symbolName}</TableCell>
            <TableCell>
              <Badge variant={p.side === "LONG" ? "buy" : "sell"} className="font-bold">
                {p.side}
              </Badge>
            </TableCell>
            <TableCell className="font-mono text-foreground">{p.quantity}</TableCell>
            <TableCell className="font-mono text-foreground">{formatNumber(p.entryPrice, 5)}</TableCell>
            <TableCell className="font-mono text-foreground">
              {p.currentPrice ? formatNumber(p.currentPrice, 5) : "--"}
            </TableCell>
            <TableCell
              className={cn(
                "font-mono font-bold",
                p.unrealizedPnl >= 0 ? "text-buy" : "text-sell",
              )}
            >
              {p.unrealizedPnl >= 0 ? "+" : ""}
              {formatCurrency(p.unrealizedPnl)}
            </TableCell>
            <TableCell className="font-mono text-sell">
              {p.stopLoss ? formatNumber(p.stopLoss, 5) : "--"}
            </TableCell>
            <TableCell className="font-mono text-buy">
              {p.takeProfit ? formatNumber(p.takeProfit, 5) : "--"}
            </TableCell>
            <TableCell className="text-muted-foreground font-mono text-xs">
              {formatDate(p.openedAt)}
            </TableCell>
            <TableCell>
              {partialCloseId === p.id ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    value={partialQty}
                    onChange={(e) => setPartialQty(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    placeholder={`Max ${p.quantity}`}
                    min={0.01}
                    max={p.quantity - 0.01}
                    step="any"
                    className="w-16 h-6 px-1.5 font-mono"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handlePartialSubmit(p.id, p.quantity);
                      if (e.key === "Escape") {
                        setPartialCloseId(null);
                        setPartialQty("");
                      }
                    }}
                  />
                  <Button
                    variant="warning"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePartialSubmit(p.id, p.quantity);
                    }}
                  >
                    Go
                  </Button>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    aria-label="Cancel partial close"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPartialCloseId(null);
                      setPartialQty("");
                    }}
                  >
                    <X className="h-3 w-3" />
                  </IconButton>
                </div>
              ) : (
                <div className="flex gap-1.5 justify-end">
                  {onModify && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onModify(p);
                      }}
                    >
                      Modify
                    </Button>
                  )}
                  {onPartialClose && p.quantity > 1 && (
                    <Button
                      variant="warning"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPartialCloseId(p.id);
                        setPartialQty("");
                      }}
                      title="Partial Close"
                    >
                      <Scissors className="h-3 w-3" /> Partial
                    </Button>
                  )}
                  <Button
                    variant="sell"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose(p.id);
                    }}
                  >
                    Close
                  </Button>
                </div>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
