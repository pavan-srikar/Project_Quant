# Phase 3 — `postgres:16-alpine`, `Instrument` Registry, Fenced Worker & FastAPI Read Gateway

> **Branch:** `architecture_upgrade_67`  
> **Status:** Complete  
> **Plan Reference:** [upgrade-plan.md](./upgrade-plan.md) §4 Phase 3

---

## 1. What Was Built & Files Changed

- **Database & Alembic (`database/`, `backend/src/quant_engine/db/`)**
  - [docker-compose.yml](../../database/docker-compose.yml): single `postgres:16-alpine` container bound strictly to `127.0.0.1` (default port `5433`, overridable via `POSTGRES_PORT`).
  - [alembic.ini](../../database/alembic.ini), [env.py](../../database/migrations/env.py), [0001_phase3_core_schema.py](../../database/migrations/versions/0001_phase3_core_schema.py): schema for `instruments`, `data_manifest`, `universe_snapshots`, `accounts`, `broker_credentials`, `orders`, `fills`, `positions`, `ledger_entries`, `watchlists`, `workspace_state`, `chart_drawings`, `chart_templates`, `python_scripts`, and `backtest_runs`.
  - [models_base.py](../../backend/src/quant_engine/db/models_base.py), [models_trading.py](../../backend/src/quant_engine/db/models_trading.py), [models.py](../../backend/src/quant_engine/db/models.py), [session.py](../../backend/src/quant_engine/db/session.py), [importer.py](../../backend/src/quant_engine/db/importer.py): SQLAlchemy 2.0 models, session factory, default Spot instruments (`BTCUSD`..`ADAUSD`), built-in `sma_crossover` script seeding, and idempotent Phase 1 manifest/universe import.
- **Fenced Worker & Supervisor (`backend/src/worker/`)**
  - [queue.py](../../backend/src/worker/queue.py): `claim_next_job` (`FOR UPDATE SKIP LOCKED` + UUID `lease_token`), `renew_heartbeat` and `finish_job` conditional on `lease_token` (zombie write rejection).
  - [job_runner.py](../../backend/src/worker/job_runner.py): isolated child subprocess runner (`_sanitized_child_env` strips DB DSN and secrets).
  - [supervisor.py](../../backend/src/worker/supervisor.py): heartbeat renewal, `run_timeout_seconds` & `cancel_requested` process termination, structured JSON logs.
- **FastAPI Read Gateway & `/ws/market` (`backend/src/api/`)**
  - [config.py](../../backend/src/api/config.py) & [app.py](../../backend/src/api/app.py): binds strictly to `127.0.0.1:8000` (CORS default `http://localhost:5173`).
  - [routes_market.py](../../backend/src/api/routes_market.py): `/api/health`, `/api/instruments`, `/api/market/search`, `/api/market/candles` (with `target_time_sec`), `POST /api/market-data/candles/{symbol}` (`from`/`to`/`targetTime`), and `/api/market-data/ticks/{symbol}`.
  - [routes_backtests.py](../../backend/src/api/routes_backtests.py): `POST /api/backtests` (server-resolved `instrument_ids`, hashes, snapshot, venue, fee model), `GET /api/backtests/{run_id}`, `POST /api/backtests/{run_id}/cancel`.
  - [persistence_schemas.py](../../backend/src/api/persistence_schemas.py) & [routes_persistence.py](../../backend/src/api/routes_persistence.py): `/api/persistence/{state,migrate,drawings,chart-templates}` including `DELETE /drawings/by-id/{drawing_id}` and `DELETE /chart-templates/{template_id}`.
  - [market_hub.py](../../backend/src/api/market_hub.py): single upstream Binance WS fan-out + in-memory active bar state + slow-consumer coalescing.
