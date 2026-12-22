import { DownloadCloud, FlaskConical } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSymbols } from "../../../services/queries.ts";
import { useTradingStore } from "../../../services/store.tsx";
import { BacktesterPanel } from "./BacktesterPanel.tsx";
import { DownloadDataDialog } from "./DownloadDataDialog.tsx";
import type { ChartBacktestOverlay } from "./types.ts";

interface BacktesterViewProps {
  timeframe: string;
  onOverlayChange?: (overlay: ChartBacktestOverlay | null) => void;
}

/** Full-screen Backtester workspace (replaces the live chart; local data only). */
export function BacktesterView({ timeframe, onOverlayChange }: BacktesterViewProps) {
  const selectedSymbol = useTradingStore((s) => s.selectedSymbol);
  const setSelectedSymbol = useTradingStore((s) => s.setSelectedSymbol);
  const { data: symbols = [] } = useSymbols();
  const [downloadOpen, setDownloadOpen] = useState(false);

  const options = useMemo(() => {
    const spot = symbols.filter((s) => s.venue === "binance_spot" || s.market === "spot");
    const pool = spot.length > 0 ? spot : symbols;
    if (pool.some((s) => s.name === selectedSymbol)) return pool;
    return [
      {
        id: `current-${selectedSymbol}`,
        name: selectedSymbol,
        displayName: selectedSymbol,
        category: "CRYPTO",
        market: "spot" as const,
        venue: "binance_spot",
      },
      ...pool,
    ];
  }, [symbols, selectedSymbol]);

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#131722]"
      data-testid="backtester-view"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-primary" />
          <div>
            <div className="text-sm font-semibold text-foreground">Backtester</div>
            <div className="text-[11px] text-muted-foreground">
              Runs only on downloaded local data — never live
            </div>
          </div>
        </div>

        <label className="ml-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          Symbol
          <Select value={selectedSymbol} onValueChange={setSelectedSymbol}>
            <SelectTrigger
              aria-label="Backtest symbol"
              data-testid="backtest-symbol-select"
              className="h-7 rounded border border-border bg-secondary px-2 text-foreground text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((s) => (
                <SelectItem key={s.id} value={s.name}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>

        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setDownloadOpen(true)}
            className="h-7 gap-1 text-xs"
            data-testid="open-download-data"
          >
            <DownloadCloud className="h-3.5 w-3.5" />
            Download Data
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <BacktesterPanel
          selectedSymbol={selectedSymbol}
          timeframe={timeframe}
          onOverlayChange={onOverlayChange}
        />
      </div>

      <DownloadDataDialog
        open={downloadOpen}
        onClose={() => setDownloadOpen(false)}
        defaultSymbol={selectedSymbol}
      />
    </div>
  );
}
