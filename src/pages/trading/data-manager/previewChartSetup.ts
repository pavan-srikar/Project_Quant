import {
  createChart,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { ChartPreferences } from "../../../hooks/useChartPreferences.ts";
import type { PreviewCandleDto } from "../../../services/api/dataClient.ts";
import { buildChartOptions } from "../chart/chartConfig.ts";
import type { ChartColors } from "../constants.ts";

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

export function addPreviewLastPriceLine(
  candleSeries: ISeriesApi<"Candlestick">,
  price: number,
  colors: ChartColors,
): void {
  candleSeries.createPriceLine({
    price,
    color: colors.positionLong,
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: true,
    title: "",
    axisLabelColor: colors.positionLong,
    axisLabelTextColor: colors.background,
  });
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
): void {
  chart.applyOptions(buildChartOptions(colors, prefs, interval, symbol));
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
  if (bars.length > 0) volSeries.setData(toVolumePoints(bars, colors));
}
