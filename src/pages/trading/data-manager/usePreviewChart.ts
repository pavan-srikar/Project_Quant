import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChartPreferences } from "../../../hooks/useChartPreferences.ts";
import {
  dataApi,
  type DataInventoryItemDto,
  type PreviewCandleDto,
} from "../../../services/api/dataClient.ts";
import type { ChartColors } from "../constants.ts";
import {
  addPreviewLastPriceLine,
  createPreviewChartInstance,
  isAbortError,
  syncPreviewChartOptions,
  toCandlePoints,
  toVolumePoints,
} from "./previewChartSetup.ts";
import { inferPricePrecision, mergePreviewCandles } from "./previewFormatters.ts";

export { mergePreviewCandles };

const PAGE_LIMIT = 600;
const SCROLL_LEFT_THRESHOLD = 20;
const ERROR_RETRY_COOLDOWN_MS = 3000;

interface UsePreviewChartParams {
  item: DataInventoryItemDto;
  interval: string;
  colors: ChartColors;
  chartPrefs: ChartPreferences;
}

/** Manages a standalone lightweight-charts preview with seamless scroll-left lazy loading. */
export function usePreviewChart({ item, interval, colors, chartPrefs }: UsePreviewChartParams) {
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<PreviewCandleDto | null>(null);
  const [isHovering, setIsHovering] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadedCount, setLoadedCount] = useState(0);
  const [totalBars, setTotalBars] = useState(0);
  const [skippedInvalid, setSkippedInvalid] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [precision, setPrecision] = useState(2);
  const [retryToken, setRetryToken] = useState(0);

  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const colorsRef = useRef(colors);
  const prefsRef = useRef(chartPrefs);
  colorsRef.current = colors;
  prefsRef.current = chartPrefs;

  const candlesRef = useRef<PreviewCandleDto[]>([]);
  const byTimeRef = useRef<Map<number, PreviewCandleDto>>(new Map());
  const hasMoreRef = useRef(false);
  const isLoadingMoreRef = useRef(false);
  const isApplyingHistoryRef = useRef(false);
  const initialFramedRef = useRef(false);
  const lastFromRef = useRef<number | null>(null);
  const nextRetryAtRef = useRef(0);
  const loadOlderFnRef = useRef<(() => void) | null>(null);

  const fitScale = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale("right").applyOptions({ autoScale: true });
    chart.timeScale().fitContent();
    if (!prefsRef.current.autoScale) {
      requestAnimationFrame(() => {
        if (chartRef.current === chart) chart.priceScale("right").applyOptions({ autoScale: false });
      });
    }
  }, []);

  const retryInitial = useCallback(() => setRetryToken((n) => n + 1), []);
  const retryOlder = useCallback(() => {
    nextRetryAtRef.current = 0;
    setLoadMoreError(null);
    loadOlderFnRef.current?.();
  }, []);
  const dismissLoadMoreError = useCallback(() => setLoadMoreError(null), []);

  // Chart lifecycle: depends ONLY on item identity, interval, container, and explicit retry.
  useEffect(() => {
    const el = containerEl;
    if (!el) return;

    const ac = new AbortController();
    let disposed = false;
    let rafId: number | null = null;

    candlesRef.current = [];
    byTimeRef.current = new Map();
    hasMoreRef.current = false;
    isLoadingMoreRef.current = false;
    isApplyingHistoryRef.current = false;
    initialFramedRef.current = false;
    lastFromRef.current = null;
    nextRetryAtRef.current = 0;

    setHovered(null);
    setIsHovering(false);
    setError(null);
    setLoadMoreError(null);
    setLoadedCount(0);
    setTotalBars(0);
    setSkippedInvalid(0);
    setHasMore(false);
    setLoadingMore(false);
    setLoadingInitial(true);

    const { chart, candleSeries, volSeries } = createPreviewChartInstance(
      el,
      item.display_symbol,
      interval,
      colorsRef.current,
      prefsRef.current,
    );
    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;

    const applySeriesData = (bars: PreviewCandleDto[]) => {
      candlesRef.current = bars;
      const map = new Map<number, PreviewCandleDto>();
      for (const b of bars) map.set(b.time, b);
      byTimeRef.current = map;
      candleSeries.setData(toCandlePoints(bars));
      volSeries.setData(toVolumePoints(bars, colorsRef.current));
      setLoadedCount(bars.length);
    };

    const loadOlder = async () => {
      if (
        disposed || !initialFramedRef.current || !hasMoreRef.current ||
        isLoadingMoreRef.current || isApplyingHistoryRef.current || Date.now() < nextRetryAtRef.current
      ) return;
      const oldest = candlesRef.current[0];
      if (!oldest) return;

      isLoadingMoreRef.current = true;
      setLoadingMore(true);
      setLoadMoreError(null);
      try {
        const res = await dataApi.previewDataset({
          venue: item.venue, venueSymbol: item.venue_symbol, interval,
          limit: PAGE_LIMIT, beforeTs: oldest.time, signal: ac.signal,
        });
        if (disposed) return;

        const { merged, prependedCount } = mergePreviewCandles(res.candles, candlesRef.current);
        const nextHasMore = Boolean(res.has_more) && prependedCount > 0;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setTotalBars(res.total_bars);

        if (prependedCount > 0) {
          const prevRange = chart.timeScale().getVisibleLogicalRange();
          isApplyingHistoryRef.current = true;
          try {
            applySeriesData(merged);
            if (prevRange) {
              const nextFrom = prevRange.from + prependedCount;
              lastFromRef.current = nextFrom;
              chart.timeScale().setVisibleLogicalRange({
                from: nextFrom, to: prevRange.to + prependedCount,
              });
            }
          } finally {
            isApplyingHistoryRef.current = false;
          }
        }
      } catch (err) {
        if (!disposed && !isAbortError(err)) {
          nextRetryAtRef.current = Date.now() + ERROR_RETRY_COOLDOWN_MS;
          setLoadMoreError(err instanceof Error ? err.message : "Failed to load older candles");
        }
      } finally {
        if (!disposed) { isLoadingMoreRef.current = false; setLoadingMore(false); }
      }
    };
    loadOlderFnRef.current = () => void loadOlder();

    chart.subscribeCrosshairMove((param) => {
      const t = typeof param.time === "number" ? param.time : null;
      const bars = candlesRef.current;
      if (t !== null && byTimeRef.current.has(t)) {
        setIsHovering(true);
        setHovered(byTimeRef.current.get(t) ?? null);
      } else {
        setIsHovering(false);
        setHovered(bars[bars.length - 1] ?? null);
      }
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || isApplyingHistoryRef.current || !initialFramedRef.current) return;
      const prevFrom = lastFromRef.current;
      lastFromRef.current = range.from;
      if (prevFrom !== null && range.from < prevFrom && range.from < SCROLL_LEFT_THRESHOLD) {
        void loadOlder();
      }
    });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    });
    ro.observe(el);

    void (async () => {
      try {
        const res = await dataApi.previewDataset({
          venue: item.venue, venueSymbol: item.venue_symbol, interval,
          limit: PAGE_LIMIT, signal: ac.signal,
        });
        if (disposed) return;
        const { merged } = mergePreviewCandles(res.candles, []);
        const pf = inferPricePrecision(merged, item.asset_class, item.venue_symbol);
        setPrecision(pf.precision);
        candleSeries.applyOptions({ priceFormat: { type: "price", ...pf } });

        applySeriesData(merged);
        setTotalBars(res.total_bars);
        setSkippedInvalid(res.skipped_invalid ?? 0);
        hasMoreRef.current = Boolean(res.has_more);
        setHasMore(Boolean(res.has_more));

        const lastBar = merged[merged.length - 1];
        setHovered(lastBar ?? null);
        if (lastBar) addPreviewLastPriceLine(candleSeries, lastBar.close, colorsRef.current);

        if (merged.length > 0) {
          chart.priceScale("right").applyOptions({ autoScale: true });
          chart.timeScale().fitContent();
          lastFromRef.current = chart.timeScale().getVisibleLogicalRange()?.from ?? null;
          if (!prefsRef.current.autoScale) {
            rafId = requestAnimationFrame(() => {
              if (!disposed) chart.priceScale("right").applyOptions({ autoScale: false });
            });
          }
        }
        initialFramedRef.current = true;
      } catch (err) {
        if (!disposed && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load local candle preview");
        }
      } finally {
        if (!disposed) setLoadingInitial(false);
      }
    })();

    return () => {
      disposed = true;
      ac.abort();
      if (rafId !== null) cancelAnimationFrame(rafId);
      loadOlderFnRef.current = null;
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
    };
  }, [containerEl, item.venue, item.venue_symbol, item.asset_class, item.display_symbol, interval, retryToken]);

  useEffect(() => {
    const chart = chartRef.current;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    if (!chart || !cs || !vs) return;
    syncPreviewChartOptions(chart, cs, vs, candlesRef.current, item.display_symbol, interval, colors, chartPrefs);
  }, [colors, chartPrefs, interval, item.display_symbol]);

  return {
    containerRef: setContainerEl, hovered, isHovering, loadingInitial, loadingMore,
    error, loadMoreError, loadedCount, totalBars, skippedInvalid, hasMore,
    precision, fitScale, retryInitial, retryOlder, dismissLoadMoreError,
  };
}
