import type {
  CandlestickData,
  HistogramData,
  IChartApi,
  ISeriesApi,
  Time,
} from "lightweight-charts";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { TF_INTERVAL_MS, type Timeframe } from "../constants.ts";
import { getChartPriceRange, setChartPriceRange } from "./chartFraming.ts";
import type { OhlcvLegend } from "./types.ts";
import { legendFromSeries } from "./useChartDataPipeline.ts";

export interface SeriesMetaSnapshot {
  key: string;
  time: number;
  lastTime?: number;
  length?: number;
}

export interface SyncSeriesParams {
  chart: IChartApi | null;
  series: ISeriesApi<"Candlestick">;
  volumeSeries: ISeriesApi<"Histogram"> | null;
  chartData: CandlestickData<Time>[];
  volumeData: HistogramData<Time>[];
  loadKey: string;
  chartDataKey: string;
  timeframe?: Timeframe;
  isNewChart: boolean;
  shouldReframe: boolean;
  autoScalePref: boolean;
  lastSetDataKeyRef: RefObject<string>;
  prevFirstTimeRef: RefObject<SeriesMetaSnapshot>;
  isApplyingHistoryRef?: RefObject<boolean>;
  historyApplySeqRef: RefObject<number>;
  setLegend: Dispatch<SetStateAction<OhlcvLegend | null>>;
}

export function syncSeriesDataWithLocks(params: SyncSeriesParams): void {
  const {
    chart,
    series,
    volumeSeries,
    chartData,
    volumeData,
    loadKey,
    chartDataKey,
    timeframe,
    isNewChart,
    shouldReframe,
    autoScalePref,
    lastSetDataKeyRef,
    prevFirstTimeRef,
    isApplyingHistoryRef,
    historyApplySeqRef,
    setLegend,
  } = params;

  if (!isNewChart && lastSetDataKeyRef.current === chartDataKey) return;

  const prev =
    prevFirstTimeRef.current.key === loadKey
      ? prevFirstTimeRef.current
      : { key: loadKey, time: 0, lastTime: 0, length: 0 };
  const prevFirstTime = prev.time;
  const prevLastTime = prev.lastTime ?? 0;
  const prevLen = prev.length ?? 0;
  const newFirstTime = Number((chartData[0] as { time?: Time })?.time ?? 0);
  const newLastTime = Number((chartData[chartData.length - 1] as { time?: Time })?.time ?? 0);

  if (!shouldReframe) {
    const ts = chart?.timeScale();
    const lr = ts?.getVisibleLogicalRange();
    const hasPrevSameLoadKey = prevFirstTimeRef.current.key === loadKey;
    const pr = !autoScalePref && hasPrevSameLoadKey ? getChartPriceRange(chart, series) : null;
    const rawPrepended =
      prevFirstTime > 0 && newFirstTime > 0 && newFirstTime < prevFirstTime
        ? chartData.findIndex((b) => Number(b.time) === prevFirstTime)
        : 0;
    const prepended = rawPrepended > 0 ? rawPrepended : 0;

    // Lock lr on forward history appends too: lightweight-charts otherwise preserves
    // scrollPosition relative to the new tail, teleporting the camera +1000 bars right.
    const deltaLen = prevLen > 0 ? chartData.length - prevLen : 0;
    const tfSec = (timeframe && TF_INTERVAL_MS[timeframe] ? TF_INTERVAL_MS[timeframe] : 60_000) / 1000;
    const nowSec = Math.floor(Date.now() / 1000);
    const isLiveTailTick =
      deltaLen <= 2 &&
      lr != null &&
      lr.to >= prevLen - 2 &&
      prevLastTime > 0 &&
      nowSec - prevLastTime <= Math.max(tfSec * 4, 300);
    const isForwardAppend =
      prevLen > 0 && deltaLen > 0 && newLastTime > prevLastTime && !isLiveTailTick;
    const shouldLockRange = Boolean(lr && ts && (prepended > 0 || isForwardAppend));

    if (shouldLockRange && isApplyingHistoryRef) {
      isApplyingHistoryRef.current = true;
    }

    series.setData(chartData);
    volumeSeries?.setData(volumeData);

    if (shouldLockRange && lr && ts) {
      try {
        ts.setVisibleLogicalRange({
          from: lr.from + prepended,
          to: lr.to + prepended,
        });
      } catch {}
      if (isApplyingHistoryRef) {
        const seq = ++historyApplySeqRef.current;
        requestAnimationFrame(() => {
          if (historyApplySeqRef.current === seq) {
            isApplyingHistoryRef.current = false;
          }
        });
      }
    }

    if (pr && pr.max > pr.min) {
      setChartPriceRange(chart, pr, series);
    }
  } else {
    series.setData(chartData);
    volumeSeries?.setData(volumeData);
  }

  lastSetDataKeyRef.current = chartDataKey;
  prevFirstTimeRef.current = {
    key: loadKey,
    time: newFirstTime,
    lastTime: newLastTime,
    length: chartData.length,
  };
  setLegend(legendFromSeries(chartData, volumeData));
}
