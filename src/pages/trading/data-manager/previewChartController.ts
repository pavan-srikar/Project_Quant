import type { IChartApi, IPriceLine, ISeriesApi } from "lightweight-charts";
import type { ChartPreferences } from "../../../hooks/useChartPreferences.ts";
import {
  dataApi,
  type PreviewCandleDto,
} from "../../../services/api/dataClient.ts";
import { createChartWheelHandler } from "../chart/chartWheelHandler.ts";
import type { LoadMoreState } from "../chart/types.ts";
import type { ChartColors } from "../constants.ts";
import {
  applyPreviewInitialFrame,
  capturePreviewAnchor,
  createPreviewChartInstance,
  isAbortError,
  syncPreviewLastPriceLine,
  toCandlePoints,
  toVolumePoints,
  type PreviewViewportAnchor,
} from "./previewChartSetup.ts";
import { inferPricePrecision, mergePreviewCandles } from "./previewFormatters.ts";

export const PREVIEW_PAGE_LIMIT = 600;
const SCROLL_EDGE_THRESHOLD = 20;
const ERROR_RETRY_COOLDOWN_MS = 3000;
export type PreviewPageDir = "older" | "newer";

export interface PreviewControllerCallbacks {
  setHovered: (bar: PreviewCandleDto | null) => void;
  setIsHovering: (hovering: boolean) => void;
  setLoadingInitial: (loading: boolean) => void;
  setLoadingMore: (loading: boolean) => void;
  setLoadingNewer: (loading: boolean) => void;
  setError: (err: string | null) => void;
  setLoadMoreError: (err: string | null) => void;
  setLoadedCount: (count: number) => void;
  setTotalBars: (count: number) => void;
  setSkippedInvalid: (count: number) => void;
  setHasMore: (has: boolean) => void;
  setHasNewer: (has: boolean) => void;
  setPrecision: (precision: number) => void;
}

export interface PreviewItemIdentity {
  venue: string;
  venue_symbol: string;
  asset_class: string;
  display_symbol: string;
}

export interface MountPreviewChartArgs {
  el: HTMLDivElement;
  item: PreviewItemIdentity;
  interval: string;
  pendingAnchor: PreviewViewportAnchor | null;
  saveAnchor: (anchor: PreviewViewportAnchor | null) => void;
  refs: {
    chartRef: { current: IChartApi | null };
    candleSeriesRef: { current: ISeriesApi<"Candlestick"> | null };
    volSeriesRef: { current: ISeriesApi<"Histogram"> | null };
    lastPriceLineRef: { current: IPriceLine | null };
    candlesRef: { current: PreviewCandleDto[] };
    hasNewerRef: { current: boolean };
    colorsRef: { current: ChartColors };
    prefsRef: { current: ChartPreferences };
  };
  cb: PreviewControllerCallbacks;
}

