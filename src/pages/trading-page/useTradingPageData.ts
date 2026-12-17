import { useMemo } from "react";
import type { useChartPreferences } from "../../hooks/useChartPreferences.ts";
import { useOrders, usePositions } from "../../services/queries.ts";
import type { Symbol } from "../../services/schemas.ts";
import { useTradingStore } from "../../services/store.tsx";
import type { Timeframe } from "../trading/constants.ts";
import { useReplayChartData } from "../trading/useReplayChartData.ts";
import { useReplayPlayback } from "../trading/useReplayPlayback.ts";
import { getPipDigits } from "../trading/utils.ts";

export interface UseTradingPageDataParams {
  activeAccountId: string | null;
  selectedSymbol: string;
  timeframe: Timeframe;
  symbols: Symbol[];
  chartPrefs: ReturnType<typeof useChartPreferences>;
}

export function useTradingPageData({
  activeAccountId,
  selectedSymbol,
  symbols,
  chartPrefs,
}: Omit<UseTradingPageDataParams, "timeframe"> & { timeframe?: Timeframe }) {
  // Replay
  const { replayCandles, replayTradeEvents } = useReplayChartData(activeAccountId);
  useReplayPlayback(activeAccountId ?? "");

  // Positions & Orders
  const { data: positions = [] } = usePositions(activeAccountId);
  const { data: orders = [] } = useOrders(activeAccountId);
  const chartPositions = useMemo(
    () => (chartPrefs.overlayPositionsOnChart ? positions : []),
    [chartPrefs.overlayPositionsOnChart, positions],
  );
  const chartOrders = useMemo(
    () => (chartPrefs.overlayPositionsOnChart ? orders : []),
    [chartPrefs.overlayPositionsOnChart, orders],
  );
  const positionPnl = useMemo(
    () => positions.reduce((sum, position) => sum + (position.unrealizedPnl || 0), 0),
    [positions],
  );

  // Account & symbols info (granular selectors — never subscribe to live ticks here)
  const account = useTradingStore(
    (s) => s.accounts.find((a) => a.id === activeAccountId),
  );
  const symbolInfo = useMemo(
    () => symbols.find((s) => s.name === selectedSymbol) as Symbol | undefined,
    [symbols, selectedSymbol],
  );
  const pipDigits = useMemo(
    () => getPipDigits(symbolInfo, selectedSymbol),
    [symbolInfo, selectedSymbol],
  );

  return useMemo(
    () => ({
      replayCandles,
      replayTradeEvents,
      positions,
      orders,
      chartPositions,
      chartOrders,
      positionPnl,
      account,
      symbolInfo,
      pipDigits,
    }),
    [
      replayCandles,
      replayTradeEvents,
      positions,
      orders,
      chartPositions,
      chartOrders,
      positionPnl,
      account,
      symbolInfo,
      pipDigits,
    ],
  );
}
