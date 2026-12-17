import { useEffect, useMemo, useRef, type RefObject } from "react";
import { areCandlesConnecting } from "../../../services/market-data/index.ts";
import type { Candle } from "../../../services/schemas.ts";
import { TF_INTERVAL_MS, type Timeframe } from "../constants.ts";
import type { ChartColors } from "./types.ts";
import { useChartData } from "./useChartDataPipeline.ts";

export interface UseCandlesMergeParams {
  candles: Candle[];
  historicalExtra: Candle[];
  drawingManagerRef: RefObject<any>;
  onAllCandlesChange?: (candles: Candle[]) => void;
  colors: ChartColors;
  timeframe?: Timeframe;
  selectedSymbol?: string;
}

export function useCandlesMerge({
  candles,
  historicalExtra,
  drawingManagerRef,
  onAllCandlesChange,
  colors,
  timeframe = "4h",
  selectedSymbol = "",
}: UseCandlesMergeParams) {
  const mergeKey = `${selectedSymbol}:${timeframe}`;
  const prevMergeKeyRef = useRef(mergeKey);
  useEffect(() => {
    prevMergeKeyRef.current = mergeKey;
  }, [mergeKey]);
  const preservedRef = useRef<{ key: string; candles: Candle[] }>({
    key: mergeKey,
    candles: [],
  });
  if (preservedRef.current.key !== mergeKey) {
    preservedRef.current = { key: mergeKey, candles: [] };
  }

  const allCandles = useMemo(() => {
    const isSameInstrument = prevMergeKeyRef.current === mergeKey;

    // Validate that historicalExtra belongs to this symbol+timeframe and matches cadence
    let validExtra = isSameInstrument ? historicalExtra : [];
    if (validExtra.length >= 2) {
      const expectedSec = (TF_INTERVAL_MS[timeframe] ?? 60_000) / 1000;
      let minDelta = Number.POSITIVE_INFINITY;
      const sampleEnd = Math.min(validExtra.length, 12);
      for (let i = 1; i < sampleEnd; i++) {
        const d = Math.abs(validExtra[i]!.time - validExtra[i - 1]!.time);
        if (d > 0 && d < minDelta) minDelta = d;
      }
      if (
        minDelta < expectedSec * 0.9 ||
        (expectedSec < 86400 && minDelta > expectedSec * 1.5)
      ) {
        validExtra = [];
      }
    }

    if (validExtra.length > 0 && candles.length > 0) {
      const expectedSec = (TF_INTERVAL_MS[timeframe] ?? 60_000) / 1000;
      const maxGapSec = Math.max(expectedSec * 4, 4 * 86400);
      const extraLast = validExtra[validExtra.length - 1]!.time;
      const extraFirst = validExtra[0]!.time;
      const candlesFirst = candles[0]!.time;
      const candlesLast = candles[candles.length - 1]!.time;
      if (extraLast < candlesFirst && candlesFirst - extraLast > maxGapSec) {
        validExtra = [];
      } else if (candlesLast < extraFirst && extraFirst - candlesLast > maxGapSec) {
        validExtra = [];
      }
    }

    const base =
      preservedRef.current.key === mergeKey &&
      preservedRef.current.candles.length > 0 &&
      candles.length > 0 &&
      areCandlesConnecting(preservedRef.current.candles, candles, timeframe)
        ? preservedRef.current.candles
        : [];

    if (base.length === 0 && validExtra.length === 0) return candles;
    if (candles.length === 0) return validExtra;
    const map = new Map<number, Candle>();
    for (const c of base) map.set(c.time, c);
    for (const c of validExtra) {
      if (!map.has(c.time)) map.set(c.time, c);
    }
    for (const c of candles) map.set(c.time, c);
    return Array.from(map.values()).sort((a, b) => a.time - b.time);
  }, [historicalExtra, candles, timeframe, mergeKey]);

  useEffect(() => {
    preservedRef.current = { key: mergeKey, candles: allCandles };
  }, [mergeKey, allCandles]);
  const allCandlesRef = useRef(allCandles);
  allCandlesRef.current = allCandles;

  const { chartData, volumeData } = useChartData(allCandles, colors);

  const chartDataRef = useRef(chartData);
  chartDataRef.current = chartData;

  useEffect(() => {
    drawingManagerRef.current?.setGetCandles(() => chartDataRef.current);
  }, [chartData, drawingManagerRef]);

  const lastEmittedCandlesRef = useRef<Candle[]>([]);
  useEffect(() => {
    if (allCandles.length === 0) {
      if (lastEmittedCandlesRef.current.length > 0) {
        lastEmittedCandlesRef.current = [];
        onAllCandlesChange?.([]);
      }
      return;
    }
    if (allCandles !== lastEmittedCandlesRef.current) {
      const prev = lastEmittedCandlesRef.current;
      if (
        prev.length !== allCandles.length ||
        prev[0]?.time !== allCandles[0]?.time ||
        prev[prev.length - 1]?.time !== allCandles[allCandles.length - 1]?.time
      ) {
        lastEmittedCandlesRef.current = allCandles;
        onAllCandlesChange?.(allCandles);
      }
    }
  }, [allCandles, onAllCandlesChange]);

  return {
    allCandles,
    allCandlesRef,
    chartData,
    volumeData,
  };
}