/** Mounts a standalone preview chart with bidirectional loading and TF anchor framing. */
export function mountPreviewChart(args: MountPreviewChartArgs): {
  retryPage: () => void;
  destroy: () => void;
} {
  const { el, item, interval, pendingAnchor, saveAnchor, refs, cb } = args;
  const ac = new AbortController();
  let disposed = false, initialFramed = false, isApplyingHistory = false;
  let hasMore = false, isLoadingMore = false, isLoadingNewer = false;
  let rafId: number | null = null, lastFrom: number | null = null, lastTo: number | null = null;
  let nextRetryAt = 0, precision = 2;
  let lastFailedDir: PreviewPageDir = "older";
  const byTime = new Map<number, PreviewCandleDto>();
  const loadMoreState: { current: LoadMoreState } = {
    current: { loading: false, noMoreData: true, lastFetchedBeforeMs: 0, fetchFromMs: 0 },
  };

  refs.candlesRef.current = [];
  refs.hasNewerRef.current = false;
  refs.lastPriceLineRef.current = null;

  const { chart, candleSeries, volSeries } = createPreviewChartInstance(
    el, item.display_symbol, interval, refs.colorsRef.current, refs.prefsRef.current,
  );
  refs.chartRef.current = chart;
  refs.candleSeriesRef.current = candleSeries;
  refs.volSeriesRef.current = volSeries;

  const applySeriesData = (bars: PreviewCandleDto[]) => {
    refs.candlesRef.current = bars;
    byTime.clear();
    for (const b of bars) byTime.set(b.time, b);
    candleSeries.setData(toCandlePoints(bars));
    volSeries.setData(toVolumePoints(bars, refs.colorsRef.current));
    cb.setLoadedCount(bars.length);
  };

  const syncEdges = (older: boolean, newer: boolean) => {
    hasMore = older;
    refs.hasNewerRef.current = newer;
    loadMoreState.current.noMoreData = !older;
    cb.setHasMore(older);
    cb.setHasNewer(newer);
  };

  const syncPriceLine = (bars: PreviewCandleDto[]) => {
    refs.lastPriceLineRef.current = syncPreviewLastPriceLine(
      candleSeries, refs.lastPriceLineRef.current, bars, refs.colorsRef.current, refs.hasNewerRef.current,
    );
  };

  const setDirLoading = (isOlder: boolean, active: boolean) => {
    if (isOlder) { isLoadingMore = active; loadMoreState.current.loading = active; cb.setLoadingMore(active); }
    else { isLoadingNewer = active; cb.setLoadingNewer(active); }
  };

  const fetchPage = async (dir: PreviewPageDir, bypassCooldown = false) => {
    const isOlder = dir === "older";
    if (
      disposed || !initialFramed || isApplyingHistory ||
      (!bypassCooldown && Date.now() < nextRetryAt) ||
      (isOlder ? !hasMore || isLoadingMore : !refs.hasNewerRef.current || isLoadingNewer)
    ) return;
    const bars = refs.candlesRef.current;
    const edge = isOlder ? bars[0] : bars[bars.length - 1];
    if (!edge) return;

    setDirLoading(isOlder, true);
    cb.setLoadMoreError(null);
    try {
      const res = await dataApi.previewDataset({
        venue: item.venue, venueSymbol: item.venue_symbol, interval, limit: PREVIEW_PAGE_LIMIT,
        ...(isOlder ? { beforeTs: edge.time } : { afterTs: edge.time }),
        signal: ac.signal,
      });
      if (disposed) return;

      const { merged, addedCount, prependedCount } = mergePreviewCandles(res.candles, refs.candlesRef.current);
      cb.setTotalBars(res.total_bars);
      const shift = isOlder ? prependedCount : 0;
      const delta = isOlder ? prependedCount : addedCount;
      if (isOlder) syncEdges(Boolean(res.has_more) && delta > 0, refs.hasNewerRef.current);
      else syncEdges(hasMore, Boolean(res.has_newer) && delta > 0);

      if (delta > 0) {
        const prevRange = chart.timeScale().getVisibleLogicalRange();
        isApplyingHistory = true;
        try {
          applySeriesData(merged);
          if (prevRange) {
            lastFrom = prevRange.from + shift;
            lastTo = prevRange.to + shift;
            chart.timeScale().setVisibleLogicalRange({ from: lastFrom, to: lastTo });
          }
        } finally {
          isApplyingHistory = false;
        }
      }
      if (!isOlder) syncPriceLine(merged);
    } catch (err) {
      if (!disposed && !isAbortError(err)) {
        lastFailedDir = dir;
        nextRetryAt = Date.now() + ERROR_RETRY_COOLDOWN_MS;
        cb.setLoadMoreError(err instanceof Error ? err.message : `Failed to load ${dir} candles`);
      }
    } finally {
      if (!disposed) setDirLoading(isOlder, false);
    }
  };

  chart.subscribeCrosshairMove((param) => {
    const t = typeof param.time === "number" ? param.time : null;
    const bars = refs.candlesRef.current;
    if (t !== null && byTime.has(t)) { cb.setIsHovering(true); cb.setHovered(byTime.get(t) ?? null); }
    else { cb.setIsHovering(false); cb.setHovered(bars[bars.length - 1] ?? null); }
  });

  chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
    if (!range || isApplyingHistory || !initialFramed) return;
    const prevFrom = lastFrom;
    const prevTo = lastTo;
    lastFrom = range.from;
    lastTo = range.to;
    if (prevFrom !== null && range.from < prevFrom && range.from < SCROLL_EDGE_THRESHOLD) void fetchPage("older");
    else if (prevTo !== null && range.to > prevTo && range.to > refs.candlesRef.current.length - SCROLL_EDGE_THRESHOLD) void fetchPage("newer");
  });

  const makeWheelHandler = () =>
    createChartWheelHandler(el, chart, refs.candleSeriesRef, precision, loadMoreState, (range) => {
      if (range && hasMore) void fetchPage("older");
    });
  let wheelHandler = makeWheelHandler();
  const onWheel = (e: WheelEvent) => wheelHandler(e);
  el.addEventListener("wheel", onWheel, { passive: false, capture: true });

  const ro = new ResizeObserver((entries) => {
    const r = entries[0]?.contentRect;
    if (r && r.width > 0 && r.height > 0) chart.applyOptions({ width: Math.floor(r.width), height: Math.floor(r.height) });
  });
  ro.observe(el);

  void (async () => {
    try {
      const anchorTs = pendingAnchor?.isHistorical
        ? (pendingAnchor.timeScaleState?.lastVisibleEndTime ?? pendingAnchor.timeScaleState?.lastVisibleTime)
        : undefined;
      const initialBeforeTs = typeof anchorTs === "number" ? Math.floor(anchorTs) : undefined;
      let res = await dataApi.previewDataset({
        venue: item.venue, venueSymbol: item.venue_symbol, interval, limit: PREVIEW_PAGE_LIMIT,
        beforeTs: initialBeforeTs, signal: ac.signal,
      });
      let effectiveAnchor = pendingAnchor;
      if (res.candles.length === 0 && res.total_bars > 0 && initialBeforeTs !== undefined) {
        res = await dataApi.previewDataset({
          venue: item.venue, venueSymbol: item.venue_symbol, interval, limit: PREVIEW_PAGE_LIMIT, signal: ac.signal,
        });
        effectiveAnchor = null;
      }
      if (disposed) return;

      const { merged } = mergePreviewCandles(res.candles, []);
      const pf = inferPricePrecision(merged, item.asset_class, item.venue_symbol);
      precision = pf.precision;
      wheelHandler = makeWheelHandler();
      cb.setPrecision(pf.precision);
      candleSeries.applyOptions({ priceFormat: { type: "price", ...pf } });

      applySeriesData(merged);
      cb.setTotalBars(res.total_bars);
      cb.setSkippedInvalid(res.skipped_invalid ?? 0);
      syncEdges(Boolean(res.has_more), Boolean(res.has_newer));
      cb.setHovered(merged[merged.length - 1] ?? null);
      syncPriceLine(merged);

      isApplyingHistory = true;
      try {
        rafId = applyPreviewInitialFrame(
          chart, candleSeries, merged, interval, refs.prefsRef.current.autoScale, effectiveAnchor,
        );
        const lr = chart.timeScale().getVisibleLogicalRange();
        lastFrom = lr?.from ?? null;
        lastTo = lr?.to ?? null;
      } finally {
        isApplyingHistory = false;
      }
      initialFramed = true;
      // Fill visible right-side blank margin if newer bars exist on disk after a historical TF switch.
      if (refs.hasNewerRef.current && lastTo !== null && lastTo > merged.length - 1) {
        void fetchPage("newer");
      }
    } catch (err) {
      if (!disposed && !isAbortError(err)) {
        cb.setError(err instanceof Error ? err.message : "Failed to load local candle preview");
      }
    } finally {
      if (!disposed) cb.setLoadingInitial(false);
    }
  })();

  return {
    retryPage: () => { nextRetryAt = 0; void fetchPage(lastFailedDir, true); },
    destroy: () => {
      disposed = true;
      ac.abort();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (initialFramed && refs.candlesRef.current.length > 0) {
        saveAnchor(capturePreviewAnchor(chart, candleSeries, refs.candlesRef.current, interval, refs.hasNewerRef.current));
      } else if (pendingAnchor) {
        saveAnchor(pendingAnchor);
      }
      el.removeEventListener("wheel", onWheel, { capture: true });
      ro.disconnect();
      chart.remove();
      refs.chartRef.current = null; refs.candleSeriesRef.current = null;
      refs.volSeriesRef.current = null; refs.lastPriceLineRef.current = null;
    },
  };
}
