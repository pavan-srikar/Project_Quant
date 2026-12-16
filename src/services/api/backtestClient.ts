import { request } from "./request.ts";

export interface VettedScript {
  id: string;
  name: string;
  description: string;
  mode: string;
  is_builtin: boolean;
  source_hash: string;
  source_code?: string;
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
  job_type?: "backtest" | "monte_carlo" | "efficient_frontier";
  status: "queued" | "running" | "succeeded" | "failed" | "canceled";
  attempts: number;
  cancel_requested: boolean;
  script_id: string | null;
  instrument_ids: string[];
  interval: string;
  start_ts: string;
  end_ts: string;
  params: Record<string, unknown>;
  metrics: Record<string, unknown> | BacktestMetricsDto | null;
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

export type MonteCarloMethod = "trade_reshuffle" | "block_bootstrap" | "slippage_sensitivity";

export interface MonteCarloResultDto {
  method: MonteCarloMethod;
  seed: number;
  num_paths: number;
  observations: number;
  initial_cash: number;
  terminal_equity: Record<"p5" | "p25" | "p50" | "p75" | "p95" | "mean", number>;
  max_drawdown_pct: Record<"p50" | "p95" | "worst", number>;
  prob_loss_pct: number;
  prob_ruin_pct: number;
  fan_curve: Array<{ step: number; p5: number; p50: number; p95: number }>;
  slippage_curve: Array<{
    slippage_bps: number;
    final_equity: number;
    total_return_pct: number;
    net_pnl: number;
    max_drawdown_pct: number;
  }>;
}

export interface PortfolioAllocationDto {
  expected_return_pct: number;
  volatility_pct: number;
  sharpe_ratio: number;
  weights: Record<string, number>;
}

export interface EfficientFrontierResultDto {
  symbols: string[];
  observations: number;
  periods_per_year?: number;
  start_date?: string;
  end_date?: string;
  alignment?: {
    alignment_mode: string;
    periods_per_year: number;
    flat_fill_counts: Record<string, number>;
    asset_classes: Record<string, string>;
  };
  annualized_returns_pct: Record<string, number>;
  min_variance: PortfolioAllocationDto;
  max_sharpe: PortfolioAllocationDto;
  equal_weight: PortfolioAllocationDto;
  frontier_points: PortfolioAllocationDto[];
  random_portfolios: Array<{
    expected_return_pct: number;
    volatility_pct: number;
    sharpe_ratio: number;
  }>;
}

export const backtestApi = {
  listScripts: () => request<VettedScript[]>("/scripts"),
  validateScript: (source_code: string) =>
    request<{ valid: boolean; errors: string[] }>("/scripts/validate", {
      method: "POST",
      body: JSON.stringify({ source_code }),
    }),
  createScript: (payload: { name: string; description: string; source_code: string }) =>
    request<VettedScript>("/scripts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateScript: (id: string, payload: { name: string; description: string; source_code: string }) =>
    request<VettedScript>(`/scripts/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteScript: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/scripts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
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

export const researchApi = {
  submitMonteCarlo: (payload: {
    source_run_id: string;
    method: MonteCarloMethod;
    num_paths: number;
    block_size?: number;
    seed: number;
  }) =>
    request<{ run_id: string; job_type: string; status: string }>("/research/monte-carlo", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  submitEfficientFrontier: (payload: {
    symbols: string[];
    start: string;
    end: string;
    risk_free_rate?: number;
    num_points?: number;
    seed: number;
    alignment?: "intersection" | "calendar_ffill";
  }) =>
    request<{ run_id: string; job_type: string; status: string }>("/research/efficient-frontier", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getArtifacts: <T,>(runId: string) =>
    request<{ run_id: string; job_type: string; result: T }>(
      `/research/${encodeURIComponent(runId)}/artifacts`,
    ),
};
