import { request } from "./request.ts";

export interface VettedScript {
  id: string;
  name: string;
  description: string;
  mode: string;
  is_builtin: boolean;
  source_hash: string;
}

export interface BacktestMetricsDto {
  initial_cash: number;
  final_equity: number;
  total_return_pct: number;
  net_pnl: number;
  total_fees: number;
  max_drawdown_pct: number;
  sharpe_ratio: number;
  total_fills: number;
  closed_trades: number;
  win_rate_pct: number;
  profit_factor: number | null;
}

export interface BacktestRunDto {
  run_id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled";
  attempts: number;
  cancel_requested: boolean;
  script_id: string;
  instrument_ids: string[];
  interval: string;
  start_ts: string;
  end_ts: string;
  params: Record<string, unknown>;
  metrics: BacktestMetricsDto | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface BacktestTradeDto {
  fill_id: number;
  venue_symbol: string;
  side: "BUY" | "SELL";
  source: string;
  time: string;
  raw_price: string;
  fill_price: string;
  qty: string;
  notional: string;
  fee: string;
  realized_pnl: string;
}

export interface BacktestArtifactsDto {
  run_id: string;
  metrics: BacktestMetricsDto;
  equity_curve: Array<{ ts: string; equity: string; cash: string }>;
  drawdown_curve: Array<{ ts: string; drawdown_pct: number }>;
  trades: BacktestTradeDto[];
}

export const backtestApi = {
  listScripts: () => request<VettedScript[]>("/scripts"),
  listRuns: () => request<BacktestRunDto[]>("/backtests"),
  submit: (payload: {
    symbols: string[];
    interval: string;
    start: string;
    end: string;
    script_id: string;
    params: Record<string, unknown>;
  }) =>
    request<{ run_id: string; status: string }>("/backtests", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getRun: (runId: string) => request<BacktestRunDto>(`/backtests/${encodeURIComponent(runId)}`),
  cancelRun: (runId: string) =>
    request<{ run_id: string; status: string; cancel_requested: boolean }>(
      `/backtests/${encodeURIComponent(runId)}/cancel`,
      { method: "POST" },
    ),
  getArtifacts: (runId: string) =>
    request<BacktestArtifactsDto>(`/backtests/${encodeURIComponent(runId)}/artifacts`),
};
