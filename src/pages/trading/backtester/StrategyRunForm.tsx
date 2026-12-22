import { Eye, EyeOff, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BacktestArtifactsDto, VettedScript } from "../../../services/api/backtestClient.ts";

interface StrategyRunFormProps {
  selectedSymbol: string;
  scripts: VettedScript[];
  scriptId: string;
  setScriptId: (id: string) => void;
  interval: string;
  setIntervalVal: (tf: string) => void;
  startDate: string;
  setStartDate: (d: string) => void;
  endDate: string;
  setEndDate: (d: string) => void;
  fast: string;
  setFast: (v: string) => void;
  slow: string;
  setSlow: (v: string) => void;
  isRunning: boolean;
  submitting: boolean;
  artifacts: BacktestArtifactsDto | null;
  showOnChart: boolean;
  onRun: () => void;
  onCancel: () => void;
  onToggleMarkers: () => void;
}

export function StrategyRunForm({
  selectedSymbol,
  scripts,
  scriptId,
  setScriptId,
  interval,
  setIntervalVal,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  fast,
  setFast,
  slow,
  setSlow,
  isRunning,
  submitting,
  artifacts,
  showOnChart,
  onRun,
  onCancel,
  onToggleMarkers,
}: StrategyRunFormProps) {
  return (
    <Card className="p-2.5 flex flex-wrap items-end gap-2 bg-card border-border">
      <div className="space-y-1">
        <label className="text-[10px] uppercase text-muted-foreground block">Strategy</label>
        <Select value={scriptId} onValueChange={setScriptId}>
          <SelectTrigger className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {scripts.length === 0 ? (
              <SelectItem value="sma_crossover">SMA Crossover</SelectItem>
            ) : (
              scripts.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))
            )}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <label className="text-[10px] uppercase text-muted-foreground block">Interval</label>
        <Select value={interval} onValueChange={setIntervalVal}>
          <SelectTrigger className="h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"].map((tf) => (
              <SelectItem key={tf} value={tf}>
                {tf}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <label className="text-[10px] uppercase text-muted-foreground block">Start UTC</label>
        <Input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="font-mono"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[10px] uppercase text-muted-foreground block">End UTC</label>
        <Input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="font-mono"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[10px] uppercase text-muted-foreground block">Fast / Slow</label>
        <div className="flex items-center gap-1">
          <Input
            type="number"
            value={fast}
            onChange={(e) => setFast(e.target.value)}
            className="w-14 font-mono"
          />
          <Input
            type="number"
            value={slow}
            onChange={(e) => setSlow(e.target.value)}
            className="w-14 font-mono"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 ml-auto">
        {isRunning ? (
          <Button size="sm" variant="destructive" onClick={onCancel} className="h-7 gap-1">
            <Square className="h-3 w-3" />
            Cancel
          </Button>
        ) : (
          <Button size="sm" variant="default" loading={submitting} onClick={onRun} className="h-7 gap-1">
            <Play className="h-3 w-3" />
            Run Backtest ({selectedSymbol})
          </Button>
        )}

        {artifacts && (
          <Button size="sm" variant="outline" onClick={onToggleMarkers} className="h-7 gap-1">
            {showOnChart ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            {showOnChart ? "Markers On" : "Markers Off"}
          </Button>
        )}
      </div>
    </Card>
  );
}
