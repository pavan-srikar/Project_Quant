import { useState, useEffect, useRef } from "react";
import { useClosedPositions } from "../../../services/queries.ts";
import { useTradingStore } from "../../../services/store.tsx";
import type { ClosedPosition } from "../../../services/schemas.ts";
import { formatDate, formatNumber, cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { AccountOption } from "./types";

export function TradeHistoryTable({ accountId }: { accountId: string | null }) {
  const [page, setPage] = useState(1);
  const { data: closedData, isLoading } = useClosedPositions(accountId, page);
  const trades: ClosedPosition[] = closedData?.data || [];
  const totalPages = closedData?.totalPages || 1;
  const accounts = useTradingStore((s) => s.accounts as AccountOption[]);
  const activeAccount = accounts.find((account) => account.id === accountId);

  const prevAccRef = useRef(accountId);
  useEffect(() => {
    if (prevAccRef.current !== accountId) {
      setPage(1);
      prevAccRef.current = accountId;
    }
  }, [accountId]);

  if (!accountId)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        Select an account
      </div>
    );
  if (isLoading)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        Loading...
      </div>
    );
  if (trades.length === 0)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        No trade history yet
        {activeAccount ? ` for ${activeAccount.label || accountId?.slice(0, 8)}` : ""}
      </div>
    );

  return (
    <div className="flex flex-col h-full bg-background">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            <TableHead>Closed</TableHead>
            <TableHead>Symbol</TableHead>
            <TableHead>Side</TableHead>
            <TableHead>Volume</TableHead>
            <TableHead>Entry</TableHead>
            <TableHead>Exit</TableHead>
            <TableHead>Commission</TableHead>
            <TableHead>Gross P&L</TableHead>
            <TableHead>Net P&L</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {trades.map((t) => {
            const comm = t.commission ?? 0;
            const gross = t.realizedPnl ?? 0;
            const net = gross - comm;
            return (
              <TableRow key={t.id}>
                <TableCell className="text-muted-foreground font-mono">
                  {formatDate(t.closedAt || t.openedAt)}
                </TableCell>
                <TableCell className="font-bold text-foreground">{t.symbolName}</TableCell>
                <TableCell>
                  <Badge variant={t.side === "LONG" ? "buy" : "sell"}>{t.side}</Badge>
                </TableCell>
                <TableCell className="font-mono text-foreground">{t.quantity}</TableCell>
                <TableCell className="font-mono text-foreground">
                  {t.entryPrice ? formatNumber(t.entryPrice, 5) : "--"}
                </TableCell>
                <TableCell className="font-mono text-foreground">
                  {t.exitPrice ? formatNumber(t.exitPrice, 5) : "--"}
                </TableCell>
                <TableCell className="font-mono text-muted-foreground">
                  {comm > 0 ? `-${comm.toFixed(2)}` : "0.00"}
                </TableCell>
                <TableCell className={cn("font-mono font-medium", gross >= 0 ? "text-buy" : "text-sell")}>
                  {`${gross >= 0 ? "+" : ""}${gross.toFixed(2)}`}
                </TableCell>
                <TableCell className={cn("font-mono font-bold", net >= 0 ? "text-buy" : "text-sell")}>
                  {`${net >= 0 ? "+" : ""}${net.toFixed(2)}`}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 py-1 border-t border-border text-[10px]">
          <button
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="px-1.5 py-0.5 rounded bg-secondary hover:bg-secondary/80 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="text-muted-foreground">
            {page} / {totalPages}
          </span>
          <button
            onClick={() => setPage(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            className="px-1.5 py-0.5 rounded bg-secondary hover:bg-secondary/80 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
