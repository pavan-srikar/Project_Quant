import { formatNumber, formatDate, cn } from "../../lib/utils.ts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

interface OrderRow {
  id: string;
  symbolName: string;
  side: "BUY" | "SELL" | string;
  type: string;
  quantity: number;
  price?: number | null;
  stopPrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  status: string;
  createdAt: string | Date;
}

export function OrdersTable({
  orders,
  onCancel,
  onModify,
  onSelectSymbol,
}: {
  orders: OrderRow[];
  onCancel: (id: string) => void;
  onModify?: (order: OrderRow) => void;
  onSelectSymbol?: (symbolName: string) => void;
}) {
  if (orders.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        No pending orders
      </div>
    );
  }

  return (
    <Table>
      <TableHeader className="sticky top-0 z-10 bg-card">
        <TableRow>
          <TableHead>Symbol</TableHead>
          <TableHead>Side</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Qty</TableHead>
          <TableHead>Price</TableHead>
          <TableHead>SL</TableHead>
          <TableHead>TP</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Time</TableHead>
          <TableHead></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((o) => (
          <TableRow
            key={o.id}
            className={cn(onSelectSymbol ? "cursor-pointer" : undefined)}
            onClick={() => onSelectSymbol?.(o.symbolName)}
            onKeyDown={(e) => {
              if (!onSelectSymbol) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectSymbol(o.symbolName);
              }
            }}
            tabIndex={onSelectSymbol ? 0 : undefined}
          >
            <TableCell className="font-bold text-foreground">{o.symbolName}</TableCell>
            <TableCell>
              <Badge variant={o.side === "BUY" ? "buy" : "sell"} className="font-bold">
                {o.side}
              </Badge>
            </TableCell>
            <TableCell>
              <Badge variant="secondary" className="uppercase">
                {o.type}
              </Badge>
            </TableCell>
            <TableCell className="font-mono text-foreground">{o.quantity}</TableCell>
            <TableCell className="font-mono text-foreground">
              {o.price
                ? formatNumber(o.price, 5)
                : o.stopPrice
                  ? formatNumber(o.stopPrice, 5)
                  : "MKT"}
            </TableCell>
            <TableCell className="font-mono text-sell">
              {o.stopLoss ? formatNumber(o.stopLoss, 5) : "--"}
            </TableCell>
            <TableCell className="font-mono text-buy">
              {o.takeProfit ? formatNumber(o.takeProfit, 5) : "--"}
            </TableCell>
            <TableCell>
              <Badge variant="secondary" className="uppercase">
                {o.status}
              </Badge>
            </TableCell>
            <TableCell className="text-muted-foreground font-mono text-[11px]">
              {formatDate(o.createdAt)}
            </TableCell>
            <TableCell>
              <div className="flex gap-1.5 justify-end">
                {onModify && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onModify(o);
                    }}
                    className="px-2 py-0.5 text-[10px] font-semibold rounded bg-primary/15 text-primary hover:bg-primary hover:text-primary-foreground border border-primary/30 transition-colors"
                  >
                    Modify
                  </button>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancel(o.id);
                  }}
                  className="px-2 py-0.5 text-[10px] font-semibold rounded bg-sell/15 text-sell hover:bg-sell hover:text-destructive-foreground border border-sell/30 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
