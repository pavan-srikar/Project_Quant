# Paper Trading, Orders & Execution Engine

This document details the Postgres-persisted Spot v1 `PaperBroker` (wrapping Python `FillCore`), order entry panel, risk management calculations, trading dialogs, and Backtester UI in Project Quant. There is no offline in-browser demo matching engine (`src/services/demo/` was retired in Phase 4).

---

## 1. Directory Structure

```
backend/src/brokers/               # PaperBroker + Live Binance, Security, Risk Guard & Phase 7 MT5 (<300 lines each)
├── adapter.py                     # Canonical BrokerAdapter Protocol & shared quote/symbol/order DTOs
├── paper.py                       # PaperBroker.apply_event_and_persist, place_market_order, close_position, modify_position
├── paper_state.py                 # LedgerState reconstruction from DB & WS entity synchronization
├── paper_queries.py               # Account, order, position, fill, closed-position & ledger DTOs
├── paper_brackets.py              # Live-tick SL/TP bracket evaluation through FillCore
├── credentials.py                 # Fernet encryption keyed by external 0600 master keyfile
├── risk_guard.py                  # Pre-trade notional limits, whitelist, UTC drawdown kill-switch & builtin lock
├── binance_signing.py             # HMAC-SHA256 query signing & testnet/mainnet URL resolution
├── binance_live.py                # Spot/Futures live adapter, /time drift check, clientOrderId idempotency & kill-all
├── binance_ws_user.py             # listenKey lifecycle & executionReport / ORDER_TRADE_UPDATE parser
└── mt5_adapter.py                 # MT5BridgeAdapter connecting securely to authenticated Windows mt5_bridge/
mt5_bridge/                        # Standalone Windows MetaTrader 5 FastAPI bridge (<250 lines each)
├── app.py & auth.py               # Constant-time Bearer auth + /health, /account, /symbol, /quote, /bars, /orders, /cancel-all
└── gateway.py                     # MT5Gateway Protocol + RealMT5Gateway (Windows MetaTrader5; never fakes data)
backend/src/api/
├── routes_paper.py                # FastAPI /api/paper/* endpoints + /ws/market event publishing
├── routes_paper_helpers.py        # Request schemas, live price resolution & WS broadcast helpers
├── routes_backtests.py            # /api/backtests job queue, cancel & artifact endpoints
├── routes_research.py             # /api/research/{monte-carlo,efficient-frontier} endpoints
├── routes_scripts.py              # /api/scripts AST validate & CRUD endpoints
├── routes_futures.py              # /api/futures/{ingest,status} USDⓈ-M prerequisites endpoints
├── routes_live.py                 # /api/live/{credentials,risk-guard,orders,kill-all} endpoints
├── routes_live_schemas.py         # Pydantic request/response contracts for live routes
├── routes_multi_asset.py          # /api/multi-asset/{sessions,alpaca/*,corporate-actions/*} endpoints
├── routes_mt5.py                  # /api/multi-asset/mt5/{connect,sync-symbol,orders,kill-all} endpoints
└── routes_multi_asset_schemas.py  # Pydantic schemas for Phase 7 Alpaca, corporate actions & MT5 routes
src/
├── pages/trading/order-panel/       # Right sidebar Spot v1 order entry panel (<300 lines each)
│   ├── OrderPanel.tsx               # Primary order entry coordinator (MARKET Spot v1)
│   ├── OrderPanelHeader.tsx         # Order header, symbol label, sound mute & 1-Click toggle
│   ├── OrderSideSelector.tsx        # Buy Spot LONG / Close Sell & Market v1 badge
│   ├── OrderQuantityInput.tsx       # Size input with ±0.01 steppers and quick lot presets
│   ├── OrderRiskAnalysis.tsx        # Spot v1 notional value, 10 bps taker fee & TP/SL summary
│   └── types.ts                     # Order form state models and validation types
├── pages/trading/backtester/        # Backtester, Research, Script Editor, Live & Multi-Asset UI (<300 lines each)
│   ├── BacktesterView.tsx           # Full-screen Backtester workspace (header, symbol picker, Download Data, Live Chart exit)
│   ├── BacktesterPanel.tsx          # Backtest / Frontier / Futures & Risk Guard / Multi-Asset coordinator
│   ├── CoverageBar.tsx              # Local-data coverage banner (ready vs missing months + On disk summary)
│   ├── DownloadDataDialog.tsx       # Binance Vision crypto data download modal (symbol/interval/months/force)
│   ├── DownloadProgress.tsx         # Per-month download job status chips
│   ├── StrategyRunForm.tsx          # Compact strategy/interval/date/parameter launcher form
│   ├── BacktestResultsView.tsx      # Metrics cards, equity & drawdown SVGs, fills table & Monte Carlo
│   ├── MonteCarloView.tsx           # Trade reshuffle, block bootstrap & slippage fan/quantiles UI
│   ├── PortfolioFrontierPanel.tsx   # Multi-asset Efficient Frontier curve, calendar alignment & weights
│   ├── PythonScriptModal.tsx        # AST-validated Python strategy editor modal
│   ├── LiveRiskOpsTab.tsx           # Futures data prerequisites, credentials, Risk Guard & Kill-All tab
│   ├── MultiAssetBridgeTab.tsx      # NY/FX session clocks, Alpaca IEX/SIP ingest & Windows MT5 controls
│   └── types.ts                     # Panel callback & marker props
├── services/api/
│   ├── backendClient.ts             # Core /api/paper, instruments, persistence & market requests
│   ├── backtestClient.ts            # /api/scripts, /api/backtests & /api/research clients
│   ├── liveClient.ts                # /api/futures & /api/live typed HTTP client
│   └── multiAssetClient.ts          # /api/multi-asset/* typed HTTP client
├── components/trading-dialogs/      # Confirmation, modification & journal dialogs
│   ├── OrderConfirmDialog.tsx       # Safety confirmation modal before non-1-Click order submission
│   ├── OrderModifyDialog.tsx        # Legacy working-order dialog (Spot v1 MARKET executes immediately)
│   ├── PositionModifyDialog.tsx     # Re-export barrel for position-modify/PositionModifyDialog
│   ├── TradeJournalPanel.tsx        # Re-export barrel for journal/TradeJournalPanel
│   ├── position-modify/             # Position TP/SL and partial close tabs
│   │   ├── PositionModifyDialog.tsx # Modal coordinator
│   │   ├── ModifyTpSlTab.tsx        # Price input & breakeven shortcut for TP and SL
│   │   ├── PartialCloseTab.tsx      # Partial quantity close (25/50/75/100%) via PaperBroker
│   │   └── types.ts                 # Form data contracts
│   └── journal/                     # Trade journal log subsystem
│       ├── TradeJournalPanel.tsx    # Journal entries container
│       ├── JournalCard.tsx          # Render card showing trade tags, notes, and metrics
│       ├── JournalEntryForm.tsx     # Add/edit entry form
│       └── types.ts                 # Journal data contracts
├── pages/trading-page/
│   └── useTradingActions.ts         # Hook bridging UI actions to FastAPI /api/paper/* & dialogs
└── services/market-data/bus.ts      # Client-side Pub/Sub toast/audio UI event bus
```

