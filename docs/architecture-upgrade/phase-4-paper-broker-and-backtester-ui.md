# Phase 4: PaperBroker, Zero Fake Data, Spot v1 & Backtester UI

**Status:** Complete & Verified  
**Branch:** `architecture_upgrade_67`

---

## 1. Summary of Changes

Phase 4 completes the replacement of all client-side fake simulations with a Postgres-persisted `PaperBroker` backed by Phase 2's pure `FillCore`, retires the entire `src/services/demo/` tree permanently, restricts the terminal UI to Spot v1 (`MARKET`, 1× notional, 10 bps taker fee), and delivers the integrated Backtester tab with chart trade-marker overlays.

### A. Postgres-Backed `PaperBroker` (`backend/src/brokers/`, `backend/src/api/routes_paper*.py`)
- **`PaperBroker` ([paper.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/paper.py))**: Reconstructs `LedgerState` from Postgres (`AccountRow`, `PositionRow`, `Instrument`), runs `quant_engine.execution.apply_execution_event` (`Decimal` arithmetic, step/tick rounding, min-notional checks, 10 bps taker fee, 1 bps slippage), flushes/persists `OrderRow`, `FillRow`, `LedgerEntryRow`, and `PositionRow` changes atomically, and emits WS events (`OrderFilled`, `PositionOpened`/`PositionUpdated`/`PositionClosed`, `EquityUpdated`).
- **State & Entity Helpers ([paper_state.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/paper_state.py))**: `ensure_default_account`, `load_ledger_state`, `instrument_to_spec`, `sync_position_and_ws_events`.
- **Query DTOs ([paper_queries.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/paper_queries.py)) & Brackets ([paper_brackets.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/paper_brackets.py))**: Account/order/position/fill/closed-position/ledger endpoints under `/api/paper/*` and live-tick `SL`/`TP` evaluation wired into `MarketWsHub` in [app.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/app.py).

### B. Permanent Removal of All Fake / Offline Demo Data (`src/services/demo/` deleted)
- Deleted `src/services/demo/` (`engine/`, `feed.ts`, `candles.ts`, `instruments.ts`, `api.ts`, and all 49 `data/*.json` files) plus `src/__tests__/engine.test.ts`.
- Moved reusable live-market helpers to [src/services/market-data/binance/](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/market-data/binance/symbolMapping.ts) and [src/services/market-data/bus.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/market-data/bus.ts).
- Removed offline JSON fallback loaders from [binanceClient.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/market-data/binanceClient.ts) and added an `Array.isArray` payload guard in [tickers.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/market-data/binance/tickers.ts).
- Routed [api.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/api.ts) and [ws.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/ws.ts) directly to FastAPI & `/ws/market`.

### C. Spot v1 Order Panel & Dialogs
- [OrderSideSelector.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/order-panel/OrderSideSelector.tsx): Spot long-only `BUY`/`SELL` with a fixed `MARKET` (`Order Type (Spot 1× Long-Only)`) control.
- [OrderRiskAnalysis.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/order-panel/OrderRiskAnalysis.tsx) & [OrderConfirmDialog.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/components/trading-dialogs/OrderConfirmDialog.tsx): `1×` Spot notional and taker fee calculations (`contractSize: 1`, `commission` taker rate).
- [ChartContextMenu.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/ChartContextMenu.tsx): Spot `MARKET` quick orders.

### D. Backtester UI & Chart Trade Markers
- Backend endpoints in [routes_backtests.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_backtests.py): `GET /api/scripts`, `POST /api/backtests`, `GET /api/backtests/{run_id}`, `POST /api/backtests/{run_id}/cancel`, `GET /api/backtests/{run_id}/artifacts`.
- UI under [src/pages/trading/backtester/](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/BacktesterPanel.tsx) (`Backtester` tab in [BottomPanel.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/bottom-panel/BottomPanel.tsx)) + [backtestClient.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/api/backtestClient.ts).
- [useBacktestMarkers.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/chart/useBacktestMarkers.ts): Plots B/S markers on the candle series without mutating `autoScale`, `rightOffset`, visible logical range, or chart `colors`.

---

## 2. Verification & Layer B Review

- **Line-limit check**: Every source file in `src/` and `backend/src/` is strictly `< 300` lines.
- **Layer A + Python Gate (`npm run verify:all`)**:
  - `tsc --noEmit`: 0 errors
  - `eslint src/`: 0 errors (16 pre-existing warnings)
  - `vitest run`: 28 test files, 244 tests passed
  - `vite build`: succeeded
  - `ruff check backend` & `ruff format --check backend`: 59 files formatted, 0 issues
  - `mypy backend/src backend/tests`: 59 source files, 0 issues
  - `pytest backend/tests`: 38 passed (including bit-for-bit `PaperBroker` vs `FillCore` parity, partial close, live tick `SL` close, and backtest artifacts endpoints)
- **Playwright E2E (`npm run test:e2e` & `npm run test:e2e:api`)**:
  - `tests/e2e/smoke.spec.ts`: 1 passed (stubbed `/api/*` HTTP boundary, 0 page errors)
  - `tests/e2e/api-mode.spec.ts`: 1 passed against live FastAPI + Fenced Worker + Postgres 16 + Vite (Spot `MARKET` order -> partial close -> reload persistence -> `sma_crossover` backtest execution -> chart marker overlay, 0 console/page errors)
- **Layer B Fresh-Context Review (`docs/testing/TESTING.md` §5)**: Triggered (`node scripts/scope_check.mjs` exit 1 across 8 subsystems); initial review caught `tests/e2e/api-mode.spec.ts` `Positions` badge selector mismatch, fixed alongside `BacktesterPanel` effect deps, `OrderConfirmDialog` Spot `1×` math, `ChartContextMenu` `MARKET` quick orders, and `TRADING_ENGINE.md` doc sync; full gates & E2E suites re-ran cleanly afterwards.
