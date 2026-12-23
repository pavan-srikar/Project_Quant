import type { CandlestickData, IChartApi, ISeriesApi, Time } from "lightweight-charts";
import { useEffect, useRef, type RefObject } from "react";
import { useTradingStore } from "../../../services/store.tsx";
import { useFeedStatusStore } from "../../../services/stores/feedStatusStore.ts";
import { getMarketSessionState } from "../marketSession.ts";
import type { TickData } from "./types.ts";
import { resolveCountdownAnchorPrice } from "./useCandleCountdown.ts";

export interface PriceAxisCountdownProps {
  containerRef: RefObject<HTMLDivElement | null>;
  chartRef: RefObject<IChartApi | null>;
  candleSeriesRef: RefObject<ISeriesApi<"Candlestick"> | null>;
  chartData: CandlestickData<Time>[];
  selectedSymbol?: string;
  symbolInfo?: { category?: string; venue?: string };
  tick?: TickData;
  suppressLiveTick?: boolean;
  pipDigits: number;
  countdown: string;
  showCountdown: boolean;
  showBidLine: boolean;
  showAskLine: boolean;
  chartEpoch: number;
}

export function PriceAxisCountdown({
  containerRef, chartRef, candleSeriesRef, chartData, selectedSymbol = "", symbolInfo,
  tick, suppressLiveTick = false, pipDigits, countdown, showCountdown, showBidLine, showAskLine, chartEpoch,
}: PriceAxisCountdownProps) {
  const gutterRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const storeTick = useTradingStore((s) =>
    suppressLiveTick || !selectedSymbol ? undefined : s.ticks[selectedSymbol],
  );
  const activeTick = suppressLiveTick ? undefined : (tick ?? storeTick);
  const feedInfo = useFeedStatusStore((s) => s.symbolFeeds[selectedSymbol.toUpperCase()]);
  const { marketOpen } = getMarketSessionState(selectedSymbol, feedInfo, symbolInfo);
  const anchorPrice = resolveCountdownAnchorPrice(activeTick, chartData, showBidLine, showAskLine);
  const hasCountdown = Boolean(countdown && showCountdown);
  const isUnifiedMode = !showBidLine && !showAskLine;

  const anchorPriceRef = useRef<number | null>(anchorPrice);
  anchorPriceRef.current = anchorPrice;
  const scheduleSyncRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const container = containerRef.current;
    const gutter = gutterRef.current;
    const el = badgeRef.current;
    if (!gutter || !el) return;
    if (!chart || !series || !marketOpen || (!isUnifiedMode && !hasCountdown)) {
      gutter.style.display = "none";
      scheduleSyncRef.current = null;
      return;
    }

    let rafId = 0;
    const sync = () => {
      rafId = 0;
      const price = anchorPriceRef.current;
      if (price == null) {
        gutter.style.display = "none";
        return;
      }
      const y = series.priceToCoordinate(price);
      const paneH =
        typeof (chart as unknown as { paneSize?: () => { height: number } }).paneSize === "function"
          ? (chart as unknown as { paneSize: () => { height: number } }).paneSize().height
          : (container?.clientHeight ?? 0);
      const psWidth = chart.priceScale("right")?.width?.() || 80;
      const minY = isUnifiedMode ? (hasCountdown ? 18 : 10) : 10;
      const maxY = isUnifiedMode ? (hasCountdown ? 22 : 14) : 22;
      if (y == null || Number.isNaN(y) || y < minY || (paneH > 0 && y > paneH - maxY)) {
        gutter.style.display = "none";
        return;
      }
      gutter.style.display = "block";
      gutter.style.width = `${psWidth}px`;
      el.style.top = isUnifiedMode ? `${Math.round(y)}px` : `${Math.round(y + 8)}px`;
      el.style.maxWidth = `${Math.max(psWidth - 2, 56)}px`;
    };
    const scheduleSync = () => { if (!rafId) rafId = requestAnimationFrame(sync); };
    scheduleSyncRef.current = scheduleSync;

    sync();
    const ts = chart.timeScale();
    ts.subscribeVisibleLogicalRangeChange(scheduleSync);
    const ro = container ? new ResizeObserver(scheduleSync) : null;
    if (ro && container) ro.observe(container);

    let dragging = false;
    const onDown = () => { dragging = true; };
    const onUp = () => { dragging = false; scheduleSync(); };
    const onMove = () => { if (dragging) scheduleSync(); };
    container?.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    container?.addEventListener("wheel", scheduleSync, { passive: true });

    return () => {
      scheduleSyncRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      try { ts.unsubscribeVisibleLogicalRangeChange(scheduleSync); } catch {}
      ro?.disconnect();
      container?.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onMove);
      container?.removeEventListener("wheel", scheduleSync);
    };
  }, [marketOpen, hasCountdown, isUnifiedMode, chartEpoch, chartRef, candleSeriesRef, containerRef]);

  useEffect(() => {
    if (anchorPrice == null && gutterRef.current) {
      gutterRef.current.style.display = "none";
      return;
    }
    scheduleSyncRef.current?.();
  }, [anchorPrice, chartData, marketOpen, hasCountdown, isUnifiedMode, chartEpoch]);

  const priceText = anchorPrice != null ? anchorPrice.toFixed(pipDigits) : "";

  return (
    <div ref={gutterRef} style={{ display: "none" }} className="absolute top-0 bottom-0 right-0 z-10 pointer-events-none select-none">
      <div
        ref={badgeRef}
        style={{ left: 0 }}
        data-testid="price-axis-countdown"
        className={`absolute flex flex-col justify-center bg-primary text-primary-foreground font-mono tabular-nums rounded-r-sm shadow-sm ${
          isUnifiedMode
            ? "-translate-y-1/2 pl-[9px] pr-[7px] py-[2px]"
            : "pl-[9px] pr-[6px] py-[2px]"
        }`}
      >
        {isUnifiedMode && (
          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[4px] h-[1px] bg-primary-foreground/90" />
        )}
        {isUnifiedMode && priceText && (
          <span className="text-xs font-semibold leading-[14px] text-left">
            {priceText}
          </span>
        )}
        {hasCountdown && (
          <span className={isUnifiedMode ? "text-2xs leading-[13px] text-primary-foreground/90 text-left" : "text-2xs leading-[13px] text-primary-foreground text-left"}>
            {countdown}
          </span>
        )}
      </div>
    </div>
  );
}
