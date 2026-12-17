import type { CandlestickData, Time } from "lightweight-charts";
import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { SymbolFeedInfo } from "../../../services/stores/feedStatusStore.ts";
import { formatCountdown } from "../utils.ts";
import { getRemainingCandleSeconds } from "../marketSession.ts";
import type { Timeframe } from "../constants.ts";
import type { TickData } from "./types.ts";

export function resolveCountdownAnchorPrice(
  tick: TickData | undefined,
  chartData: CandlestickData<Time>[],
  showBidLine: boolean,
  showAskLine: boolean,
): number | null {
  const lastClose = Number(chartData[chartData.length - 1]?.close) || 0;
  const isStale = Boolean(tick && lastClose > 0 && Math.abs(tick.bid - lastClose) / lastClose > 0.5);
  if (tick && !isStale) {
    if (!showBidLine && !showAskLine) return (tick.bid + tick.ask) / 2;
    if (showBidLine && showAskLine) return Math.min(tick.bid, tick.ask);
    return showBidLine ? tick.bid : tick.ask;
  }
  return lastClose > 0 ? lastClose : null;
}

export function useCandleCountdown(
  timeframe: Timeframe,
  setCountdown: Dispatch<SetStateAction<string>>,
  selectedSymbol: string = "BTCUSD",
  feedInfo?: SymbolFeedInfo,
  symbolInfo?: { category?: string; venue?: string },
) {
  useEffect(() => {
    const tickHandler = () => {
      const remSec = getRemainingCandleSeconds(selectedSymbol, timeframe, feedInfo, symbolInfo);
      setCountdown(remSec === null ? "" : formatCountdown(remSec));
    };
    tickHandler();
    const id = setInterval(tickHandler, 1000);
    return () => clearInterval(id);
  }, [timeframe, setCountdown, selectedSymbol, feedInfo, symbolInfo]);
}