---

## 2. Spot v1 `PaperBroker` & `FillCore` Execution

All paper trades execute server-side in FastAPI (`/api/paper/orders`, `/api/paper/positions/{id}/close`, `/api/paper/positions/close-all`, `/api/paper/positions/{id}`), delegating strictly to Phase 2's pure `FillCore` (`apply_execution_event(state, event, instrument)`):

1. **Order Placement (`POST /api/paper/orders`)**:
   - Spot v1 accepts `MARKET` orders only (`BUY` to open/add to a Spot long position; `SELL` to partially/fully close an existing long position). Shorting and unbacked `LIMIT`/`STOP` order types are rejected by both UI and `FillCore`.
   - Live price resolves from `/ws/market` active quote (`ask` for `BUY`, `bid` for `SELL`), active candle close, or latest 1m Parquet bar.
   - `PaperBroker` persists `OrderRow`, `FillRow`, updated `AccountRow.cash`, `LedgerEntryRow` movements (`fill_buy`/`fill_sell` + `fee`), and creates/updates/deletes `PositionRow` in Postgres, then broadcasts `OrderFilled`, `PositionOpened`/`PositionUpdated`/`PositionClosed`, and `EquityUpdated` on `/ws/market`.
2. **Partial Close & Brackets (`close_position`, `modify_position`, `evaluate_tick_brackets`)**:
   - `POST /api/paper/positions/{id}/close` supports partial closes (defaulting to full `pos.qty`), preserving `avg_entry` and `SL`/`TP` brackets on remaining shares.
   - `PATCH /api/paper/positions/{id}` updates open `sl_price`/`tp_price`.
   - Live bid ticks from `MarketWsHub` invoke `evaluate_tick_brackets`, triggering `FillCore` with `source="sl_hit"` or `"tp_hit"` on Postgres positions.

---

## 3. Spot v1 Position & Risk Accounting

