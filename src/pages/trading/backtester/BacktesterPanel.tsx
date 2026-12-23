import { useEffect, useState } from "react";
import { Code2, Globe, PieChart, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  backtestApi,
  type BacktestArtifactsDto,
  type BacktestRunDto,
  type VettedScript,
} from "../../../services/api/backtestClient.ts";
import { toast } from "../../../services/toast.ts";
import { BacktestResultsView } from "./BacktestResultsView.tsx";
import { LiveRiskOpsTab } from "./LiveRiskOpsTab.tsx";
import { MultiAssetBridgeTab } from "./MultiAssetBridgeTab.tsx";
import { PortfolioFrontierPanel } from "./PortfolioFrontierPanel.tsx";
import { PythonScriptModal } from "./PythonScriptModal.tsx";
import { CoverageBar } from "./CoverageBar.tsx";
import { StrategyRunForm } from "./StrategyRunForm.tsx";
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
  const [subTab, setSubTab] = useState<"strategy" | "frontier" | "live" | "multi_asset">("strategy");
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
        <Tabs
          value={subTab}
          onValueChange={(v) =>
            setSubTab(v as "strategy" | "frontier" | "live" | "multi_asset")
          }
        >
          <TabsList className="bg-transparent p-0 h-auto gap-1">
            <TabsTrigger
              value="strategy"
              className="h-6 px-2.5 rounded-sm text-xs shrink-0 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground data-[state=active]:shadow-none text-muted-foreground hover:bg-accent-soft hover:text-foreground"
            >
              Strategy & Monte Carlo
            </TabsTrigger>
            <TabsTrigger
              value="frontier"
              className="h-6 px-2.5 rounded-sm text-xs gap-1 shrink-0 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground data-[state=active]:shadow-none text-muted-foreground hover:bg-accent-soft hover:text-foreground"
            >
              <PieChart className="h-3 w-3" />
              Efficient Frontier
            </TabsTrigger>
            <TabsTrigger
              value="live"
              className="h-6 px-2.5 rounded-sm text-xs gap-1 shrink-0 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground data-[state=active]:shadow-none text-muted-foreground hover:bg-accent-soft hover:text-foreground"
            >
              <ShieldAlert className="h-3 w-3" />
              Futures & Risk Guard
            </TabsTrigger>
            <TabsTrigger
              value="multi_asset"
              className="h-6 px-2.5 rounded-sm text-xs gap-1 shrink-0 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground data-[state=active]:shadow-none text-muted-foreground hover:bg-accent-soft hover:text-foreground"
            >
              <Globe className="h-3 w-3" />
              Multi-Asset & MT5
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setEditorOpen(true)}
          className="h-6 px-2.5 text-xs gap-1 ml-auto"
        >
          <Code2 className="h-3 w-3" />
          Python Scripts
        </Button>
      </div>

      {subTab === "frontier" ? (
        <PortfolioFrontierPanel />
      ) : subTab === "live" ? (
        <LiveRiskOpsTab selectedSymbol={selectedSymbol} />
      ) : subTab === "multi_asset" ? (
        <MultiAssetBridgeTab selectedSymbol={selectedSymbol} />
      ) : (
        <>
          <CoverageBar
            symbol={selectedSymbol}
            interval={interval}
            startDate={startDate}
            endDate={endDate}
          />
          <StrategyRunForm
            selectedSymbol={selectedSymbol}
            scripts={scripts}
            scriptId={scriptId}
            setScriptId={setScriptId}
            interval={interval}
            setIntervalVal={setIntervalVal}
            startDate={startDate}
            setStartDate={setStartDate}
            endDate={endDate}
            setEndDate={setEndDate}
            fast={fast}
            setFast={setFast}
            slow={slow}
            setSlow={setSlow}
            isRunning={isRunning}
            submitting={submitting}
            artifacts={artifacts}
            showOnChart={showOnChart}
            onRun={handleRun}
            onCancel={handleCancel}
            onToggleMarkers={toggleMarkers}
          />

      {activeRun && (
        <div className="text-xs text-muted-foreground font-mono">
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
