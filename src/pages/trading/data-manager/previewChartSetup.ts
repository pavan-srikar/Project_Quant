import {
  createChart,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { ChartPreferences } from "../../../hooks/useChartPreferences.ts";
import type { PreviewCandleDto } from "../../../services/api/dataClient.ts";
import { buildChartOptions } from "../chart/chartConfig.ts";
import {
  frameHistoricalViewport,
  frameLatestCandles,
  getChartPriceRange,
  getChartTimeScaleState,
  type ChartTimeScaleState,
} from "../chart/chartFraming.ts";
import { TF_INTERVAL_MS, type ChartColors, type Timeframe } from "../constants.ts";

export interface PreviewViewportAnchor {
  isHistorical: boolean;
  priceRange: { min: number; max: number } | null;
  timeScaleState: ChartTimeScaleState | null;
}

export function capturePreviewAnchor(
  chart: IChartApi,
  candleSeries: ISeriesApi<"Candlestick">,
  bars: readonly PreviewCandleDto[],
  interval: string,
  hasNewer: boolean,
): PreviewViewportAnchor | null {
  if (bars.length === 0) return null;
  const priceRange = getChartPriceRange(chart, candleSeries);
  const timeScaleState = getChartTimeScaleState(chart, bars, interval as Timeframe);
  const lr = chart.timeScale().getVisibleLogicalRange();
  const isAtLatest = !hasNewer && (!lr || Math.floor(lr.to) >= bars.length - 2);
  return { isHistorical: !isAtLatest, priceRange, timeScaleState };
}

export function applyPreviewInitialFrame(
  chart: IChartApi,
  candleSeries: ISeriesApi<"Candlestick">,
  bars: readonly PreviewCandleDto[],
  interval: string,
  keepAutoScale: boolean,
  anchor: PreviewViewportAnchor | null,
): number | null {
  if (bars.length === 0) return null;
  if (anchor?.timeScaleState && anchor.timeScaleState.barSpacing > 0) {
    const newTfSec =
      TF_INTERVAL_MS[interval as Timeframe] ? TF_INTERVAL_MS[interval as Timeframe] / 1000 : 3600;
    if (anchor.isHistorical && typeof anchor.timeScaleState.lastVisibleTime === "number") {
      frameHistoricalViewport(
        chart,
        bars,
        anchor.timeScaleState.lastVisibleTime,
        anchor.timeScaleState.visibleBars,
        keepAutoScale,
        null,
        anchor.priceRange,
        anchor.timeScaleState,
        candleSeries,
        interval as Timeframe,
      );
      return null;
    }
    const latestTsState: ChartTimeScaleState = anchor.timeScaleState.lastVisibleEndTime
      ? {
          ...anchor.timeScaleState,
          lastVisibleTime: anchor.timeScaleState.lastVisibleEndTime - newTfSec,
        }
      : anchor.timeScaleState;
    frameLatestCandles(
      chart,
      bars.length,
      keepAutoScale,
      anchor.priceRange,
      latestTsState,
      bars,
      candleSeries,
    );
    return null;
  }
  chart.priceScale("right").applyOptions({ autoScale: true });
  chart.timeScale().fitContent();
  if (!keepAutoScale) {
    return requestAnimationFrame(() => {
      try {
        chart.priceScale("right").applyOptions({ autoScale: false });
      } catch {
        /* chart disposed */
      }
    });
  }
  return null;
}

export function toCandlePoints(bars: PreviewCandleDto[]) {
  return bars.map((c) => ({
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));
}

export function toVolumePoints(bars: PreviewCandleDto[], colors: ChartColors) {
  return bars.map((c) => ({
    time: c.time as UTCTimestamp,
    value: c.volume,
    color: c.close >= c.open ? colors.volumeUp : colors.volumeDown,
  }));
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

export function createPreviewChartInstance(
  el: HTMLDivElement,
  symbol: string,
  interval: string,
  colors: ChartColors,
  prefs: ChartPreferences,
): {
  chart: IChartApi;
  candleSeries: ISeriesApi<"Candlestick">;
  volSeries: ISeriesApi<"Histogram">;
} {
  const opts = buildChartOptions(colors, prefs, interval, symbol);
  const chart = createChart(el, {
    ...opts,
    width: Math.max(240, el.clientWidth || 640),
    height: el.clientHeight || 360,
    timeScale: {
      ...opts.timeScale,
      timeVisible: interval !== "1d" && interval !== "1w",
      secondsVisible: false,
      rightOffset: 4,
    },
  });
  const candleSeries = chart.addCandlestickSeries({
    upColor: colors.up,
    downColor: colors.down,
    wickVisible: prefs.showWicks,
    wickUpColor: colors.up,
    wickDownColor: colors.down,
    borderVisible: prefs.showCandleBorders,
    borderUpColor: colors.up,
    borderDownColor: colors.down,
    lastValueVisible: false,
    priceLineVisible: false,
  });
  const volSeries = chart.addHistogramSeries({
    priceFormat: { type: "volume" },
    priceScaleId: "volume",
    lastValueVisible: false,
    priceLineVisible: false,
    visible: prefs.showVolume,
  });
  chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
  return { chart, candleSeries, volSeries };
}

export function syncPreviewLastPriceLine(
  candleSeries: ISeriesApi<"Candlestick">,
  existing: IPriceLine | null,
  bars: readonly PreviewCandleDto[],
  colors: ChartColors,
  hasNewer: boolean,
): IPriceLine | null {
  const lastBar = bars[bars.length - 1];
  if (hasNewer || !lastBar) {
    if (existing) {
      try {
        candleSeries.removePriceLine(existing);
      } catch {
        /* chart disposed */
      }
    }
    return null;
  }
  const opts = {
    price: lastBar.close,
    color: colors.positionLong,
    lineWidth: 1 as const,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: true,
    title: "",
    axisLabelColor: colors.positionLong,
    axisLabelTextColor: colors.background,
  };
  if (existing) {
    existing.applyOptions(opts);
    return existing;
  }
  return candleSeries.createPriceLine(opts);
}

export function syncPreviewChartOptions(
  chart: IChartApi,
  candleSeries: ISeriesApi<"Candlestick">,
  volSeries: ISeriesApi<"Histogram">,
  bars: PreviewCandleDto[],
  symbol: string,
  interval: string,
  colors: ChartColors,
  prefs: ChartPreferences,
  recolorVolume: boolean,
): void {
  // Never overwrite timeScale (rightOffset, barSpacing, timeVisible, secondsVisible) on live option sync.
  const { timeScale: _ts, ...nonTimeOpts } = buildChartOptions(colors, prefs, interval, symbol);
  void _ts;
  chart.applyOptions({
    ...nonTimeOpts,
    timeScale: { borderColor: colors.grid },
  });
  candleSeries.applyOptions({
    upColor: colors.up,
    downColor: colors.down,
    wickVisible: prefs.showWicks,
    wickUpColor: colors.up,
    wickDownColor: colors.down,
    borderVisible: prefs.showCandleBorders,
    borderUpColor: colors.up,
    borderDownColor: colors.down,
  });
  volSeries.applyOptions({ visible: prefs.showVolume });
  if (recolorVolume && bars.length > 0) volSeries.setData(toVolumePoints(bars, colors));
}
