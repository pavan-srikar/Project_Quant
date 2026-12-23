import { useMemo } from "react";
import { formatNumber, cn } from "../../lib/utils.ts";
import { useTradingStore } from "../../services/store.tsx";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { PanelHeader } from "@/components/ui/panel-header";

export function DOMPanel({
  symbol,
  tick,
}: {
  symbol: string;
  tick?: { bid: number; ask: number };
}) {
  const storeTick = useTradingStore((s) => (tick !== undefined ? undefined : s.ticks[symbol]));
  const activeTick = tick ?? storeTick;
  const levels = useMemo(() => {
    if (!activeTick) return [];
    const mid = (activeTick.bid + activeTick.ask) / 2;
    const step = activeTick.ask - activeTick.bid || 0.0001;
    const result = [];

    for (let i = 10; i >= 1; i--) {
      result.push({
        price: mid + step * i,
        bidSize: 0,
        askSize: Math.floor(Math.random() * 50 + 5),
        type: "ask" as const,
      });
    }
    result.push({
      price: activeTick.ask,
      bidSize: 0,
      askSize: Math.floor(Math.random() * 100 + 20),
      type: "ask" as const,
    });
    result.push({
      price: activeTick.bid,
      bidSize: Math.floor(Math.random() * 100 + 20),
      askSize: 0,
      type: "bid" as const,
    });
    for (let i = 1; i <= 10; i++) {
      result.push({
        price: mid - step * i,
        bidSize: Math.floor(Math.random() * 50 + 5),
        askSize: 0,
        type: "bid" as const,
      });
    }
    return result;
    // activeTick fields are captured cleanly via optional chaining below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTick?.bid, activeTick?.ask]);

  const maxSize = Math.max(...levels.map((l) => Math.max(l.bidSize, l.askSize)), 1);

  return (
    <div className="flex flex-col h-full bg-background">
      <PanelHeader
        title={
          <span className="text-xs font-bold uppercase tracking-wider text-foreground/90">
            Depth of Market
          </span>
        }
        actions={<span className="font-bold text-sm text-foreground">{symbol}</span>}
      />
      <div className="flex-1 overflow-y-auto">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              <TableHead className="text-right w-[30%]">Bid Size</TableHead>
              <TableHead className="text-center w-[40%]">Price</TableHead>
              <TableHead className="text-left w-[30%]">Ask Size</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {levels.map((l, i) => (
              <TableRow key={i} className="relative">
                <TableCell className="text-right relative font-mono">
                  {l.bidSize > 0 && (
                    <>
                      <div
                        className="absolute inset-y-0 right-0 bg-buy/15"
                        style={{ width: `${(l.bidSize / maxSize) * 100}%` }}
                      />
                      <span className="relative text-buy font-semibold">{l.bidSize}</span>
                    </>
                  )}
                </TableCell>
                <TableCell
                  className={cn(
                    "text-center font-mono font-medium",
                    l.type === "ask" ? "text-sell" : "text-buy",
                  )}
                >
                  {formatNumber(l.price, 5)}
                </TableCell>
                <TableCell className="text-left relative font-mono">
                  {l.askSize > 0 && (
                    <>
                      <div
                        className="absolute inset-y-0 left-0 bg-sell/15"
                        style={{ width: `${(l.askSize / maxSize) * 100}%` }}
                      />
                      <span className="relative text-sell font-semibold">{l.askSize}</span>
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
