import { useEffect, useState } from "react";
import { Code2, Eye, EyeOff, PieChart, Play, ShieldAlert, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  backtestApi,
  type BacktestArtifactsDto,
  type BacktestRunDto,
  type VettedScript,
} from "../../../services/api/backtestClient.ts";
import { toast } from "../../../services/toast.ts";
import { BacktestResultsView } from "./BacktestResultsView.tsx";
import { LiveRiskOpsTab } from "./LiveRiskOpsTab.tsx";
import { PortfolioFrontierPanel } from "./PortfolioFrontierPanel.tsx";
import { PythonScriptModal } from "./PythonScriptModal.tsx";
import type { ChartBacktestOverlay } from "./types.ts";

interface BacktesterPanelProps {
  selectedSymbol: string;
  timeframe: string;
  onOverlayChange?: (overlay: ChartBacktestOverlay | null) => void;
}

export function BacktesterPanel({
  selectedSymbol,
  timeframe,
  onOverlayChange,
}: BacktesterPanelProps) {
  const [scripts, setScripts] = useState<VettedScript[]>([]);
  const [scriptId, setScriptId] = useState("sma_crossover");
  const [interval, setIntervalVal] = useState(timeframe || "1h");
  const [startDate, setStartDate] = useState("2025-01-01");
  const [endDate, setEndDate] = useState("2025-03-31");
  const [fast, setFast] = useState("10");
  const [slow, setSlow] = useState("20");
  const [activeRun, setActiveRun] = useState<BacktestRunDto | null>(null);
  const [artifacts, setArtifacts] = useState<BacktestArtifactsDto | null>(null);
  const [showOnChart, setShowOnChart] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [subTab, setSubTab] = useState<"strategy" | "frontier" | "live">("strategy");
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    void backtestApi
      .listScripts()
      .then((list) => {
        setScripts(list);
        if (list.length > 0) {
          setScriptId((prev) => (list.some((s) => s.id === prev) ? prev : list[0]!.id));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!activeRun || (activeRun.status !== "queued" && activeRun.status !== "running")) return;
    const timer = setInterval(() => {
      void backtestApi
        .getRun(activeRun.run_id)
        .then((next) => {
          setActiveRun(next);
          if (next.status === "succeeded") {
            void backtestApi.getArtifacts(next.run_id).then((art) => {
              setArtifacts(art);
              if (showOnChart) {
                onOverlayChange?.({ symbol: selectedSymbol, trades: art.trades });
              }
            });
          } else if (next.status === "failed") {
            toast.error("Backtest Failed", next.error ?? "Execution error");
          }
        })
        .catch(() => {});
    }, 750);
    return () => clearInterval(timer);
  }, [activeRun, onOverlayChange, selectedSymbol, showOnChart]);

  const handleRun = async () => {
    setSubmitting(true);
    try {
      const { run_id } = await backtestApi.submit({
        symbols: [selectedSymbol],
        interval,
        start: `${startDate}T00:00:00Z`,
        end: `${endDate}T23:59:00Z`,
        script_id: scriptId,
        params: { fast: Number(fast) || 10, slow: Number(slow) || 20 },
      });
      const initial = await backtestApi.getRun(run_id);
      setActiveRun(initial);
      setArtifacts(null);
    } catch (err) {
      toast.error("Backtest Submit Failed", err instanceof Error ? err.message : "Error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!activeRun) return;
    try {
      await backtestApi.cancelRun(activeRun.run_id);
      const updated = await backtestApi.getRun(activeRun.run_id);
      setActiveRun(updated);
    } catch (err) {
      toast.error("Cancel Failed", err instanceof Error ? err.message : "Error");
    }
  };

  const toggleMarkers = () => {
    const next = !showOnChart;
    setShowOnChart(next);
    if (next && artifacts) {
      onOverlayChange?.({ symbol: selectedSymbol, trades: artifacts.trades });
    } else {
      onOverlayChange?.(null);
    }
  };

  const isRunning = activeRun?.status === "queued" || activeRun?.status === "running";

  return (
    <div className="p-3 space-y-3 text-xs" data-testid="backtester-panel">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant={subTab === "strategy" ? "secondary" : "ghost"}
          onClick={() => setSubTab("strategy")}
          className="h-6 px-2.5 text-[11px]"
        >
          Strategy & Monte Carlo
        </Button>
        <Button
          size="sm"
          variant={subTab === "frontier" ? "secondary" : "ghost"}
          onClick={() => setSubTab("frontier")}
          className="h-6 px-2.5 text-[11px] gap-1"
        >
          <PieChart className="h-3 w-3" />
          Efficient Frontier
        </Button>
        <Button
          size="sm"
          variant={subTab === "live" ? "secondary" : "ghost"}
          onClick={() => setSubTab("live")}
          className="h-6 px-2.5 text-[11px] gap-1"
        >
          <ShieldAlert className="h-3 w-3" />
          Futures & Risk Guard
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setEditorOpen(true)}
          className="h-6 px-2.5 text-[11px] gap-1 ml-auto"
        >
          <Code2 className="h-3 w-3" />
          Python Scripts
        </Button>
      </div>

      {subTab === "frontier" ? (
        <PortfolioFrontierPanel />
      ) : subTab === "live" ? (
        <LiveRiskOpsTab selectedSymbol={selectedSymbol} />
      ) : (
        <>
          <Card className="p-2.5 flex flex-wrap items-end gap-2 bg-card border-border">
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Strategy</label>
          <select
            value={scriptId}
            onChange={(e) => setScriptId(e.target.value)}
            className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs"
          >
            {scripts.length === 0 ? (
              <option value="sma_crossover">SMA Crossover</option>
            ) : (
              scripts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Interval</label>
          <select value={interval} onChange={(e) => setIntervalVal(e.target.value)} className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs">
            {["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"].map((tf) => (
              <option key={tf} value={tf}>{tf}</option>
            ))}
          </select>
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
          <label className="text-[10px] uppercase text-muted-foreground block">Fast / Slow</label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              value={fast}
              onChange={(e) => setFast(e.target.value)}
              className="h-7 w-14 px-1.5 rounded bg-secondary border border-border text-foreground text-xs font-mono"
            />
            <input
              type="number"
              value={slow}
              onChange={(e) => setSlow(e.target.value)}
              className="h-7 w-14 px-1.5 rounded bg-secondary border border-border text-foreground text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 ml-auto">
          {isRunning ? (
            <Button size="sm" variant="destructive" onClick={handleCancel} className="h-7 gap-1">
              <Square className="h-3 w-3" />
              Cancel
            </Button>
          ) : (
            <Button size="sm" variant="default" loading={submitting} onClick={handleRun} className="h-7 gap-1">
              <Play className="h-3 w-3" />
              Run Backtest ({selectedSymbol})
            </Button>
          )}

          {artifacts && (
            <Button size="sm" variant="outline" onClick={toggleMarkers} className="h-7 gap-1">
              {showOnChart ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              {showOnChart ? "Markers On" : "Markers Off"}
            </Button>
          )}
        </div>
      </Card>

      {activeRun && (
        <div className="text-[11px] text-muted-foreground font-mono">
          Run {activeRun.run_id.slice(0, 8)} — status:{" "}
          <span className="text-foreground font-semibold">{activeRun.status}</span>
          {activeRun.error ? ` (${activeRun.error})` : ""}
        </div>
      )}

          {artifacts && <BacktestResultsView artifacts={artifacts} />}
        </>
      )}

      {editorOpen && (
        <PythonScriptModal
          isOpen={editorOpen}
          scripts={scripts}
          selectedScriptId={scriptId}
          onClose={() => setEditorOpen(false)}
          onSaved={(saved) => {
            setScripts((prev) => [...prev.filter((s) => s.id !== saved.id), saved]);
            setScriptId(saved.id);
          }}
          onDeleted={(deletedId) => {
            setScripts((prev) => prev.filter((s) => s.id !== deletedId));
            setScriptId("sma_crossover");
          }}
        />
      )}
    </div>
  );
}
