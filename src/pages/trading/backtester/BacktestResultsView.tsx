import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn, formatCurrency } from "@/lib/utils";
import type { BacktestArtifactsDto } from "../../../services/api/backtestClient.ts";
import { MonteCarloView } from "./MonteCarloView.tsx";

interface BacktestResultsViewProps {
  artifacts: BacktestArtifactsDto;
}

function buildPolylinePath(values: number[], width: number, height: number): string {
  if (values.length === 0) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return values
    .map((v, i) => {
      const x = values.length === 1 ? width / 2 : (i / (values.length - 1)) * width;
      const y = height - ((v - min) / span) * (height - 8) - 4;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export function BacktestResultsView({ artifacts }: BacktestResultsViewProps) {
  const { metrics, equity_curve, drawdown_curve, trades } = artifacts;
  const eqValues = equity_curve.map((pt) => Number(pt.equity)).filter(Number.isFinite);
  const ddValues = drawdown_curve.map((pt) => pt.drawdown_pct).filter(Number.isFinite);
  const eqPath = buildPolylinePath(eqValues, 280, 64);
  const ddPath = buildPolylinePath(ddValues.map((d) => -d), 280, 44);
  const isPositive = metrics.total_return_pct >= 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
        <Card className="p-2 bg-secondary/40">
          <div className="text-[10px] text-muted-foreground uppercase">Return</div>
          <div className={cn("text-xs font-mono font-bold", isPositive ? "text-buy" : "text-sell")}>
            {isPositive ? "+" : ""}
            {metrics.total_return_pct.toFixed(2)}%
          </div>
        </Card>
        <Card className="p-2 bg-secondary/40">
          <div className="text-[10px] text-muted-foreground uppercase">Final Equity</div>
          <div className="text-xs font-mono font-bold text-foreground">
            {formatCurrency(metrics.final_equity)}
          </div>
        </Card>
        <Card className="p-2 bg-secondary/40">
          <div className="text-[10px] text-muted-foreground uppercase">Sharpe (√365)</div>
          <div className="text-xs font-mono font-bold text-foreground">
            {metrics.sharpe_ratio.toFixed(2)}
          </div>
        </Card>
        <Card className="p-2 bg-secondary/40">
          <div className="text-[10px] text-muted-foreground uppercase">Max DD</div>
          <div className="text-xs font-mono font-bold text-sell">
            -{metrics.max_drawdown_pct.toFixed(2)}%
          </div>
        </Card>
        <Card className="p-2 bg-secondary/40">
          <div className="text-[10px] text-muted-foreground uppercase">Win Rate</div>
          <div className="text-xs font-mono font-bold text-foreground">
            {metrics.win_rate_pct.toFixed(1)}%
          </div>
        </Card>
        <Card className="p-2 bg-secondary/40">
          <div className="text-[10px] text-muted-foreground uppercase">Fills / Fees</div>
          <div className="text-xs font-mono font-bold text-foreground">
            {metrics.total_fills} / {formatCurrency(metrics.total_fees)}
          </div>
        </Card>
      </div>

      {eqPath && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <Card className="p-2 bg-secondary/30">
            <div className="text-[10px] text-muted-foreground uppercase mb-1">Equity Curve</div>
            <svg viewBox="0 0 280 64" className="w-full h-16 overflow-visible">
              <path
                d={eqPath}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                className={isPositive ? "text-buy" : "text-sell"}
              />
            </svg>
          </Card>
          <Card className="p-2 bg-secondary/30">
            <div className="text-[10px] text-muted-foreground uppercase mb-1">Drawdown Curve</div>
            <svg viewBox="0 0 280 44" className="w-full h-12 overflow-visible">
              <path
                d={ddPath}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                className="text-sell"
              />
            </svg>
          </Card>
        </div>
      )}

      <Card className="overflow-x-auto">
        <Table className="text-left">
          <TableHeader>
            <TableRow>
              <TableHead>Time (UTC)</TableHead>
              <TableHead>Side</TableHead>
              <TableHead>Source</TableHead>
              <TableHead className="text-right">Fill Price</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Fee</TableHead>
              <TableHead className="text-right">Realized PnL</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="font-mono">
            {trades.slice(-50).map((t) => {
              const pnl = Number(t.realized_pnl);
              return (
                <TableRow key={t.fill_id}>
                  <TableCell className="text-muted-foreground">
                    {t.time.slice(0, 16).replace("T", " ")}
                  </TableCell>
                  <TableCell className={cn("font-bold", t.side === "BUY" ? "text-buy" : "text-sell")}>
                    {t.side}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{t.source}</TableCell>
                  <TableCell className="text-right">{Number(t.fill_price).toFixed(2)}</TableCell>
                  <TableCell className="text-right">{Number(t.qty).toFixed(5)}</TableCell>
                  <TableCell className="text-right">{Number(t.fee).toFixed(2)}</TableCell>
                  <TableCell
                    className={cn(
                      "text-right",
                      t.side === "BUY"
                        ? "text-muted-foreground"
                        : pnl >= 0
                          ? "text-buy"
                          : "text-sell",
                    )}
                  >
                    {t.side === "BUY" ? "—" : pnl.toFixed(2)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <MonteCarloView sourceRunId={artifacts.run_id} />
    </div>
  );
}
