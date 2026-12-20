import type { IndicatorSettings } from "../../../hooks/useIndicatorSettings.ts";
import type { IndicatorType } from "../../../lib/indicators.ts";
import { formatDelta } from "../../../lib/orderFlowDelta.ts";
import { cn } from "../../../lib/utils.ts";
import { useTradingStore } from "../../../services/store.tsx";
import type { Timeframe } from "../constants.ts";
import type { OhlcvLegend, TickData } from "./types.ts";
import { MarketStatusPill } from "./MarketStatusPill.tsx";
import { ChartIndicatorBadges } from "./ChartIndicatorBadges.tsx";

export function OhlcvCell({
  label,
  value,
  digits,
  up,
  bold,
}: {
  label: string;
  value: number;
  digits: number;
  up: boolean;
  bold?: boolean;
}) {
  return (
    <>
      <span className="text-muted-foreground/70">{label}</span>
      <span
        className={cn(
          up ? "text-[#d1d4dc]" : "text-[#5d606b]",
          bold ? "font-semibold" : "font-medium",
        )}
      >
        {value.toFixed(digits)}
      </span>
    </>
  );
}

export function OhlcvLegendRow({
  legend,
  pipDigits,
}: {
  legend: OhlcvLegend;
  pipDigits: number;
}) {
  const up = legend.c >= legend.o;
  return (
    <>
      <OhlcvCell label="O" value={legend.o} digits={pipDigits} up={up} />
      <OhlcvCell label="H" value={legend.h} digits={pipDigits} up={up} />
      <OhlcvCell label="L" value={legend.l} digits={pipDigits} up={up} />
      <OhlcvCell label="C" value={legend.c} digits={pipDigits} up={up} bold />
      <span
        className={cn(
          "font-semibold",
          legend.change >= 0 ? "text-[#d1d4dc]" : "text-[#5d606b]",
        )}
      >
        {legend.change >= 0 ? "+" : ""}
        {legend.change.toFixed(2)}%
      </span>
      {legend.v > 0 && (
        <>
          <span className="text-muted-foreground/70">V</span>
          <span className="text-foreground/60">{legend.v.toLocaleString()}</span>
        </>
      )}
      {legend.delta !== undefined && (
        <>
          <span className="text-muted-foreground/70">Δ</span>
          <span
            className={cn(
              "font-semibold",
              legend.delta >= 0 ? "text-[#0ecb81]" : "text-[#f6465d]",
            )}
          >
            {formatDelta(legend.delta)}
          </span>
        </>
      )}
    </>
  );
}

export function BidAskRow({
  tick,
  pipDigits,
}: {
  tick: TickData;
  pipDigits: number;
}) {
  const spread = ((tick.ask - tick.bid) * 10 ** pipDigits).toFixed(1);
  return (
    <div className="flex items-center gap-2 text-[10px] font-mono">
      <span className="text-muted-foreground/50">Bid</span>
      <span className="text-[#0ecb81]/80">{tick.bid.toFixed(pipDigits)}</span>
      <span className="text-muted-foreground/50">Ask</span>
      <span className="text-[#f6465d]/80">{tick.ask.toFixed(pipDigits)}</span>
      <span className="text-muted-foreground/50">Spread</span>
      <span className="text-foreground/50">{spread}</span>
    </div>
  );
}

export interface ChartLegendHeaderProps {
  selectedSymbol: string;
  symbolInfo?: { category?: string; venue?: string };
  timeframe: Timeframe;
  legend: OhlcvLegend | null;
  tick?: TickData;
  suppressLiveTick?: boolean;
  pipDigits: number;
  showOhlcLegend: boolean;
  overlayIndicators?: IndicatorType[];
  indicatorSettings?: Record<IndicatorType, IndicatorSettings>;
  onOpenIndicatorSettings?: (type: IndicatorType) => void;
  onToggleIndicatorVisibility?: (type: IndicatorType) => void;
  onRemoveIndicator?: (type: IndicatorType) => void;
}

export function ChartLegendHeader({
  selectedSymbol,
  symbolInfo,
  timeframe,
  legend,
  tick,
  suppressLiveTick = false,
  pipDigits,
  showOhlcLegend,
  overlayIndicators = [],
  indicatorSettings,
  onOpenIndicatorSettings,
  onToggleIndicatorVisibility,
  onRemoveIndicator,
}: ChartLegendHeaderProps) {
  const storeTick = useTradingStore((s) => (suppressLiveTick ? undefined : s.ticks[selectedSymbol]));
  const activeTick = suppressLiveTick ? undefined : (tick ?? storeTick);

  return (
    <div className="absolute top-2 left-3 z-10 pointer-events-none select-none">
      <div className="flex items-center gap-2 text-[11px] font-mono leading-none mb-1">
        <span className="text-foreground font-bold text-[13px] tracking-tight">
          {selectedSymbol}
        </span>
        <span className="text-muted-foreground font-medium">{timeframe}</span>
        <MarketStatusPill selectedSymbol={selectedSymbol} symbolInfo={symbolInfo} />
        {legend && showOhlcLegend && (
          <OhlcvLegendRow legend={legend} pipDigits={pipDigits} />
        )}
      </div>
      {/* Secondary info row: Bid / Ask / Spread */}
      {activeTick && <BidAskRow tick={activeTick} pipDigits={pipDigits} />}

      <ChartIndicatorBadges
        overlayIndicators={overlayIndicators}
        indicatorSettings={indicatorSettings}
        onOpenIndicatorSettings={onOpenIndicatorSettings}
        onToggleIndicatorVisibility={onToggleIndicatorVisibility}
        onRemoveIndicator={onRemoveIndicator}
      />
    </div>
  );
}
