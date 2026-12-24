import { Eye, Loader2, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { useChartPreferences } from "../../../hooks/useChartPreferences.ts";
import type { DataInventoryItemDto } from "../../../services/api/dataClient.ts";
import { CHART_COLORS, mergeChartColors } from "../constants.ts";
import { fmtLongDateUtc, fmtPreviewTime, fmtPrice, fmtVolume } from "./previewFormatters.ts";
import { usePreviewChart } from "./usePreviewChart.ts";

const STANDARD_INTERVALS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;

function useIsDarkTheme(): boolean {
  const [isDark, setIsDark] = useState(
    () => !document.documentElement.classList.contains("light"),
  );
  useEffect(() => {
    const obs = new MutationObserver(() => {
      setIsDark(!document.documentElement.classList.contains("light"));
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return isDark;
}

function preferredIntervalFor(item: DataInventoryItemDto): string {
  const stored = item.intervals.map((d) => d.interval);
  if (stored.includes("1d")) return "1d";
  if (stored.includes("1h")) return "1h";
  return stored[0] ?? "1m";
}

interface DataPreviewDialogProps {
  item: DataInventoryItemDto | null;
  onClose: () => void;
}

/** Local-Parquet candlestick + volume preview honoring Chart Settings with scroll-left history. */
export function DataPreviewDialog({ item, onClose }: DataPreviewDialogProps) {
  if (!item) return null;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-4xl gap-3" data-testid="data-preview-dialog">
        <PreviewDialogBody key={item.key} item={item} />
      </DialogContent>
    </Dialog>
  );
}

function PreviewDialogBody({ item }: { item: DataInventoryItemDto }) {
  const chartPrefs = useChartPreferences();
  const isDark = useIsDarkTheme();
  const colors = useMemo(
    () => mergeChartColors(isDark ? CHART_COLORS.dark : CHART_COLORS.light, chartPrefs),
    [isDark, chartPrefs],
  );

  const storedSet = useMemo(() => new Set(item.intervals.map((d) => d.interval)), [item]);
  const availableIntervals = useMemo(() => {
    const base = storedSet.has("1m") ? [...STANDARD_INTERVALS] : [];
    const merged = new Set<string>([...base, ...storedSet]);
    const ordered = STANDARD_INTERVALS.filter((tf) => merged.has(tf));
    const extra = Array.from(merged).filter(
      (tf) => !(STANDARD_INTERVALS as readonly string[]).includes(tf),
    );
    return [...ordered, ...extra];
  }, [storedSet]);

  const [interval, setIntervalVal] = useState(() => preferredIntervalFor(item));
  const preview = usePreviewChart({ item, interval, colors, chartPrefs });
  const active = preview.hovered;

  return (
    <>
      <DialogHeader className="space-y-1">
        <div className="flex flex-wrap items-center gap-2 pr-6">
          <DialogTitle className="flex items-center gap-1.5 font-mono text-base leading-none">
            <Eye className="h-4 w-4 text-primary" />
            {item.display_symbol}
          </DialogTitle>
          {item.first_ts !== null && item.last_ts !== null && (
            <>
              <span className="h-3.5 w-px bg-border" aria-hidden="true" />
              <span className="font-mono text-xs leading-none text-muted-foreground">
                {fmtLongDateUtc(item.first_ts)} → {fmtLongDateUtc(item.last_ts)}
              </span>
            </>
          )}
        </div>
        <DialogDescription className="text-xs">
          Raw (uncleaned) local Parquet preview using your Chart Settings — scroll left/right for
          more history. Intervals marked * are resampled from 1m.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preview timeframe">
          {availableIntervals.map((tf) => {
            const isResampled = !storedSet.has(tf) && storedSet.has("1m");
            return (
              <Button
                key={tf}
                type="button"
                size="sm"
                variant={interval === tf ? "default" : "outline"}
                aria-pressed={interval === tf}
                onClick={() => setIntervalVal(tf)}
                title={isResampled ? `Resampled from 1m` : `Native ${tf} Parquet`}
                className="h-7 px-2 font-mono text-xs"
                data-testid={`preview-tf-${tf}`}
              >
                {tf}
                {isResampled ? "*" : ""}
              </Button>
            );
          })}
        </div>

        {chartPrefs.showOhlcLegend && (
          <div className="flex h-4 items-center gap-2 overflow-hidden whitespace-nowrap font-mono text-2xs tabular-nums text-muted-foreground">
            {active && (
              <>
                <span className="shrink-0">
                  {fmtPreviewTime(active.time, interval)}
                  {!preview.isHovering && !preview.hasNewer && <span className="ml-1">(latest)</span>}
                </span>
                <span className="shrink-0">
                  O <span className="text-foreground">{fmtPrice(active.open, preview.precision)}</span>
                </span>
                <span className="shrink-0">
                  H <span className="text-foreground">{fmtPrice(active.high, preview.precision)}</span>
                </span>
                <span className="shrink-0">
                  L <span className="text-foreground">{fmtPrice(active.low, preview.precision)}</span>
                </span>
                <span className="shrink-0">
                  C{" "}
                  <span style={{ color: active.close >= active.open ? colors.up : colors.down }}>
                    {fmtPrice(active.close, preview.precision)}
                  </span>
                </span>
                <span className="shrink-0">
                  V <span className="text-foreground">{fmtVolume(active.volume)}</span>
                </span>
              </>
            )}
          </div>
        )}
      </div>

      <div className="relative overflow-hidden rounded-md border border-border bg-card">
        <div
          ref={preview.containerRef}
          className="h-80 w-full sm:h-96"
          data-testid="data-preview-chart"
        />
        {preview.loadingInitial && (
          <div
            role="status"
            className="absolute inset-0 flex items-center justify-center bg-card/80"
          >
            <EmptyState message="Loading local Parquet candles…" />
          </div>
        )}
        {!preview.loadingInitial && preview.error && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/90 p-4 text-center"
          >
            <div className="text-xs text-destructive">{preview.error}</div>
            <Button type="button" size="sm" variant="outline" onClick={preview.retryInitial} className="gap-1">
              <RotateCcw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        )}
        {!preview.loadingInitial && !preview.error && preview.loadedCount === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-card">
            <EmptyState message={`No local candles found for ${interval}.`} />
          </div>
        )}
        {(preview.loadingMore || preview.loadingNewer) && (
          <div
            role="status"
            className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-sm border border-border bg-card/90 px-2 py-0.5 text-2xs text-muted-foreground"
          >
            <Loader2 className="h-3 w-3 animate-spin" />
            {preview.loadingNewer ? "Loading newer bars…" : "Loading older bars…"}
          </div>
        )}
        {!preview.loadingMore && !preview.loadingNewer && preview.loadMoreError && (
          <div
            role="alert"
            className="absolute left-2 top-2 flex items-center gap-1.5 rounded-sm border border-destructive/40 bg-card/95 px-2 py-1 text-2xs text-destructive"
          >
            <span>{preview.loadMoreError}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={preview.retryOlder}
              className="h-5 px-1.5 text-2xs"
            >
              Retry
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Dismiss error"
              onClick={preview.dismissLoadMoreError}
              className="h-5 w-5"
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">{item.source_label}</Badge>
          <Badge variant="outline" className="uppercase">
            {item.asset_class}
          </Badge>
          <Badge variant="outline" className="font-mono">
            {item.price_adjustment}
          </Badge>
        </div>
        {!preview.loadingInitial && !preview.error && (
          <span className="font-mono">
            Loaded {preview.loadedCount.toLocaleString()} of {preview.totalBars.toLocaleString()}{" "}
            bars
            {preview.skippedInvalid > 0
              ? ` · ${preview.skippedInvalid} invalid skipped`
              : ""}
            {preview.hasMore && preview.hasNewer
              ? " · scroll left/right for more"
              : preview.hasMore
                ? " · scroll left for more"
                : preview.hasNewer
                  ? " · scroll right for newer"
                  : " · all loaded"}
          </span>
        )}
      </div>
    </>
  );
}
