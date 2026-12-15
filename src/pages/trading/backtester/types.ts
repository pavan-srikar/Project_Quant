import type { BacktestTradeDto } from "../../../services/api/backtestClient.ts";

export interface ChartBacktestOverlay {
  symbol: string;
  trades: BacktestTradeDto[];
}
