import { useEffect, useState } from "react";
import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency } from "@/lib/utils";
import {
  backtestApi,
  researchApi,
  type BacktestRunDto,
  type MonteCarloMethod,
  type MonteCarloResultDto,
} from "../../../services/api/backtestClient.ts";
import { toast } from "../../../services/toast.ts";

interface MonteCarloViewProps {
  sourceRunId: string;
}

function fanPath(
  points: MonteCarloResultDto["fan_curve"],
  key: "p5" | "p50" | "p95",
  minV: number,
  span: number,
): string {
  if (points.length === 0) return "";
  return points
    .map((pt, i) => {
      const x = points.length === 1 ? 140 : (i / (points.length - 1)) * 280;
      const y = 60 - ((pt[key] - minV) / span) * 52 - 4;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export function MonteCarloView({ sourceRunId }: MonteCarloViewProps) {
  const [method, setMethod] = useState<MonteCarloMethod>("trade_reshuffle");
  const [numPaths, setNumPaths] = useState("1000");
  const [blockSize, setBlockSize] = useState("5");
  const [seed, setSeed] = useState("42");
  const [job, setJob] = useState<BacktestRunDto | null>(null);
  const [result, setResult] = useState<MonteCarloResultDto | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setJob(null);
    setResult(null);
  }, [sourceRunId]);

  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) return;
    const timer = setInterval(() => {
      void backtestApi
        .getRun(job.run_id)
        .then((next) => {
          setJob(next);
          if (next.status === "succeeded") {
            void researchApi
              .getArtifacts<MonteCarloResultDto>(next.run_id)
              .then((res) => setResult(res.result));
          } else if (next.status === "failed") {
            toast.error("Monte Carlo Failed", next.error ?? "Simulation error");
          }
        })
        .catch(() => {});
    }, 500);
    return () => clearInterval(timer);
  }, [job]);

  const handleRun = async () => {
    setSubmitting(true);
    try {
      const { run_id } = await researchApi.submitMonteCarlo({
        source_run_id: sourceRunId,
        method,
        num_paths: Math.max(100, Math.min(10_000, Number(numPaths) || 1000)),
        block_size: Math.max(1, Number(blockSize) || 5),
        seed: Number(seed) || 42,
      });
      setJob(await backtestApi.getRun(run_id));
      setResult(null);
    } catch (err) {
      toast.error("Monte Carlo Submit Failed", err instanceof Error ? err.message : "Error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!job) return;
    await backtestApi.cancelRun(job.run_id);
    setJob(await backtestApi.getRun(job.run_id));
  };

  const isRunning = job?.status === "queued" || job?.status === "running";
  const fan = result?.fan_curve ?? [];
  const allVals = fan.flatMap((pt) => [pt.p5, pt.p95]);
  const minV = allVals.length ? Math.min(...allVals) : 0;
  const maxV = allVals.length ? Math.max(...allVals) : 1;
  const span = maxV - minV || 1;

  return (
    <Card className="p-2.5 bg-secondary/20 border-border space-y-2.5" data-testid="monte-carlo-card">
      <div className="flex flex-wrap items-end gap-2">
        <div className="text-[11px] font-semibold text-foreground mr-2 self-center">Monte Carlo</div>
        <Select value={method} onValueChange={(v) => setMethod(v as MonteCarloMethod)}>
          <SelectTrigger className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="trade_reshuffle">Trade Reshuffle</SelectItem>
            <SelectItem value="block_bootstrap">Block Bootstrap</SelectItem>
            <SelectItem value="slippage_sensitivity">Slippage Sensitivity</SelectItem>
          </SelectContent>
        </Select>
        <input
          type="number"
          value={numPaths}
          onChange={(e) => setNumPaths(e.target.value)}
          aria-label="Monte Carlo Paths"
          className="h-7 w-20 px-1.5 rounded bg-secondary border border-border text-foreground text-xs font-mono"
        />
        <input
          type="number"
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          aria-label="Monte Carlo Seed"
          className="h-7 w-16 px-1.5 rounded bg-secondary border border-border text-foreground text-xs font-mono"
        />
        {method === "block_bootstrap" && (
          <input
            type="number"
            value={blockSize}
            onChange={(e) => setBlockSize(e.target.value)}
            aria-label="Block Size"
            className="h-7 w-16 px-1.5 rounded bg-secondary border border-border text-foreground text-xs font-mono"
          />
        )}
        <div className="ml-auto">
          {isRunning ? (
            <Button size="sm" variant="destructive" onClick={handleCancel} className="h-7 gap-1">
              <Square className="h-3 w-3" />
              Cancel MC
            </Button>
          ) : (
            <Button size="sm" variant="outline" loading={submitting} onClick={handleRun} className="h-7 gap-1">
              <Play className="h-3 w-3" />
              Run Monte Carlo
            </Button>
          )}
        </div>
      </div>

      {result && (
        <div className="space-y-2">
          <div className="grid grid-cols-3 md:grid-cols-5 gap-2 text-xs">
            <Card className="p-2 bg-card">
              <div className="text-[10px] text-muted-foreground uppercase">P5 Equity</div>
              <div className="font-mono font-bold text-sell">{formatCurrency(result.terminal_equity.p5)}</div>
            </Card>
            <Card className="p-2 bg-card">
              <div className="text-[10px] text-muted-foreground uppercase">Median (P50)</div>
              <div className="font-mono font-bold text-foreground">{formatCurrency(result.terminal_equity.p50)}</div>
            </Card>
            <Card className="p-2 bg-card">
              <div className="text-[10px] text-muted-foreground uppercase">P95 Equity</div>
              <div className="font-mono font-bold text-buy">{formatCurrency(result.terminal_equity.p95)}</div>
            </Card>
            <Card className="p-2 bg-card">
              <div className="text-[10px] text-muted-foreground uppercase">95% Max DD</div>
              <div className="font-mono font-bold text-sell">-{result.max_drawdown_pct.p95.toFixed(2)}%</div>
            </Card>
            <Card className="p-2 bg-card">
              <div className="text-[10px] text-muted-foreground uppercase">Loss / Ruin Prob</div>
              <div className="font-mono font-bold text-foreground">
                {result.prob_loss_pct.toFixed(1)}% / {result.prob_ruin_pct.toFixed(1)}%
              </div>
            </Card>
          </div>

          {fan.length > 1 && (
            <svg viewBox="0 0 280 60" className="w-full h-16 overflow-visible">
              <path d={fanPath(fan, "p95", minV, span)} fill="none" stroke="currentColor" strokeWidth="1.2" className="text-buy" />
              <path d={fanPath(fan, "p50", minV, span)} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-foreground" />
              <path d={fanPath(fan, "p5", minV, span)} fill="none" stroke="currentColor" strokeWidth="1.2" className="text-sell" />
            </svg>
          )}

          {result.slippage_curve.length > 0 && (
            <div className="overflow-x-auto">
              <Table className="text-left font-mono">
                <TableHeader>
                  <TableRow>
                    <TableHead>Slippage (bps)</TableHead>
                    <TableHead className="text-right">Final Equity</TableHead>
                    <TableHead className="text-right">Return %</TableHead>
                    <TableHead className="text-right">Max DD %</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.slippage_curve.map((pt) => (
                    <TableRow key={pt.slippage_bps}>
                      <TableCell>{pt.slippage_bps}</TableCell>
                      <TableCell className="text-right">{formatCurrency(pt.final_equity)}</TableCell>
                      <TableCell className="text-right">{pt.total_return_pct.toFixed(2)}%</TableCell>
                      <TableCell className="text-right text-sell">-{pt.max_drawdown_pct.toFixed(2)}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
