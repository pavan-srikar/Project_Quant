import { useEffect, useState } from "react";
import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTradingStore } from "../../../services/store.tsx";
import {
  backtestApi,
  researchApi,
  type BacktestRunDto,
  type EfficientFrontierResultDto,
} from "../../../services/api/backtestClient.ts";
import { toast } from "../../../services/toast.ts";

export function PortfolioFrontierPanel() {
  const symbols = useTradingStore((s) => s.symbols);
  const [selected, setSelected] = useState<string[]>(["BTCUSD", "ETHUSD"]);
  const [startDate, setStartDate] = useState("2025-01-01");
  const [endDate, setEndDate] = useState("2025-03-31");
  const [riskFree, setRiskFree] = useState("0");
  const [alignment, setAlignment] = useState<"intersection" | "calendar_ffill">("intersection");
  const [job, setJob] = useState<BacktestRunDto | null>(null);
  const [result, setResult] = useState<EfficientFrontierResultDto | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleSymbol = (sym: string) => {
    setSelected((prev) =>
      prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym],
    );
  };

  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) return;
    const timer = setInterval(() => {
      void backtestApi
        .getRun(job.run_id)
        .then((next) => {
          setJob(next);
          if (next.status === "succeeded") {
            void researchApi
              .getArtifacts<EfficientFrontierResultDto>(next.run_id)
              .then((res) => setResult(res.result));
          } else if (next.status === "failed") {
            toast.error("Frontier Failed", next.error ?? "Optimization error");
          }
        })
        .catch(() => {});
    }, 500);
    return () => clearInterval(timer);
  }, [job]);

  const handleRun = async () => {
    if (selected.length < 2) {
      toast.warning("Select Assets", "Pick at least 2 symbols for Efficient Frontier");
      return;
    }
    setSubmitting(true);
    try {
      const { run_id } = await researchApi.submitEfficientFrontier({
        symbols: selected,
        start: `${startDate}T00:00:00Z`,
        end: `${endDate}T23:59:00Z`,
        risk_free_rate: (Number(riskFree) || 0) / 100,
        alignment,
        seed: 42,
      });
      setJob(await backtestApi.getRun(run_id));
      setResult(null);
    } catch (err) {
      toast.error("Submit Failed", err instanceof Error ? err.message : "Error");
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
  const allPts = result ? [...result.frontier_points, ...result.random_portfolios] : [];
  const vols = allPts.map((p) => p.volatility_pct);
  const rets = allPts.map((p) => p.expected_return_pct);
  const minVol = vols.length ? Math.min(...vols) : 0;
  const maxVol = vols.length ? Math.max(...vols) : 1;
  const minRet = rets.length ? Math.min(...rets) : 0;
  const maxRet = rets.length ? Math.max(...rets) : 1;
  const mapX = (v: number) => 12 + ((v - minVol) / (maxVol - minVol || 1)) * 256;
  const mapY = (r: number) => 84 - ((r - minRet) / (maxRet - minRet || 1)) * 72;

  const frontierPath =
    result && result.frontier_points.length > 0
      ? result.frontier_points
          .map((p, i) => `${i === 0 ? "M" : "L"}${mapX(p.volatility_pct).toFixed(1)},${mapY(p.expected_return_pct).toFixed(1)}`)
          .join(" ")
      : "";

  const available = symbols.slice(0, 12);

  return (
    <div className="space-y-2.5" data-testid="frontier-panel">
      <Card className="p-2.5 flex flex-wrap items-end gap-2 bg-card border-border">
        <div className="space-y-1">
          <div className="text-[10px] uppercase text-muted-foreground">Spot Portfolio Assets</div>
          <div className="flex flex-wrap gap-1">
            {available.map((s) => {
              const active = selected.includes(s.name);
              return (
                <Button
                  key={s.name}
                  size="sm"
                  variant={active ? "default" : "outline"}
                  onClick={() => toggleSymbol(s.name)}
                  className="h-6 px-2 text-[11px]"
                >
                  {s.name}
                </Button>
              );
            })}
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Start UTC</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs font-mono"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">End UTC</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs font-mono"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">RF %</label>
          <input
            type="number"
            value={riskFree}
            onChange={(e) => setRiskFree(e.target.value)}
            className="h-7 w-14 px-1.5 rounded bg-secondary border border-border text-foreground text-xs font-mono"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Calendar Align</label>
          <Select
            value={alignment}
            onValueChange={(v) => setAlignment(v as "intersection" | "calendar_ffill")}
          >
            <SelectTrigger className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="intersection">Overlap (252/365)</SelectItem>
              <SelectItem value="calendar_ffill">Causal FFill</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="ml-auto">
          {isRunning ? (
            <Button size="sm" variant="destructive" onClick={handleCancel} className="h-7 gap-1">
              <Square className="h-3 w-3" />
              Cancel
            </Button>
          ) : (
            <Button size="sm" variant="default" loading={submitting} onClick={handleRun} className="h-7 gap-1">
              <Play className="h-3 w-3" />
              Compute Frontier
            </Button>
          )}
        </div>
      </Card>

      {job && (
        <div className="text-[11px] font-mono text-muted-foreground">
          Frontier {job.run_id.slice(0, 8)} — status:{" "}
          <span className="text-foreground font-semibold">{job.status}</span>
          {job.error ? ` (${job.error})` : ""}
        </div>
      )}

      {result && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <Card className="p-2.5 bg-card space-y-2">
            <div className="text-[10px] uppercase text-muted-foreground">Efficient Frontier (Spot 1×)</div>
            <svg viewBox="0 0 280 96" className="w-full h-24 overflow-visible">
              {result.random_portfolios.map((pt, i) => (
                <circle
                  key={i}
                  cx={mapX(pt.volatility_pct)}
                  cy={mapY(pt.expected_return_pct)}
                  r="1.4"
                  fill="currentColor"
                  className="text-muted-foreground/40"
                />
              ))}
              {frontierPath && (
                <path d={frontierPath} fill="none" stroke="currentColor" strokeWidth="1.6" className="text-buy" />
              )}
              <circle
                cx={mapX(result.max_sharpe.volatility_pct)}
                cy={mapY(result.max_sharpe.expected_return_pct)}
                r="3.2"
                fill="currentColor"
                className="text-buy"
              />
              <circle
                cx={mapX(result.min_variance.volatility_pct)}
                cy={mapY(result.min_variance.expected_return_pct)}
                r="3"
                fill="currentColor"
                className="text-foreground"
              />
            </svg>
          </Card>

          <Card className="p-2.5 bg-card space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                Max Sharpe (√{result.periods_per_year ?? 365}):
              </span>
              <span className="font-mono font-bold text-buy">{result.max_sharpe.sharpe_ratio.toFixed(2)}</span>
            </div>
            {result.alignment && (
              <div className="text-[10px] font-mono text-muted-foreground">
                {result.alignment.alignment_mode} · obs={result.observations}
              </div>
            )}
            <div className="font-mono text-[11px] flex flex-wrap gap-2">
              {Object.entries(result.max_sharpe.weights).map(([sym, w]) => (
                <span key={sym} className="px-1.5 py-0.5 rounded bg-secondary">
                  {sym}: {(w * 100).toFixed(1)}%
                </span>
              ))}
            </div>
            <div className="flex justify-between pt-1 border-t border-border">
              <span className="text-muted-foreground">Min Variance Vol / Ret:</span>
              <span className="font-mono text-foreground">
                {result.min_variance.volatility_pct.toFixed(2)}% / {result.min_variance.expected_return_pct.toFixed(2)}%
              </span>
            </div>
            <div className="font-mono text-[11px] flex flex-wrap gap-2">
              {Object.entries(result.min_variance.weights).map(([sym, w]) => (
                <span key={sym} className="px-1.5 py-0.5 rounded bg-secondary">
                  {sym}: {(w * 100).toFixed(1)}%
                </span>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
