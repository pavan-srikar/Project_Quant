import type { IChartApi } from "lightweight-charts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCandles } from "../../services/queries.ts";
import { useTradingStore } from "../../services/store.tsx";
import { setRepositoryAnchor } from "../../services/market-data/index.ts";
import type { Candle } from "../../services/schemas.ts";
import { TF_INTERVAL_MS, TIMEFRAMES, type Timeframe } from "../trading/constants.ts";
import { getChartPriceRange, getChartTimeScaleState } from "../trading/chart/chartFraming.ts";
import type { ChartTimeScaleState } from "../../services/stores/useTradingStore.ts";

/**
 * Returns true ONLY when `allCandles` genuinely extends `candles` on the SAME `timeframe`
 * all the way to the live edge via forward pagination. Never returns true on stale
 * previous-timeframe `allCandles` (e.g. 4h data left over right after switching to 30m).
 */
export function hasForwardExtendedToLive(
  allCandles: readonly Candle[],
  candles: readonly Candle[],
  timeframe: Timeframe,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (candles.length === 0 || allCandles.length <= candles.length) return false;
  const tfSec = (TF_INTERVAL_MS[timeframe] ?? 3600_000) / 1000;
  const liveThresholdSec = Math.max(86400 * 3, tfSec * 6);
  const candlesLastTime = Number(candles[candles.length - 1]?.time ?? 0);
  const newestTime = Number(allCandles[allCandles.length - 1]?.time ?? 0);
  if (!(newestTime > candlesLastTime) || nowSec - newestTime > liveThresholdSec) {
    return false;
  }
  // Verify the tail of allCandles actually uses this timeframe's cadence (rejects stale 4h bars on 30m)
  let minTailDelta = Number.POSITIVE_INFINITY;
  const startIdx = Math.max(1, allCandles.length - 5);
  for (let i = startIdx; i < allCandles.length; i++) {
    const delta = Number(allCandles[i]!.time) - Number(allCandles[i - 1]!.time);
    if (delta > 0 && delta < minTailDelta) minTailDelta = delta;
  }
  if (tfSec < 86400 && minTailDelta > tfSec * 1.5) return false;
  // Verify allCandles actually includes candles' last bar (contiguous forward extension, not an unrelated slice)
  const target = candlesLastTime;
  let lo = 0;
  let hi = allCandles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = Number(allCandles[mid]!.time);
    if (t === target) return true;
    if (t < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

export interface HistoricalAnchor {
  symbol: string;
  centerTime: number;
  fromTime: number;
  toTime: number;
  barCount: number;
  lastVisibleTime?: number;
  lastVisibleEndTime?: number;
  rightMarginBars?: number;
  priceRange?: { min: number; max: number } | null;
  timeScaleState?: ChartTimeScaleState | null;
}

export function useChartViewportController(
  selectedSymbol: string,
  mainChart: IChartApi | null,
  allCandles: Candle[],
  replayVersion?: number,
) {
  // Chart timeframe persistence across symbols
  const [timeframe, setTimeframe] = useState<Timeframe>(() => {
    const saved = localStorage.getItem("trading_timeframe");
    return saved && TIMEFRAMES.includes(saved as Timeframe) ? (saved as Timeframe) : "4h";
  });

  const [historicalTargetTime, setHistoricalTargetTime] = useState<number | undefined>(undefined);

  const candleLimit = useMemo(() => {
    switch (timeframe) {
      case "1w":
        return 520;
      default:
        return 1_000;
    }
  }, [timeframe]);

  const { data: candles = [], isFetching: candlesLoading } = useCandles(
    selectedSymbol,
    timeframe,
    candleLimit,
    replayVersion,
    historicalTargetTime,
  );

  const prevTfForLiveResetRef = useRef<Timeframe>(timeframe);

  // Only clear historicalTargetTime once forward pagination reaches live AND
  // the visible viewport itself reaches the live edge (never mid-history).
  useEffect(() => {
    const prevTf = prevTfForLiveResetRef.current;
    prevTfForLiveResetRef.current = timeframe;
    if (prevTf !== timeframe) return;
    if (historicalTargetTime === undefined || candlesLoading) return;
    if (!hasForwardExtendedToLive(allCandles, candles, timeframe)) return;

    const chart = mainChart ?? (window as any).__mainChart;
    const totalBars = allCandles.length;
    const isNearLive = (toIdx: number | undefined) =>
      typeof toIdx === "number" && totalBars > 0 && toIdx >= totalBars - 30;

    try {
      const lr = chart?.timeScale?.()?.getVisibleLogicalRange?.();
      if (isNearLive(lr?.to)) {
        setHistoricalTargetTime(undefined);
        return;
      }
      const ts = chart?.timeScale?.();
      if (!ts?.subscribeVisibleLogicalRangeChange) return;
      const onRange = (range: { from: number; to: number } | null) => {
        if (isNearLive(range?.to)) {
          setHistoricalTargetTime(undefined);
        }
      };
      ts.subscribeVisibleLogicalRangeChange(onRange);
      return () => {
        try {
          ts.unsubscribeVisibleLogicalRangeChange(onRange);
        } catch {}
      };
    } catch {}
  }, [allCandles, candles, candlesLoading, historicalTargetTime, timeframe, mainChart]);

  const onTimeframeChange = useCallback(
    (tf: Timeframe) => {
      const chart = mainChart ?? (window as any).__mainChart;
      let anchor: HistoricalAnchor | null = null;

      if (chart) {
        try {
          const displayCandles = allCandles && allCandles.length > 0 ? allCandles : candles;
          const priceRange = getChartPriceRange(chart);
          const timeScaleState = getChartTimeScaleState(chart, displayCandles, timeframe);
          const vr = chart.timeScale().getVisibleRange();
          const lr = chart.timeScale().getVisibleLogicalRange();
          const totalBars = displayCandles.length;
          const ts = chart.timeScale() as any;
          const scrollPos = typeof ts.scrollPosition === "function" ? ts.scrollPosition() : 0;
          const hasValidVr =
            vr && typeof vr.from === "number" && typeof vr.to === "number" && vr.from < vr.to;
          const rightBarIdx = lr ? Math.min(totalBars - 1, Math.floor(lr.to)) : totalBars - 1;
          const rightMarginBars = lr && rightBarIdx >= 0
            ? Math.max(0, Math.round(lr.to - (rightBarIdx + 1)))
            : (timeScaleState?.rightMarginBars ?? (scrollPos > 0 ? scrollPos : 0));

          const nowSec = Math.floor(Date.now() / 1000);
          const curTfSec = (TF_INTERVAL_MS[timeframe] ?? 3600_000) / 1000;
          const liveThresholdSec = Math.max(86400 * 3, curTfSec * 6);
          const vrToSec = hasValidVr ? (vr.to as number) : 0;
          const lastBar = displayCandles[displayCandles.length - 1];
          const lastBarTime = lastBar ? Number(lastBar.time) : 0;
          const isLastBarLive = lastBarTime > 0 && (nowSec - lastBarTime <= liveThresholdSec);
          const isRightEdgeVisible = totalBars > 0 && lr
            ? (rightBarIdx >= totalBars - 2 && rightMarginBars <= 20)
            : false;
          // If the visible right edge is at live data, never treat a wide zoom as historical
          const isHistoricalTime = vrToSec > 0 && (nowSec - vrToSec > liveThresholdSec) && !(isRightEdgeVisible && isLastBarLive);
          const isAtLiveEdge = !isHistoricalTime && totalBars > 0 && lr
            ? (rightBarIdx >= totalBars - 2 && rightMarginBars <= 20)
            : !isHistoricalTime;
          const barCount = lr ? Math.round(lr.to - lr.from) : (timeScaleState?.visibleBars || 80);

          const fromTime = hasValidVr ? (vr.from as number) : 0;
          const toTime = hasValidVr ? (vr.to as number) : 0;
          const centerTime = hasValidVr ? Math.round((fromTime + toTime) / 2) : 0;
          const candleAtRight = rightBarIdx >= 0 && rightBarIdx < displayCandles.length ? displayCandles[rightBarIdx] : null;
          const lastVisibleEndTime = candleAtRight ? Number(candleAtRight.time) + curTfSec : (toTime > 0 ? toTime : undefined);
          const lastVisibleTime = candleAtRight ? Number(candleAtRight.time) : (timeScaleState?.lastVisibleTime ?? (toTime > 0 ? toTime : undefined));

          anchor = {
            symbol: selectedSymbol,
            fromTime: isAtLiveEdge ? 0 : fromTime,
            toTime: isAtLiveEdge ? 0 : toTime,
            centerTime: isAtLiveEdge ? 0 : centerTime,
            lastVisibleTime,
            lastVisibleEndTime,
            rightMarginBars,
            barCount,
            priceRange,
            timeScaleState: timeScaleState ? { ...timeScaleState, lastVisibleTime, lastVisibleEndTime, rightMarginBars } : null,
          };
        } catch {}
      }

      useTradingStore.getState().setChartViewportAnchor(anchor);
      if (anchor && anchor.fromTime > 0) {
        setRepositoryAnchor(anchor);
        // Pass the right edge so /market/candles (which treats target_time_sec as end_ms)
        // includes both the right visible candle and the preceding window.
        const nowSec = Math.floor(Date.now() / 1000);
        setHistoricalTargetTime(
          Math.min(nowSec, Math.round(anchor.lastVisibleEndTime ?? anchor.toTime ?? anchor.centerTime)),
        );
      } else {
        setRepositoryAnchor(null);
        setHistoricalTargetTime(undefined);
      }
      setTimeframe(tf);
      localStorage.setItem("trading_timeframe", tf);
    },
    [mainChart, allCandles, candles, selectedSymbol, timeframe],
  );

  const resetToLive = useCallback(() => {
    useTradingStore.getState().setChartViewportAnchor(null);
    setRepositoryAnchor(null);
    setHistoricalTargetTime(undefined);
  }, []);

  return {
    timeframe,
    setTimeframe,
    onTimeframeChange,
    candles,
    candlesLoading,
    resetToLive,
    historicalTargetTime,
  };
}
