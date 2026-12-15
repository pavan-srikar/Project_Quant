# Phase 2 — Pure `FillCore`, Golden Fixtures & Causal Strategy SDK

> **Branch:** `architecture_upgrade_67`  
> **Status:** Complete  
> **Plan Reference:** [upgrade-plan.md](./upgrade-plan.md) §4 Phase 2

---

## 1. What Was Built & Files Changed

- **Pure Event-Driven `FillCore` (`backend/src/quant_engine/execution/`)**
  - [types.py](../../backend/src/quant_engine/execution/types.py): immutable `Decimal`-only contracts (`InstrumentSpec`, `ExecutionEvent`, `PositionState`, `FillRecord`, `LedgerEntry`, `LedgerState`, `FillOutcome`).
  - [filters.py](../../backend/src/quant_engine/execution/filters.py): `quantize_step_down` (`ROUND_DOWN` to `step_size`), `quantize_fill_price` (adverse slippage + `tick_size` rounding), `quantize_quote`, and fee-aware `max_affordable_qty`.
  - [fill_core.py](../../backend/src/quant_engine/execution/fill_core.py): pure `apply_execution_event(state, event, instrument) -> FillOutcome` (`spot_long_only` v1; `taker_fee_bps=10`, `slippage_bps=1` charged in quote `USDT`, `MIN_NOTIONAL` rejection, partial close preserving `avg_entry` and `SL`/`TP`, non-negative cash invariant).
  - [__init__.py](../../backend/src/quant_engine/execution/__init__.py): barrel exports.
- **Metrics (`backend/src/quant_engine/metrics.py`)**
  - [metrics.py](../../backend/src/quant_engine/metrics.py): `compute_drawdown_series`, `compute_daily_sharpe` ($\sqrt{365}$ annualized on daily UTC returns, `risk_free=0`), `compute_metrics`.
- **Causal Strategy SDK (`backend/src/quant_sdk/`)**
  - [context.py](../../backend/src/quant_sdk/context.py): frozen `Bar`, `PositionSnapshot`, `BarContext` (`MappingProxyType` params), and bounded `History(lookback_window=2048)` with `window(n)` fresh copies.
  - [strategy.py](../../backend/src/quant_sdk/strategy.py): `Strategy` base class (`on_bar(ctx)`) and `OrderIntent`.
  - [safety.py](../../backend/src/quant_sdk/safety.py): AST tripwire banning dangerous imports/builtins, negative `.shift(-k)`, and `rolling(..., center=True)`.
  - [strategies/sma_crossover.py](../../backend/src/quant_sdk/strategies/sma_crossover.py): built-in vetted dual-mode `SmaCrossoverStrategy` (`on_bar` + vectorized `generate_signals`).
- **Backtest Engine, Causality Proofs, Survivorship & CLI (`backend/src/quant_engine/backtest/`, `cli.py`)**
  - [engine.py](../../backend/src/quant_engine/backtest/engine.py): `run_on_bar_backtest` and `run_vectorized_backtest` evaluating strategies on closed bar `t`, executing at `t+1` open, and walking intra-bar brackets (`O→L→H→C` rising / `O→H→L→C` falling, **SL-first** on same-bar `SL+TP` ambiguity).
  - [causality.py](../../backend/src/quant_engine/backtest/causality.py): `verify_on_bar_full_prefix_replay`, `verify_on_bar_checkpoints`, and `verify_vectorized_prefix_canary`.
  - [universe.py](../../backend/src/quant_engine/backtest/universe.py): `assert_symbol_in_universe_at_start` enforcing survivorship-aware selection from `universe_snapshots.json`.
  - [artifacts.py](../../backend/src/quant_engine/backtest/artifacts.py): `save_backtest_artifacts` persisting `strategy.py`, `metrics.json`, `equity_curve.json`, `drawdown_curve.json`, `trades.json`, and `manifest.json` under `data/backtests/{run_id}/`.
  - [cli.py](../../backend/src/quant_engine/cli.py) & [pyproject.toml](../../backend/pyproject.toml): added `quant backtest` subcommand and registered `quant_sdk` in package/mypy config.
- **Tests & Docs**
  - [test_fill_core_golden.py](../../backend/tests/test_fill_core_golden.py) & [test_causality_and_oracle.py](../../backend/tests/test_causality_and_oracle.py).
  - Updated [docs/TRADING_ENGINE.md](../TRADING_ENGINE.md) (§7) and [docs/ARCHITECTURE.md](../ARCHITECTURE.md) (§1).

---

## 2. Contracts & Schemas Added

- **`FillCore` (`spot_long_only` v1):** `(LedgerState, ExecutionEvent, InstrumentSpec) -> FillOutcome`
- **Fixed v1 Cost Model:** `taker_fee_bps = Decimal("10")`, `slippage_bps = Decimal("1")`, `quote_precision = Decimal("0.00000001")` (`USDT`), `ROUND_DOWN` qty to `step_size`, adverse tick rounding to `tick_size`, `MIN_NOTIONAL` rejection.
- **Backtest Artifact Layout:** `data/backtests/{run_id}/{strategy.py, metrics.json, equity_curve.json, drawdown_curve.json, trades.json, manifest.json}`.

---

## 3. Verification Gate Outputs

### `npm run verify:all` (exit `0`)
- `npm run typecheck`: `tsc --noEmit` → 0 errors.
- `npm run lint`: `eslint src/` → 0 errors (pre-existing warnings only).
- `npm test`: `Test Files  28 passed (28)`, `Tests  253 passed (253)`.
- `npm run build`: clean Vite build.
- `uv run --project backend ruff check backend`: `All checks passed!`
- `uv run --project backend ruff format --check backend`: `31 files already formatted`
- `uv run --project backend mypy backend/src backend/tests`: `Success: no issues found in 31 source files`
- `uv run --project backend pytest backend/tests`: `30 passed in 1.94s` (golden entry/exit + 1 bp slippage, partial close, filters, same-bar SL-first, $\sqrt{365}$ Sharpe, JSON-safe `profit_factor`, Hypothesis cash conservation & rounding, hand-computed SMA oracle, double-shift failure, dual-mode parity, full prefix replay, checkpoints, vectorized canary, leaky strategy rejection, `ctx` immutability, survivorship check, CLI artifact write).

### Live Multi-Month CLI Proof (exit `0`)
- `uv run --project backend quant backtest --strategy sma_crossover --symbol BTCUSDT --interval 1h --params '{"fast":10,"slow":20}' --mode on_bar` → `fills=119 final_equity=8381.39 sharpe=-1.828`
- `uv run --project backend quant backtest --strategy sma_crossover --symbol BTCUSDT --interval 1h --params '{"fast":10,"slow":20}' --mode vectorized` → `fills=119 final_equity=8381.39 sharpe=-1.828` (exact parity over 2,160 1h bars from 2025-01..2025-03).

### `node scripts/scope_check.mjs` (exit `0`)
- Subsystems touched (3): `Docs`, `Tests & tooling`, `Backend Engine & SDK`
- Shared / cross-subsystem files: none
- Verdict: `Leaf code change. Scoped tests only (see docs/testing/TESTING.md).`

---

## 4. Open Caveats / Deferred to Phase 3+

- Postgres (`database/docker-compose.yml` + Alembic), fenced worker queue (`SKIP LOCKED` + `lease_token`), FastAPI routes, and frontend `VITE_BACKEND_MODE=api` integration are deferred to **Phase 3**.
- Wrapping `FillCore` in `PaperBroker` and disabling demo `placeOrder` in `api` mode are deferred to **Phase 4**.
