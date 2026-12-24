import type { IChartApi, IPriceLine, ISeriesApi } from "lightweight-charts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChartPreferences } from "../../../hooks/useChartPreferences.ts";
import type { DataInventoryItemDto, PreviewCandleDto } from "../../../services/api/dataClient.ts";
import type { ChartColors } from "../constants.ts";
import { mountPreviewChart } from "./previewChartController.ts";
import {
  syncPreviewChartOptions,
  syncPreviewLastPriceLine,
  type PreviewViewportAnchor,
} from "./previewChartSetup.ts";
import { mergePreviewCandles } from "./previewFormatters.ts";

export { mergePreviewCandles };

interface UsePreviewChartParams {
  item: DataInventoryItemDto;
  interval: string;
  colors: ChartColors;
  chartPrefs: ChartPreferences;
}

/** Standalone lightweight-charts preview with bidirectional loading and TF viewport anchoring. */
export function usePreviewChart({ item, interval, colors, chartPrefs }: UsePreviewChartParams) {
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<PreviewCandleDto | null>(null);
  const [isHovering, setIsHovering] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadedCount, setLoadedCount] = useState(0);
  const [totalBars, setTotalBars] = useState(0);
  const [skippedInvalid, setSkippedInvalid] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [hasNewer, setHasNewer] = useState(false);
  const [precision, setPrecision] = useState(2);
  const [retryToken, setRetryToken] = useState(0);

  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const lastPriceLineRef = useRef<IPriceLine | null>(null);
  const candlesRef = useRef<PreviewCandleDto[]>([]);
  const hasNewerRef = useRef(false);
  const colorsRef = useRef(colors);
  const prefsRef = useRef(chartPrefs);
  colorsRef.current = colors;
  prefsRef.current = chartPrefs;

  const anchorRef = useRef<PreviewViewportAnchor | null>(null);
  const prevItemKeyRef = useRef<string | null>(null);
  const prevVolColorKeyRef = useRef(`${colors.volumeUp}|${colors.volumeDown}`);
  const retryPageFnRef = useRef<(() => void) | null>(null);

  const retryInitial = useCallback(() => setRetryToken((n) => n + 1), []);
  const retryOlder = useCallback(() => {
    setLoadMoreError(null);
    retryPageFnRef.current?.();
  }, []);
  const dismissLoadMoreError = useCallback(() => setLoadMoreError(null), []);

  const { key: itemKey, venue, venue_symbol: venueSymbol, asset_class: assetClass, display_symbol: displaySymbol } = item;

  useEffect(() => {
    const el = containerEl;
    if (!el) return;

    if (prevItemKeyRef.current !== itemKey) {
      anchorRef.current = null;
      prevItemKeyRef.current = itemKey;
    }
    const pendingAnchor = anchorRef.current;
    anchorRef.current = null;

    setHovered(null);
    setIsHovering(false);
    setError(null);
    setLoadMoreError(null);
    setLoadedCount(0);
    setTotalBars(0);
    setSkippedInvalid(0);
    setHasMore(false);
    setHasNewer(false);
    setLoadingMore(false);
    setLoadingNewer(false);
    setLoadingInitial(true);

    const controller = mountPreviewChart({
      el,
      item: { venue, venue_symbol: venueSymbol, asset_class: assetClass, display_symbol: displaySymbol },
      interval,
      pendingAnchor,
      saveAnchor: (anchor) => {
        anchorRef.current = anchor;
      },
      refs: {
        chartRef,
        candleSeriesRef,
        volSeriesRef,
        lastPriceLineRef,
        candlesRef,
        hasNewerRef,
        colorsRef,
        prefsRef,
      },
      cb: {
        setHovered,
        setIsHovering,
        setLoadingInitial,
        setLoadingMore,
        setLoadingNewer,
        setError,
        setLoadMoreError,
        setLoadedCount,
        setTotalBars,
        setSkippedInvalid,
        setHasMore,
        setHasNewer,
        setPrecision,
      },
    });
    retryPageFnRef.current = controller.retryPage;
    return () => {
      retryPageFnRef.current = null;
      controller.destroy();
    };
  }, [containerEl, itemKey, venue, venueSymbol, assetClass, displaySymbol, interval, retryToken]);

  useEffect(() => {
    const chart = chartRef.current;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    if (!chart || !cs || !vs) return;
    const volKey = `${colors.volumeUp}|${colors.volumeDown}`;
    const recolorVolume = prevVolColorKeyRef.current !== volKey;
    prevVolColorKeyRef.current = volKey;
    syncPreviewChartOptions(
      chart, cs, vs, candlesRef.current, displaySymbol, interval, colors, chartPrefs, recolorVolume,
    );
    lastPriceLineRef.current = syncPreviewLastPriceLine(
      cs, lastPriceLineRef.current, candlesRef.current, colors, hasNewerRef.current,
    );
  }, [colors, chartPrefs, interval, displaySymbol]);

  return {
    containerRef: setContainerEl, hovered, isHovering, loadingInitial, loadingMore, loadingNewer,
    error, loadMoreError, loadedCount, totalBars, skippedInvalid, hasMore, hasNewer,
    precision, retryInitial, retryOlder, dismissLoadMoreError,
  };
}
