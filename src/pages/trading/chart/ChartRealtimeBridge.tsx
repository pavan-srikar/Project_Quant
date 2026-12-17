import type { CandlestickData, ISeriesApi, Time } from "lightweight-charts";
import { useEffect, type RefObject } from "react";
import type { Symbol } from "../../../services/schemas.ts";
import { useTradingStore } from "../../../services/store.tsx";
import { useFeedStatusStore } from "../../../services/stores/feedStatusStore.ts";
import type { DrawingLine, Timeframe } from "../constants.ts";
import { getMarketSessionState } from "../marketSession.ts";
import { applyBidAskLines, applyServerCandle, applyTick } from "./realtimeFeed.ts";
import type { LiveCandleData, RtCtx, TickData } from "./types.ts";
import { useLineCrossAlerts } from "./useLineCrossAlerts.ts";

export interface ChartRealtimeBridgeProps {
  candleSeriesRef: RefObject<ISeriesApi<"Candlestick"> | null>;
  latestLiveCandleRef: RefObject<LiveCandleData | undefined>;
  lastCandleRef: RefObject<CandlestickData<Time> | null>;
  lastLoadKeyRef: RefObject<string>;
  drawingsRef: RefObject<DrawingLine[]>;
  chartData: CandlestickData<Time>[];
  selectedSymbol: string;
  timeframe: Timeframe;
  makeRtCtx: (series: ISeriesApi<"Candlestick">) => RtCtx;
  pipDigits: number;
  symbolInfo?: Symbol;
  showBidLine: boolean;
  showAskLine: boolean;
  suppressLiveTick?: boolean;
  propTick?: TickData;
  propLiveCandle?: LiveCandleData;
  chartEpoch?: number;
}

export function ChartRealtimeBridge({
  candleSeriesRef,
  latestLiveCandleRef,
  lastCandleRef,
  lastLoadKeyRef,
  drawingsRef,
  chartData,
  selectedSymbol,
  timeframe,
  makeRtCtx,
  pipDigits,
  symbolInfo,
  showBidLine,
  showAskLine,
  suppressLiveTick = false,
  propTick,
  propLiveCandle,
  chartEpoch,
}: ChartRealtimeBridgeProps) {
  const liveKey = `${selectedSymbol}:${timeframe}`;
  const storeTick = useTradingStore((s) =>
    suppressLiveTick ? undefined : s.ticks[selectedSymbol],
  );
  const storeLiveCandle = useTradingStore((s) =>
    suppressLiveTick ? undefined : s.liveCandleUpdates[liveKey],
  );
  const feedInfo = useFeedStatusStore((s) => s.symbolFeeds[selectedSymbol.toUpperCase()]);

  const tick = suppressLiveTick ? undefined : (propTick ?? storeTick);
  const liveCandle = suppressLiveTick ? undefined : (propLiveCandle ?? storeLiveCandle);

  // 1. Keep latest live candle buffered in ref for setData / reframe replay
  useEffect(() => {
    latestLiveCandleRef.current = liveCandle;
  }, [liveCandle, latestLiveCandleRef]);

  // 2. Server-aggregated CandleUpdate
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || !liveCandle || !lastCandleRef.current) return;
    applyServerCandle(liveCandle, makeRtCtx(series));
  }, [liveCandle, makeRtCtx, candleSeriesRef, lastCandleRef, chartEpoch]);

  // 3. Tick-based smoothing
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || !tick) return;
    if (lastLoadKeyRef.current !== `${selectedSymbol}:${timeframe}`) return;
    applyTick(tick, makeRtCtx(series));
  }, [tick, selectedSymbol, timeframe, makeRtCtx, candleSeriesRef, lastLoadKeyRef, chartEpoch]);

  // 4. Line-cross alerts
  useLineCrossAlerts(tick, drawingsRef, selectedSymbol, pipDigits);

  // 5. Live bid/ask price tracking lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const lastBar = chartData[chartData.length - 1];
    const lastClose = Number(lastBar?.close) || 0;
    const isStale = Boolean(
      tick && lastClose > 0 && Math.abs(tick.bid - lastClose) / lastClose > 0.5,
    );
    const { marketOpen } = getMarketSessionState(selectedSymbol, feedInfo, symbolInfo);
    applyBidAskLines(
      isStale ? undefined : tick,
      {
        showBidLine,
        showAskLine,
        fallbackPrice: lastClose > 0 ? lastClose : undefined,
        hideMidAxisLabel: !showBidLine && !showAskLine,
        marketOpen,
      },
      makeRtCtx(series),
    );
  }, [
    tick,
    selectedSymbol,
    feedInfo,
    symbolInfo,
    showBidLine,
    showAskLine,
    makeRtCtx,
    candleSeriesRef,
    chartData,
    chartEpoch,
  ]);

  return null;
}
