# Phase 6 Log — USDⓈ-M Futures Slice, Risk Guard & Live Binance

> **Status:** Complete (all verification gates passing)  
> **Scope:** USDⓈ-M Futures data ingestion & mark/funding/margin simulator, Fernet-encrypted credentials outside repo, Pre-Trade Risk Guard, Live Binance Spot/Futures adapter with idempotency, reconciliation state machine, clock-sync guard, User Data `listenKey` lifecycle, server-side Kill-All, Alembic `0003`, and UI panel.

---

## 1. What Was Built & Changed Files

1. **Database & Alembic Migration (`0003_phase6_futures_risk_live`)**:
   - [models_live.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/db/models_live.py), [models.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/db/models.py), [__init__.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/db/__init__.py): Added `RiskGuardConfigRow` (`risk_guard_configs`) and `LiveOrderReconciliationRow` (`live_order_reconciliations`).
   - [0003_phase6_futures_risk_live.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/database/migrations/versions/0003_phase6_futures_risk_live.py): Upgraded local Postgres schema from `0002_phase5_research_jobs`.

2. **USDⓈ-M Futures Ingestion, Guard & Margin/Funding Simulator**:
   - [futures_models.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/futures_models.py), [futures_brackets.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/futures_brackets.py), [futures_data.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/futures_data.py): Fetches/writes `/fapi/v1/fundingRate`, `/fapi/v1/markPriceKlines`, `/fapi/v1/premiumIndexKlines`, and tiered `brackets.json` atomically under `data/futures/um/{venue_symbol}/`, with strict `assert_futures_prerequisites`.
   - [futures_engine.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/backtest/futures_engine.py), [job_runner.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/job_runner.py), [routes_backtests.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_backtests.py), [market_cache.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/market_cache.py): Enforces Futures prerequisites before queueing/running Futures backtests, resolves `binance_futures` priority on `USDT` / explicit `venue`, applies 8h funding settlements, resets entry price across zero flips, and checks tiered maintenance-margin liquidation on mark price using `Decimal`.

3. **Encrypted Credentials, Pre-Trade Risk Guard & Live Binance Adapter**:
   - [credentials.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/credentials.py): Uses `cryptography.fernet.Fernet` keyed by an external `0600` keyfile (`QUANT_MASTER_KEY_FILE`, default `~/.config/project_quant/master.key`); API secrets never leave Postgres decrypted to HTTP or worker subprocesses.
   - [risk_guard.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/risk_guard.py): Enforces `max_order_notional`, accumulated `max_position_notional` (`compute_live_position_notional`), `symbol_whitelist`, daily UTC realized-PnL/funding drawdown auto-kill-switch (`FillRow` + `pnl`/`funding` ledger entries without false-tripping on Spot `fill_buy` outflows), and strict built-in-only live strategy execution (`is_builtin == True`).
   - [binance_signing.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/binance_signing.py), [binance_live.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/binance_live.py), [binance_ws_user.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/binance_ws_user.py): HMAC-SHA256 signing, `/time` drift check (`ClockDriftError`), `clientOrderId` idempotency, partial-fill tracking, `placed → unknown → reconciled / canceled` recovery, `listenKey` keepalive + User Data stream parser, and emergency `cancel_all_live_orders`.

4. **FastAPI Routes & Frontend UI**:
   - [routes_live_schemas.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_live_schemas.py), [routes_live.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_live.py), [routes_futures.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_futures.py), [app.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/app.py): Mounted `/api/live/*` and `/api/futures/*`.
   - [liveClient.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/api/liveClient.ts), [LiveRiskOpsTab.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/LiveRiskOpsTab.tsx), [BacktesterPanel.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/BacktesterPanel.tsx): Added the `Futures & Risk Guard` panel tab in the Backtester workspace.

---

## 2. Verification Gate Results

- `alembic -c database/alembic.ini upgrade head`: `0002_phase5_research_jobs -> 0003_phase6_futures_risk_live` succeeded.
- `npm run verify:all`:
  - `tsc --noEmit`: `0` errors
  - `eslint src/`: `0` errors
  - `vitest run`: `29 passed (29)` files, `246 passed (246)` tests
  - `vite build`: succeeded (`2189 modules transformed`)
  - `ruff check backend` & `ruff format --check backend`: `All checks passed!`, `83 files already formatted`
  - `mypy backend/src backend/tests`: `Success: no issues found in 83 source files`
  - `pytest backend/tests`: `50 passed`
- `npm run test:e2e`: `1 passed` (`smoke.spec.ts`).

---

## 3. Open Caveats / Deferred Items
- Live network integration calls against `testnet.binance.vision` / `testnet.binancefuture.com` are verified deterministically offline in `test_phase6_futures_risk_live.py` via `httpx.MockTransport`; end-to-end execution against real Binance Testnet keys requires creating a credential through `/api/live/credentials` with valid Testnet API keys.
- **Phase 7** (Windows MT5 Bridge & US stocks/Forex session calendars) remains next in `docs/architecture-upgrade/upgrade-plan.md`.
