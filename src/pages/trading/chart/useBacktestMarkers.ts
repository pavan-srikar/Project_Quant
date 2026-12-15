import type { ISeriesApi, SeriesMarker, Time } from "lightweight-charts";
import { useEffect, type RefObject } from "react";
import type { ChartBacktestOverlay } from "../backtester/types.ts";

/**
 * Renders backtest fill markers onto the candlestick series strictly without
 * touching priceScale("right").autoScale, rightOffset, logicalRange, or colors.
 */
export function useBacktestMarkers(
  candleSeriesRef: RefObject<ISeriesApi<"Candlestick"> | null>,
  selectedSymbol: string,
  chartEpoch: number,
  overlay?: ChartBacktestOverlay | null,
) {
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    if (!overlay || overlay.symbol !== selectedSymbol || overlay.trades.length === 0) {
      series.setMarkers([]);
      return;
    }

    const markers: SeriesMarker<Time>[] = overlay.trades
      .map((t) => {
        const sec = Math.floor(Date.parse(t.time) / 1000);
        const isBuy = t.side === "BUY";
        return {
          time: sec as Time,
          position: isBuy ? ("belowBar" as const) : ("aboveBar" as const),
          color: isBuy ? "#0ecb81" : "#f6465d",
          shape: isBuy ? ("arrowUp" as const) : ("arrowDown" as const),
          text: `${t.side} @ ${Number(t.fill_price).toFixed(2)}`,
        };
      })
      .filter((m) => Number.isFinite(Number(m.time)))
      .sort((a, b) => Number(a.time) - Number(b.time));

    series.setMarkers(markers);
  }, [candleSeriesRef, selectedSymbol, chartEpoch, overlay]);
}