- **Spot Long Notional (1x)**: $\text{Notional} = \text{Price} \times \text{Quantity}$ (no synthetic 100x FX leverage).
- **Estimated Taker Fee**: $\text{Fee} = \text{Notional} \times \frac{10}{10000}$ (`taker_fee_bps = 10` per Binance Spot spec, plus `1 bps` adverse slippage).
- **Unrealized PnL (Spot Long)**: $(\text{Mark Price} - \text{Entry Price}) \times \text{Quantity}$.
- **Equity & Available Cash**: $\text{Equity} = \text{Cash} + \sum (\text{Qty} \times \text{Mark Price})$, displayed against Spot available USDT cash.

---

## 4. Order Entry, Trading Dialogs & Backtester UI

1. **Spot v1 Order Entry (`src/pages/trading/order-panel/`)**:
   - `OrderSideSelector.tsx`: `BUY` / `SELL` Spot toggle paired with a single `MARKET` button (`Order Type (Spot 1× Long-Only)`).
   - `OrderRiskAnalysis.tsx`: Displays `Spot Notional (1×)` and `Est. Taker Fee` (10 bps) alongside SL/TP projection.
2. **Trading Dialogs (`src/components/trading-dialogs/`)**:
   - `PositionModifyDialog.tsx` (`ModifyTpSlTab`, `PartialCloseTab`) and `OrderConfirmDialog.tsx` operate directly against `/api/paper/*` through `backendClient.ts` using Spot `1×` notional/fee math.
3. **Backtester, Research & Script Editor UI (`src/pages/trading/backtester/`, full-screen view opened from the full-height left workspace rail)**:
   - The left rail (`LeftSidebar.tsx` + `useWorkspaceMode.ts`, rendered at page level in `TradingPage` so it extends to the top) holds the candlestick (Live Chart) and flask (`BacktesterView.tsx`) buttons; `BacktesterView` hosts a crypto-spot symbol picker, `CoverageBar.tsx`, `DownloadDataDialog.tsx` and the existing `BacktesterPanel.tsx`. Backtester was removed from the bottom panel tabs.
   - **Local data only**: `CoverageBar` compares downloaded months (`GET /api/data/coverage?symbol=`) with the selected start/end window (1m partitions win, else direct-interval partitions — same rule as `load_candles`). `POST /api/backtests` returns `409 NO_LOCAL_DATA` with `missing_months` when coverage is incomplete; the fenced worker `job_runner.py` never calls live REST, and research jobs (`research_runner.py`) disable REST fallback too. An incomplete window is blocked in the UI with a "Download Data" hint.
   - **Crypto data download**: `DownloadDataDialog.tsx` posts `{symbol, interval, start_month, end_month, force}` to `POST /api/data/download`, polls `GET /api/data/download/{job_id}` every 700 ms, and renders per-month chips (`DownloadProgress.tsx`). Interval options are the 8 app timeframes (`1m…1w`); files land as `data/candles/binance_spot/{SYM}/{tf}/{YYYY-MM}.parquet` via Binance Vision monthly zips (checksum-verified, existing months skipped unless `force`).
   - Fetches built-in & custom strategies from `GET /api/scripts`, lets users author/validate/save/delete custom vectorized strategies via `PythonScriptModal.tsx` (`/api/scripts/validate`, `POST/PUT/DELETE /api/scripts`) gated by the strict AST allowlist in `quant_sdk/safety.py` and sandbox `RLIMIT_CPU`/`RLIMIT_AS`/byte-cap limits in `worker/sandbox.py`.
   - Submits backtest (`POST /api/backtests`) and Phase 5 research jobs (`POST /api/research/monte-carlo` with seeded `numba`-accelerated `trade_reshuffle` / `block_bootstrap` / `slippage_sensitivity` across 1k–10k paths; `POST /api/research/efficient-frontier` via `duckdb` Parquet UTC-day SQL `INNER JOIN` + `scipy.optimize.minimize` SLSQP) onto the shared fenced `backtest_runs` Postgres worker queue (`job_type` column added in `0002_phase5_research_jobs`).
   - Clicking `Markers On` / `Markers Off` toggles B/S fill markers on the candle chart via `src/pages/trading/chart/useBacktestMarkers.ts` without modifying `priceScale("right").autoScale`, `timeScale.rightOffset`, visible logical range, or chart `colors`.

---

## 5. Python `FillCore`, Research Lab, Backtest Engine & Causal `quant_sdk`

