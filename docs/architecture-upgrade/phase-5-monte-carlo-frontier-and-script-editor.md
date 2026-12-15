# Phase 5: Monte Carlo, Efficient Frontier & In-Browser Script Editor

**Status:** Complete & Verified  
**Branch:** `architecture_upgrade_67`

---

## 1. Summary of Changes

Phase 5 implements Project Quant's quantitative research lab and sandboxed Python strategy authoring UI, running on Phase 3's fenced Postgres worker queue cleanly under the 300-line/file rule.

### A. Quantitative Research Modules (`backend/src/quant_engine/research/`)
- **Dependencies (`backend/pyproject.toml`, `backend/uv.lock`)**: Added `scipy>=1.14.0`, `numba>=0.60.0`, and `duckdb>=1.1.0` (`scipy==1.18.1`, `numba==0.68.1`, `duckdb==2.0.1`).
- **Monte Carlo ([monte_carlo.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/research/monte_carlo.py))**: Seeded determinism (`np.random.default_rng(seed)`) paired with Numba `@njit(cache=True)` path evaluators (`_eval_pnl_paths`, `_eval_return_paths`) supporting `trade_reshuffle`, `block_bootstrap`, and `slippage_sensitivity` across 1k–10k paths (outputting `p5`/`p25`/`p50`/`p75`/`p95` terminal equity, max drawdown risk, loss/ruin probability, percentile fan curve, and slippage sweep).
- **Efficient Frontier ([efficient_frontier.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/research/efficient_frontier.py))**: `load_multi_asset_daily_returns()` uses DuckDB with explicit `SET TimeZone = 'UTC'` and `DATE_TRUNC('day', ts AT TIME ZONE 'UTC')` SQL `INNER JOIN`s across Spot Parquet partitions (with optional `allow_rest_fallback` writing temp Parquet files cleanly without requiring `pyarrow`); `run_efficient_frontier()` computes annualized returns & covariance (`365` periods/year) and optimizes Min-Variance, Max-Sharpe ($\sqrt{365}$), Equal-Weight, frontier curve, and seeded random portfolios via `scipy.optimize.minimize` (`SLSQP`, `0 <= w <= 1`, `sum(w) == 1`).

### B. Fenced Worker Queue, Sandbox Limits & Strict AST Allowlist
- **Alembic Schema (`0002_phase5_research_jobs.py`, [models.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/db/models.py))**: Added indexed `job_type` (`"backtest" | "monte_carlo" | "efficient_frontier"`) and nullable `script_id` on `backtest_runs`.
- **AST Allowlist ([safety.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_sdk/safety.py))**: Upgraded to strict `ALLOWED_MODULES` (`__future__`, `collections`, `dataclasses`, `datetime`, `decimal`, `math`, `numpy`, `polars`, `quant_sdk`, `statistics`, `typing`), banned IO/file/dunder reflection (`fromfile`, `read_parquet`, `read_csv`, `__subclasses__`, `__globals__`, etc.), and lookahead checks (`.shift(-k)`, `rolling(..., center=True)`).
- **Worker Sandbox & Dispatch ([sandbox.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/sandbox.py), [research_runner.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/research_runner.py), [supervisor.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/supervisor.py), [job_runner.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/job_runner.py), [queue.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/queue.py))**: Enforces child `RLIMIT_CPU` via `make_rlimit_preexec` (with `RLIMIT_AS` compatibility verified for `numpy`/`polars` at 4 GiB virtual arena), `MAX_CHILD_OUTPUT_BYTES` (262,144 bytes) output cap via `read_capped_streams`, sanitized env, and `verify_vectorized_prefix_canary` causality verification on custom user strategies.
- **FastAPI Routes, Caching, Live REST Fallback & Launcher ([market_cache.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/market_cache.py), [routes_scripts.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_scripts.py), [routes_research.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_research.py), [routes_backtests.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_backtests.py), [routes_market.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_market.py), [binance_rest.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/binance_rest.py), [config.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/config.py), [app.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/app.py), [run_project_Quant.sh](file:///home/pavan/AntiGravity%20stuff/Project_Quant/run_project_Quant.sh))**: Added `/api/scripts` validation & CRUD (built-in scripts protected with HTTP 403; deleting user scripts nulls `BacktestRunRow.script_id`), `/api/research/{monte-carlo,efficient-frontier,{run_id}/artifacts}`, parallel Spot mirror racing + keep-alive `httpx` pool in `binance_rest.py`, in-memory Parquet + TTL/singleflight REST caching in `market_cache.py`, live REST fallback for un-downloaded symbols in `job_runner.py`, throttled live-tick DB bracket checks & clean `ws_market` disconnect handling in `app.py`, `shortTtlCache.ts` boot dedup, `5m` `localStorage` ticker cache + Spot racing in `tickers.ts`, removed multi-TF prefetch storm in `useChartViewportController.ts`, `OrderPanel.tsx` dead code cleanup (`220` lines), and `run_project_Quant.sh`.

### C. Frontend Research & Script Editor UI
- [backtestClient.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/api/backtestClient.ts): Typed endpoints for Monte Carlo, Efficient Frontier, and Script AST validation/CRUD.
- [MonteCarloView.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/MonteCarloView.tsx), [PortfolioFrontierPanel.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/PortfolioFrontierPanel.tsx), [PythonScriptModal.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/PythonScriptModal.tsx), [BacktestResultsView.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/BacktestResultsView.tsx), and [BacktesterPanel.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/BacktesterPanel.tsx): Integrated cleanly under the Bottom Panel `Backtester` tab using Design System components & semantic tokens with zero hardcoded hex colors and without touching chart viewport/zoom state.

---

## 2. Verification & Layer B Review

- **`node scripts/scope_check.mjs`**: exit `1` (`BLAST RADIUS > 1`).
- **300-Line Limit**: Verified all modified/created `src/` and `backend/src/` files are strictly `< 300` lines (`OrderPanel.tsx` trimmed from 282 to 220 lines).
- **`npm run verify:all`**: exit `0`:
  - `tsc --noEmit`: 0 errors
  - `eslint src/`: 0 errors (16 pre-existing warnings)
  - `vitest run`: `28` test files, `244` tests passed
  - `vite build`: succeeded
  - `ruff check backend` & `ruff format --check backend`: `68` files formatted, 0 issues
  - `mypy backend/src backend/tests`: `0` issues across `68` source files
  - `pytest backend/tests`: `45` passed (including [test_phase5_research_and_sandbox.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/tests/test_phase5_research_and_sandbox.py))
- **Playwright E2E**:
  - `npm run test:e2e`: `1` passed
  - `npm run test:e2e:api` ([api-mode.spec.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/tests/e2e/api-mode.spec.ts)): `1` passed against live FastAPI + Fenced Worker + Postgres 16 + Vite (Spot `MARKET` order + partial close + reload persistence + `sma_crossover` backtest + Monte Carlo run + AST validate modal + Efficient Frontier tab, `0` console/page errors).
- **Layer B Fresh-Context Review** (`ffd16f03-c953-4bac-8cc4-9c522e5c1d53`): **PASS** across all 6 checklist items with `0` blockers.