- **Frontend `VITE_BACKEND_MODE=api` & Scoped Migration**
  - [vite.config.ts](../../vite.config.ts): proxies `/api` and `/ws` to `127.0.0.1:8000`.
  - [schemas.ts](../../src/services/schemas.ts): extended `SymbolSchema` with optional `stepSize`, `minNotional`, `venue`, `instrumentId`.
  - [api.ts](../../src/services/api.ts), [ws.ts](../../src/services/ws.ts), [backendClient.ts](../../src/services/api/backendClient.ts), [apiWsClient.ts](../../src/services/api/apiWsClient.ts), [chart-templates.ts](../../src/services/api/chart-templates.ts), [migrateLocalState.ts](../../src/services/api/migrateLocalState.ts): **`api` default mode** (explicit `VITE_BACKEND_MODE=demo` opt-in for legacy offline smoke until Phase 4 deletes `src/services/demo/{engine,feed,data/*.json}`), no demo trading fallback, and idempotent migration of strictly the 6 DB-bound `localStorage` keys (`oc_user_watchlists`, `oc_active_watchlist_id`, `oc_flagged_symbols`, `oc_custom_symbols`, `oc_drawings_${symbol}`, `oc_chart_templates`).
- **Tests, Tooling & Docs**
  - [test_phase3_api_and_worker.py](../../backend/tests/test_phase3_api_and_worker.py), [backendApiAndMigration.test.ts](../../src/__tests__/backendApiAndMigration.test.ts), [api-mode.spec.ts](../../tests/e2e/api-mode.spec.ts), [playwright.api.config.ts](../../playwright.api.config.ts), [playwright.config.ts](../../playwright.config.ts), [package.json](../../package.json) (`test:e2e:api`), [scope_check.mjs](../../scripts/scope_check.mjs).
  - Synced [DATA_LAYER.md](../DATA_LAYER.md), [ARCHITECTURE.md](../ARCHITECTURE.md), [FEATURE_MAP.md](../testing/FEATURE_MAP.md), and [TESTING.md](../testing/TESTING.md).

---

## 2. Verification Gate Outputs

- **`npm run verify:all`** (exit `0`):
  - `npm run typecheck`: `tsc --noEmit` → 0 errors.
  - `npm run lint`: `eslint src/` → 0 errors (16 pre-existing warnings).
  - `npm test`: `Test Files  29 passed (29)`, `Tests  256 passed (256)` (`Duration 8.57s`).
  - `npm run build`: `✓ built in 15.73s`.
  - `uv run --project backend ruff check backend`: `All checks passed!`
  - `uv run --project backend ruff format --check backend`: `50 files already formatted`
  - `uv run --project backend mypy backend/src backend/tests`: `Success: no issues found in 50 source files`
  - `uv run --project backend pytest backend/tests`: `35 passed in 5.38s`
- **`npm run test:e2e`** (offline demo smoke, exit `0`): `1 passed (12.9s)`
- **`npm run test:e2e:api`** (`VITE_BACKEND_MODE=api` vs FastAPI + Postgres, exit `0`): `1 passed (14.2s)`
- **`node scripts/scope_check.mjs`** (exit `1`, expected blast radius > 1): `Files changed: 44`, `Subsystems touched (6)`, shared `src/services/schemas.ts -> shared schemas`.
- **Layer B Fresh-Context Review (`e8dcbe5d`):** Inspected all changed files, surfaced 4 actionable issues (API template delete, single-drawing delete, `targetTimeSec` / `from`/`to` forwarding, multi-symbol guard), all fixed and re-verified.

---

## 3. Open Caveats / Deferred to Phase 4+

- Live `PaperBroker` (wrapping `FillCore` + Postgres `orders`/`fills`/`positions`/`ledger_entries`), disabling demo `placeOrder` in UI, Spot-only UI controls, and Backtester UI are deferred to **Phase 4**.
- Live watchlist/flagged-symbol mutation endpoints (beyond Phase 3's initial 6-key migration + drawings/chart-templates CRUD) and `RLIMIT_CPU` / stdout caps remain deferred to **Phase 4–5**.