(`backend/src/quant_engine/execution/`, `backend/src/quant_engine/research/`, `backend/src/quant_engine/backtest/`, `backend/src/quant_sdk/`):
- **Pure Event-Driven `FillCore` (`execution/fill_core.py`, `execution/filters.py`)**: `apply_execution_event(state, event, instrument) -> FillOutcome` (`spot_long_only` v1) using `Decimal` exclusively (`ROUND_DOWN` `qty` to `step_size`, adverse tick rounding to `tick_size`, `MIN_NOTIONAL` guard, `taker_fee_bps=10`, `slippage_bps=1` charged in quote `USDT`). Partial closes preserve `avg_entry` and remaining `SL`/`TP`.
- **Monte Carlo (`research/monte_carlo.py`)**: Seeded `default_rng(seed)` + `@njit` path metrics across 1k–10k paths (`trade_reshuffle`, `block_bootstrap`, `slippage_sensitivity`) producing quantiles, drawdown risk, ruin probability, fan curve, and slippage sweep.
- **Efficient Frontier (`research/efficient_frontier.py`)**: `load_multi_asset_daily_returns()` runs DuckDB `SET TimeZone = 'UTC'` SQL joins over multi-asset Parquet archives; `run_efficient_frontier()` computes analytical annualized mean/covariance and SciPy SLSQP Min-Variance, Max-Sharpe ($\sqrt{365}$), Equal-Weight, frontier curve, and random simplex cloud.
- **Backtest Adapter (`backtest/engine.py`)**: Strategies evaluate on closed bar `t` and execute at `t+1` open (`bar_open`), followed by open-gap and intra-bar path-walk (`O→L→H→C` rising / `O→H→L→C` falling) with **SL-first** resolution on same-bar `SL+TP` ambiguity.
- **Metrics (`metrics.py`)**: $\sqrt{365}$ annualized Sharpe on daily UTC returns (`risk_free=0`), max drawdown, win rate, and profit factor.
- **Causal Strategy SDK (`quant_sdk/`)**: `Strategy.on_bar(ctx)` with immutable `BarContext` & bounded `History(lookback_window=2048)` (`window(n)` fresh copies), vectorized `generate_signals(df, params)`, AST module allowlist + lookahead tripwire (`safety.py`), causality proofs (`backtest/causality.py`), survivorship checks (`backtest/universe.py`), and `quant backtest` CLI saving artifacts under `data/backtests/{run_id}/`.

---

## 6. Phase 6 USDⓈ-M Futures, Risk Guard & Live Binance Execution (`brokers/`, `api/routes_live.py`)

- **USDⓈ-M Futures Ingestion & Simulation (`quant_engine/data/futures_data.py`, `futures_brackets.py`, `quant_engine/backtest/futures_engine.py`)**:
  - Ingests `/fapi/v1/fundingRate`, `/fapi/v1/markPriceKlines`, `/fapi/v1/premiumIndexKlines`, and tiered maintenance-margin brackets atomically under `data/futures/um/{venue_symbol}/`.
  - Both `/api/backtests` and `worker/job_runner.py` enforce `assert_futures_prerequisites` before queueing/executing `binance_futures` backtests (`Decimal` 8h funding settlements and tiered mark-price liquidation).
- **Encrypted Credentials & Pre-Trade Risk Guard (`brokers/credentials.py`, `brokers/risk_guard.py`)**:
  - `BrokerCredentialRow` stores Fernet-encrypted payloads keyed from a `0600` master keyfile outside the repository (`QUANT_MASTER_KEY_FILE`, default `~/.config/project_quant/master.key`), never leaking secrets to HTTP responses or subprocesses.
  - `validate_pre_trade_risk` enforces `max_order_notional`, `max_position_notional`, symbol whitelist, automatic UTC daily drawdown kill-switch engagement, and strict **built-in/vetted scripts only** execution in live mode (`allow_custom_scripts_live=False`).
- **Live Binance Adapter & User Data Stream (`brokers/binance_live.py`, `binance_signing.py`, `binance_ws_user.py`, `api/routes_live.py`, `api/routes_futures.py`)**:
  - Enforces `/time` clock-sync drift guard (`ClockDriftError`), `clientOrderId` idempotency, partial-fill tracking (`executionReport` / `ORDER_TRADE_UPDATE`), `listenKey` keepalive, `placed → unknown → reconciled / canceled` recovery (`LiveOrderReconciliationRow`, Alembic `0003_phase6_futures_risk_live`), and server-side `POST /api/live/kill-all`.
  - Exposed in the UI via `src/services/api/liveClient.ts` and `src/pages/trading/backtester/LiveRiskOpsTab.tsx`.
