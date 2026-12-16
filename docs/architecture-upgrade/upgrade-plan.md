# Project Quant — Python Backend, Database & Quant Engine Upgrade Plan

> **Branch:** `architecture_upgrade_67`  
> **Goal:** Build a trustworthy, reproducible Python **Backtest Engine**, **Monte Carlo / Efficient Frontier Lab**, and **Execution Engine (Paper, Binance, MT5)** alongside `Project_Quant`, hosted locally at **$0 infra cost** during test/dev.

## Execution Status Snapshot

| Phase | Scope | Status | Phase Log |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Python 3.12 workspace, Parquet lake, causal cleaner & Polars resampler | Complete | [phase-1-parquet-lake.md](./phase-1-parquet-lake.md) |
| **Phase 2** | Pure `Decimal` `FillCore`, golden fixtures, `quant_sdk` & causality tests | Complete | [phase-2-fillcore-and-sdk.md](./phase-2-fillcore-and-sdk.md) |
| **Phase 3** | Postgres 16 + Alembic `0001`, fenced worker, FastAPI gateway & 6-key migration | Complete | [phase-3-postgres-worker-and-api.md](./phase-3-postgres-worker-and-api.md) |
| **Phase 4** | Postgres `PaperBroker`, permanent `src/services/demo/` removal, Spot v1 & Backtester UI | Complete | [phase-4-paper-broker-and-backtester-ui.md](./phase-4-paper-broker-and-backtester-ui.md) |
| **Phase 5** | Monte Carlo (`numba`), Efficient Frontier (`duckdb`/`scipy`), AST Script Editor & Alembic `0002` | Complete | [phase-5-monte-carlo-frontier-and-script-editor.md](./phase-5-monte-carlo-frontier-and-script-editor.md) |
| **Phase 6** | USDⓈ-M Futures, Fernet credentials, Risk Guard, Live Binance adapter & Alembic `0003` | Complete | [phase-6-futures-risk-and-live-binance.md](./phase-6-futures-risk-and-live-binance.md) |
| **Phase 7** | Authenticated Windows `mt5_bridge/`, `BrokerAdapter`, Alpaca `IEX`/`SIP`, `America/New_York` & FX calendars, corporate actions & mixed-calendar alignment | Complete | [phase-7-mt5-bridge-and-multi-asset.md](./phase-7-mt5-bridge-and-multi-asset.md) |

---

## 1. Non-Goals (Explicitly Out of Scope for v1)

- **Multi-user / SaaS auth & remote hosting:** Single-user local workstation only.
- **In-browser Python script authoring UI in v1:** Ship v1 with built-in/vetted Python strategies + CLI execution first; defer the in-browser Python editor UI to post-v1 (and keep arbitrary user code off live trading until container/`nsjail` sandboxing exists).
- **DuckDB in v1:** Polars `scan_parquet` + `group_by_dynamic` handles Phase 1–4 reads & resampling cleanly without a second query engine (add DuckDB in Phase 5 only if multi-asset SQL joins earn it).
- **Pine Script removal or rewrite:** `src/lib/pinescript/` (6,758 LOC across 38 files) stays frozen untouched; `src/lib/indicators/` stays as-is for 60 FPS built-ins.
- **Custom timeframes (`2m`, `45m`, `3H`):** v1 uses the existing fixed 8-value `TIMEFRAMES` tuple in `src/pages/trading/constants.ts` (`1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w`).
- **Multi-asset (Forex / Stocks / Futures) in v1:** v1 is **Binance Spot long-only** (`USDT` quote). USDⓈ-M Futures and Forex/Stocks are deferred until their dedicated data/calendar requirements exist.
- **Desktop Electron wrapper:** Deferred until web + backend work end-to-end.
- **Archive redistribution:** Binance Vision data is cached strictly locally for personal research; never redistributed.

---

## 2. Verified Environment, Project Tree & Factual Baseline

- **Python:** `/usr/bin/python3.12` (`3.12.16`) is already installed (`python3` defaults to `3.14.10`). `uv` is not installed yet → install `uv` and pin `uv venv --python 3.12`.
- **Host Resources:** `/usr/bin/docker` installed, ~25 GB free disk, ~6.4 GB available RAM.
- **Backend Layout (new in Phase 1):**
  ```
  backend/
  ├── pyproject.toml        # project + deps + ruff/mypy/pytest config
  ├── src/
  │   ├── quant_engine/     # fill core, metrics, data loader, resampler, worker, API
  │   └── quant_sdk/        # Strategy.on_bar, generate_signals, compute_indicator, History
  └── tests/
  ```
- **Existing Repo State & Gate Scope:**
  - `npm run verify` exists (`typecheck -> lint -> vitest -> build`). `verify:all` is new work running `npm run verify` + `uv run --project backend ruff check backend`, `uv run --project backend ruff format --check backend`, `uv run --project backend mypy backend/src backend/tests`, `uv run --project backend pytest backend/tests`.
  - `AGENTS.md`, `docs/testing/TESTING.md`, `docs/testing/FEATURE_MAP.md`, and `scripts/scope_check.mjs` are pre-wired on `architecture_upgrade_67` to recognize `backend/`, `database/`, and `docs/architecture-upgrade/`.
  - `src/services/api.ts` is a Proxy over `demoApi` and `src/services/ws.ts` is hardcoded to `DemoWsClient` (both classified as **Data Layer** in `scripts/scope_check.mjs`). Adding `VITE_BACKEND_MODE` alongside `src/services/demo/engine/` (Trading Engine) and `src/services/schemas.ts` (`SHARED`) creates a cross-subsystem blast radius triggering the full TS suite + E2E + Layer B review.
  - Bundled demo market data is 44,526 bars total (~8h39m of `1m`, ~2.7y of `1d`). Phase 1 must download historical `1m` archives.
  - `.gitignore` does not ignore `data/` or `backend/.venv/` yet — add both in Phase 1.
  - `data.binance.vision`: `GET` and `.CHECKSUM` work; **`HEAD` returns 0-byte `200`**, so never use `HEAD` as an existence probe.

---

## 3. Core Architecture, Contracts & Security Model

### A. Single Pure Event-Driven `FillCore` (`spot_long_only` v1)
- **Kill the Second Engine:** `src/services/demo/engine/orders.ts` fills every order type instantly at `0` commission and `100×` leverage. `api` (`VITE_BACKEND_MODE=api`, default from Phase 3+) is the **only** live trading/data path: demo `placeOrder` is explicitly disabled and tested to fail/throw rather than quietly executing, and Phase 4 removes `src/services/demo/{engine,feed,data/*.json}` completely once `PaperBroker` replaces them.
- **Pure Event-Driven `FillCore`:**
  - `FillCore` is a pure function: **`(state, ExecutionEvent) -> state`** — it never branches on "backtest vs paper."
  - Strategies evaluate on **closed bar `t`** and emit orders/signals for bar `t`.
  - **Adapters emit canonical `ExecutionEvent(price, time, source)`:**
    - Backtest adapter: emits `ExecutionEvent(price=bar[t+1].open, time=t+1)` for bar-close entries/exits, and emits `ExecutionEvent`s from the intra-bar path-walk (`O→L→H→C` rising, `O→H→L→C` falling, gaps at `open`, **SL-first** on same-bar `SL+TP` ambiguity).
    - PaperBroker adapter: emits `ExecutionEvent`s from live ticks at/after close or SL/TP trigger (manual market orders fill on current live ask/tick).
  - **Parity Proof Rule:** *"For the same `ExecutionEvent` sequence, Backtest and `PaperBroker` produce an identical ledger (fills, fees, cash, positions, equity)."*
- **Committed Arithmetic (`Decimal`), Order Scope, Filters, Fees & Slippage:**
  - **Arithmetic:** **`Decimal`** exclusively for all cash, quantities, prices, fees, and PnL (`ROUND_DOWN` for qty to `step_size`, tick rounding for price to `tick_size`, cash quantized to quote `USDT` precision). Floats are permitted only for summary metrics (`metrics.py`).
  - **v1 Order Scope:** Spot long-only taker `MARKET` entries + `SL`/`TP` exits + **Partial Close** (hide/disable unsupported `LIMIT`/`STOP`/`STOP_LIMIT`, leverage, and short controls in Spot v1 UI).
  - **Partial Close Contract (golden-tested):** Average entry stays fixed; `realized_pnl = (exit - avg_entry) * qty_closed`; fee charged on closed notional; remaining `SL`/`TP` unchanged; ledger stays `Decimal`.
  - **Fixed v1 Cost Model:** `taker_fee_bps = 10` (0.10%) and fixed `slippage_bps = 1` (0.01% adverse on taker fills), stored in `fee_slippage_model`, **charged strictly in quote `USDT`** (BNB discounts and base-asset fees out of scope).
  - **Exchange Filters (`instruments`):** Enforce `PRICE_FILTER` (`tick_size`), `LOT_SIZE` (`step_size`, `ROUND_DOWN`), and `MIN_NOTIONAL` rejection identically everywhere.
  - **Metrics Definition (`quant_engine/metrics.py`):** Sharpe Ratio annualized with $\sqrt{365}$ on daily returns (`risk_free = 0`) for 24/7 crypto.

### B. Strict No-Lookahead Strategy Contract & `History` Accessor
- **Chart-only indicators:** `compute_indicator(df, params)` receives full closed bars for visualization only.
- **Unambiguous Signal Semantics (Zero Double-Shift):**
  - Both `Strategy.on_bar(ctx)` and vectorized `generate_signals(df)` emit signals **on bar `t`** using only data `<= t`.
  - **Only the engine** advances execution to `t+1` open. Strategies must **not** call `.shift(1)` to delay execution (tested with a double-shift failure check), and negative shifts (`.shift(-k)`) are banned.
- **Causal Modes & Proofs:**
  1. **`Strategy.on_bar(ctx)` (bounded `History` accessor):**
     - `ctx` exposes a **bounded `History` accessor** (default `lookback_window = 2048` closed bars) supporting scalar indexing (`ctx.history[-1]`) and explicit `ctx.history.window(n)` returning a fresh copy — zero per-bar full-prefix copies, zero reusable ring-buffer reference leaks, plus `ctx.bar`, `ctx.position`, `ctx.cash`, `ctx.params`.
     - Strategies requiring lookbacks `> 2048` bars (or full-history scans) must use vectorized `generate_signals(df)`.
     - Proven via **full prefix replay** on a small (~100-bar) fixture, **sampled checkpoint prefix replay** from reset state (first/last, every $N$ bars, random seeded checkpoints) on multi-year runs, a **dual-mode parity test** (`on_bar` vs `generate_signals`), and a **hand-computed SMA-crossover signal oracle** (exact first entry bar & price).
  2. **Vectorized `generate_signals(df)`:**
     - **Sampled prefix-truncation canary (`df[:k] == df[:N][:k]`) is the real causality gate** (plus an intentionally leaky test strategy that must fail loudly). AST denylisting of centered/global ops (`rolling(..., center=True)`, `.shift(-k)`, whole-series `min`/`max`/`mean`/`zscore`) acts only as a best-effort early tripwire.

### C. Security Model & Localhost Hardening (Semi-Trusted Local Scripts)
- **Scope:** Strategy/indicator runners execute **semi-trusted single-user local code**. **This reduces accidents; it does not contain malicious code** (`numpy.fromfile()`, `polars.read_csv()`, and dunder escapes are not fully contained by Python-level checks).
- **v1 Minimum Controls & Localhost Binding:**
  - **Network/Host isolation:** FastAPI binds strictly to **`127.0.0.1:8000`** (never `0.0.0.0`); CORS allows only `http://localhost:5173`; Postgres binds `127.0.0.1:5432` only (or omit host port when not needed).
  - **Credential storage:** `broker_credentials` encryption master key lives in the OS keyring or a `0600` keyfile outside the repo (never in a committed `.env`); DB DSN and broker keys stay strictly in the API/broker process, never passed to script runners.
  - AST import/call allowlist banning `os`, `subprocess`, `socket`, `ctypes`, `importlib`, `pathlib`, `shutil`, `open`, `eval`, `exec`, `__import__`, and centered/negative-shift helpers.
  - Subprocess resource limits (`RLIMIT_CPU`, supervisor wall-clock timeout, stdout/output byte cap, `env={}`), testing `RLIMIT_AS` compatibility with Polars/NumPy (real memory caps require cgroup/containerization).

### D. Storage Layout, Canonical Naming & Fenced Worker Queue
- **Canonical Naming (One Term Per Entity):**
  - **`script_id`** everywhere (references `python_scripts.id`).
  - API request accepts app **`symbols`**, server resolves them to canonical **`instrument_ids`**.
  - API returns **`run_id`** ↔ DB primary key **`backtest_runs.id`**.
  - **Server-derived (never client-supplied):** `strategy_source_hash`, `universe_snapshot_id`, `venue`, `fee_slippage_model`, `engine_version`, `cleaner_version`, `sdk_version`, `data_manifest_hash`.
- **Metadata & Job State (`postgres:16-alpine` in 1 Docker container via `database/docker-compose.yml` + Alembic):**
  - Chosen by preference for operational/prod parity (plain `postgres:16-alpine`).
  - **Zero candle duplication:** Historical candles stay in Parquet; live active candle stays in memory.
  - **Tables & Key Columns:**
    - `instruments`: canonical key `{venue}:{venue_symbol}` (e.g. `binance_spot:BTCUSDT`), `display_symbol` (`BTCUSD` adapter), `venue`, `venue_symbol`, `asset_class`, `base_asset`, `quote_asset`, `tick_size`, `step_size`, `min_notional`, `taker_fee_bps`, `listed_at`, `delisted_at`, `timezone`.
    - `data_manifest`: `(venue, venue_symbol, interval, month, sha256, first_bar_ts, last_bar_ts, bar_count, gap_count, status)`.
    - `universe_snapshots`: `(month, venue, venue_symbol)` derived from Binance Vision monthly archive presence (**survivorship-aware by archive presence** — backtests select symbols present at start date).
    - `accounts`, `broker_credentials` (encrypted), `orders`, `fills`, `positions`, `ledger_entries`, `watchlists`, `chart_drawings`, `chart_templates`, `python_scripts`.
    - `backtest_runs` (fenced durable queue): `id`, `status` enum (`queued|running|succeeded|failed|canceled`), `claimed_by`, `claimed_at`, `heartbeat_at`, `lease_expires_at`, **`lease_token` (UUID fencing token)**, `attempts`, `cancel_requested`, `script_id`, `strategy_source_hash`, `engine_version`, `cleaner_version`, `sdk_version`, `data_manifest_hash`, `universe_snapshot_id`, `instrument_ids`, `interval`, `start_ts`, `end_ts`, `params_json`, `seed`, `venue`, `fee_slippage_model`, `metrics_json`, `artifact_dir` (`data/backtests/{run_id}/`), `created_at`, `started_at`, `finished_at`.
- **Historical Candles (`data/candles/{venue}/{venue_symbol}/1m/YYYY-MM.parquet`):**
  - Uses **`venue_symbol`** (e.g. `binance_spot/BTCUSDT/1m/2024-01.parquet`, never `BTCUSD`).
  - Raw `1m` archives are immutable (atomic temp-write + rename per closed month) + JSON manifests & universe snapshots written under `data/manifests/` in Phase 1 (imported into Postgres in Phase 3).
  - Cleaned bars are **materialized/cached keyed by `cleaner_version`**; current-month REST tail merges cleanly on read with month-boundary deduplication via Polars `scan_parquet` + `group_by_dynamic`.
- **Fenced Backtest Supervisor & Artifacts (`data/backtests/{run_id}/`):**
  - Separate supervisor/worker process claims jobs atomically (`UPDATE ... WHERE status='queued' ... RETURNING` / `FOR UPDATE SKIP LOCKED`) with a **`lease_token` UUID**; every heartbeat and result write is conditional on matching `lease_token` (zombie workers cannot overwrite reclaimed runs).
  - Supervisor enforces `run_timeout` and `POST /api/backtests/{run_id}/cancel` by **killing the child worker process** cleanly, emitting structured logs (`run_id`, `status`, `duration_ms`, `error`) and writing **full strategy source snapshot (`strategy.py`)**, equity curve, drawdown curve, and trade list on disk.

---

## 4. Phased Implementation Plan

### Phase 1 — Python 3.12 Workspace (`pyproject.toml`), Partitioned Parquet Lake & Verify Gate *(Complete — see [phase-1-parquet-lake.md](./phase-1-parquet-lake.md))*
- Update `.gitignore` (`data/`, `backend/.venv/`).
- Install `uv`, create `backend/pyproject.toml` + `backend/.venv` pinned to `/usr/bin/python3.12` (`uv venv --python 3.12`), install `polars`, `numpy`, `pydantic`, `httpx`, `pytest`, `hypothesis`, `ruff`, `mypy` (**defer `duckdb`, `numba`, `scipy` to Phase 5**).
- Build Binance Vision **Spot** monthly ZIP downloader (`GET` + `.CHECKSUM` SHA-256, never `HEAD`) writing atomically to `data/candles/binance_spot/{venue_symbol}/1m/YYYY-MM.parquet` (using `BTCUSDT`, never `BTCUSD`) + JSON `data/manifests/` (`data_manifest` + `universe_snapshots` from archive presence).
- Implement Polars `scan_parquet` reader + `group_by_dynamic` resampler (`5m`, `15m`, `30m`, `1h`, `4h`, `1d`, **`1w`**), current-month REST tail merge, and cached `cleaner_version` spike filtering (`clean_spikes`).
- Add root `verify:all` (`npm run verify` + `uv run --project backend ruff check backend`, `ruff format --check backend`, `mypy backend/src backend/tests`, `pytest backend/tests`).
- **Proof It Worked:**
  - `verify:all` passes offline tests: ZIP parse, checksum mismatch rejection, ms/µs timestamps, gap detection, month-boundary tail dedupe, **`1w` Monday `00:00 UTC` resampling boundary**, spike cleaner determinism, Polars multi-month resample.
  - CLI downloads 3+ months of `BTCUSDT` `1m` and queries `1h` / `1w` bars cleanly.
  - Write `docs/architecture-upgrade/phase-1-<topic>.md` + sync standard `docs/`.

### Phase 2 — Pure `FillCore`, Golden Fixtures & Causal Strategy SDK (No DB, No API) *(Complete — see [phase-2-fillcore-and-sdk.md](./phase-2-fillcore-and-sdk.md))*
- Build the single deterministic **Spot Long-Only pure `(state, ExecutionEvent) -> state` `FillCore`** (`Decimal` `ROUND_DOWN`/`tick_size`/`MIN_NOTIONAL`, fixed `taker_fee_bps=10` + `slippage_bps=1` in `USDT`, `ExecutionEvent` from `t+1` open & intra-bar `O→L→H→C`/`O→H→L→C` SL-first path-walk, partial close, $\sqrt{365}$ Sharpe).
- Build `quant_sdk` (`Strategy.on_bar(ctx)` with bounded `History` accessor `lookback_window=2048` + `window(n)` copy, plus vectorized `generate_signals(df)`), AST tripwire + canary gate, and CLI (`uv run --project backend quant backtest ...`) saving `strategy.py` snapshot + curves/trades under `data/backtests/{run_id}/`.
- Enforce survivorship-aware universe selection from `universe_snapshots` as of backtest start date.
- **Proof It Worked:**
  - Hand-computed **golden fixtures** pass to the exact cent: standard entry/exit **asserting exact `fill_price` with 1 bp adverse slippage**, **partial close** (fixed avg entry, fee on closed notional, remaining SL/TP intact), and **hand-computed SMA-crossover signal oracle** (exact first entry bar & price).
  - `hypothesis` property tests pass (cash conservation, non-negative cash, step/tick rounding).
  - Full prefix replay (small fixture), sampled checkpoint replay (`on_bar`), vectorized prefix-truncation canary, **dual-mode parity test (`on_bar` vs `generate_signals`)**, **intentionally leaky strategy rejection**, **double-shift failure test**, `ctx` immutability test, and disappearing-symbol survivorship test all pass.
  - Write `docs/architecture-upgrade/phase-2-<topic>.md` + sync standard `docs/`.

### Phase 3 — `postgres:16-alpine`, `Instrument` Registry, Fenced Worker & FastAPI Read Gateway *(Complete — see [phase-3-postgres-worker-and-api.md](./phase-3-postgres-worker-and-api.md))*
- Stand up `database/docker-compose.yml` (**1 Docker container: `postgres:16-alpine`**, bound to `127.0.0.1` or internal-only) + Alembic migrations; import Phase 1 JSON manifests & `universe_snapshots` into Postgres.
- Initialize `FastAPI` bound strictly to **`127.0.0.1:8000`** (CORS `http://localhost:5173` only) + **separate fenced supervisor/worker process**:
  - `POST /api/backtests` (body: `{ symbols, interval, start, end, script_id, params, seed }`; server resolves `instrument_ids` & derives hashes/snapshot/venue/fee model) → `{ run_id, status: "queued" }`
  - `GET /api/backtests/{run_id}`, `POST /api/backtests/{run_id}/cancel` (kills child worker process)
  - Atomic `SKIP LOCKED` claim, `lease_token` UUID conditional writes, `heartbeat_at`/`lease_expires_at` renewal, supervisor-enforced `run_timeout`, structured logging
  - `/api/health`, `/api/instruments`, `/api/market/candles`, `/api/market/search`, and `/ws/market` (single upstream Binance WS + in-memory active bar + slow-consumer coalescing + REST resync on reconnect).
- Update `vite.config.ts` proxies (`:3000` → `:8000`); extend `SymbolSchema` in `src/services/schemas.ts` with optional `stepSize`, `minNotional`, `venue`, `instrumentId` (snake→camel mapped from `/api/instruments`, preserving `Symbol.name` `BTCUSD`/`BTCUSDT` for watchlists/drawings); add `VITE_BACKEND_MODE=api | demo` behind `src/services/api.ts` and `src/services/ws.ts` (`demo` default for offline E2E smoke, `api` for live backend dev, no silent trading fallback to demo).
- **Scoped Data Migration (Exactly 6 DB-bound `localStorage` keys):**
  - **Migrate to Postgres (6 keys):** `oc_user_watchlists`, `oc_active_watchlist_id`, `oc_flagged_symbols`, `oc_custom_symbols`, `oc_drawings_${symbol}`, `oc_chart_templates`.
  - **Leave untouched/local:** Trade journal (already uses `/trading/journal` in `src/services/api/journal.ts`), `project_quant_custom_pine_scripts` (Pine frozen per §1), and device prefs (theme, panel sizes, sound mute, last timeframe, one-click toggle).
- **Proof It Worked:**
  - `docker compose up -d` + `alembic upgrade head` succeeds; **mid-run worker-kill & zombie-lease fencing test** proves an expired `lease_expires_at` job is reclaimed with a new `lease_token` and zombie writes are rejected; **cancel test** proves blocked `generate_signals` is terminated cleanly; migration test verifies all 6 DB-bound keys; full TS suite + Playwright smoke test pass in `VITE_BACKEND_MODE=api`.
  - Write `docs/architecture-upgrade/phase-3-<topic>.md` + sync standard `docs/`.

### Phase 4 — `PaperBroker` (Same Pure `FillCore`), Persistence & Vetted Backtester UI *(Complete — see [phase-4-paper-broker-and-backtester-ui.md](./phase-4-paper-broker-and-backtester-ui.md))*
- Wrap Phase 2's **exact `(state, ExecutionEvent) -> state` `FillCore`** in `PaperBroker` persisted to Postgres (`accounts`, `orders`, `fills`, `positions`, `ledger_entries`), supporting **partial close** and emitting `OrderFilled`/`PositionUpdated`/`EquityUpdated` over `/ws` for `MarketDataBridge.tsx`.
- Disable demo `placeOrder` and delete `src/services/demo/engine/`, `src/services/demo/feed.ts`, and `src/services/demo/data/*.json` completely (no offline fake charts or fake simulations); hide unsupported `LIMIT`/`STOP`/`STOP_LIMIT`/leverage/short UI controls in Spot v1 mode.
- Build **Backtester UI** for built-in/vetted Python strategies (async job trigger, cancel, equity/drawdown curve, trade table, trade markers/lines on chart preserving `autoScale`, `rightOffset`, zoom, and colors) — deferring the in-browser Python authoring editor UI to post-v1.
- Update `docs/TRADING_ENGINE.md`, `docs/DATA_LAYER.md`, `docs/INDICATORS.md`, `docs/ARCHITECTURE.md`, and `docs/testing/FEATURE_MAP.md`.
- **Proof It Worked:**
  - Demo-disabled test proves `placeOrder` fails on demo engine in `api` mode.
  - Parity test proves identical `ExecutionEvent` stream produces bit-for-bit identical fills, fees, cash, and equity between Backtester and `PaperBroker`.
  - Playwright E2E verifies Spot market order, partial close, reload persistence, and backtest chart markers without viewport jump.
  - Write `docs/architecture-upgrade/phase-4-<topic>.md` + sync standard `docs/`.

---

### Phase 5 — Monte Carlo, Efficient Frontier & In-Browser Script Editor *(Complete — see [phase-5-monte-carlo-frontier-and-script-editor.md](./phase-5-monte-carlo-frontier-and-script-editor.md))*
- Add `numba`, `scipy`, and (if multi-asset SQL joins earn it) `duckdb`; run Monte Carlo (trade reshuffle, block bootstrap, slippage sensitivity, 1k–10k paths) and Efficient Frontier (`USDT` Spot crypto portfolio) via Phase 3's fenced worker queue.
- Optionally add in-browser Python script authoring UI with allowlisted subprocess runner (`AST tripwire + RLIMIT_CPU + timeout + output cap`, tested `RLIMIT_AS`).
- **Proof It Worked:** Seeded determinism tests pass and match analytical covariance/Sharpe fixtures. Write `docs/architecture-upgrade/phase-5-<topic>.md`.

### Phase 6 — USDⓈ-M Futures Slice, Risk Guard & Live Binance *(Complete — see [phase-6-futures-risk-and-live-binance.md](./phase-6-futures-risk-and-live-binance.md))*
- Ingest historical **funding rates**, **mark price / premium index**, and **maintenance-margin brackets** before enabling Futures backtests.
- Pre-trade Risk Guard (max notional, daily drawdown kill-switch, symbol whitelist), **built-in/vetted strategies only in live mode**, `clientOrderId` idempotency, partial fills, User Data WS `listenKey` keepalive, **order-reconciliation state machine** (`placed → unknown → reconciled / canceled`), **server-side `cancel-all`**, and **clock-sync check**.
- **Proof It Worked:** Binance Testnet integration verifies order placement, reconciliation recovery, clock-sync guard, and Kill-All stop. Write `docs/architecture-upgrade/phase-6-<topic>.md`.

### Phase 7 — Windows MT5 Bridge & Multi-Asset Expansion *(Complete — see [phase-7-mt5-bridge-and-multi-asset.md](./phase-7-mt5-bridge-and-multi-asset.md))*
- Authenticated Windows `mt5_bridge/` (`MetaTrader5` API) implementing `BrokerAdapter` for Forex/CFDs + broker-native bars/spreads/swaps.
- Verify Alpaca free-tier feed limits (`IEX` vs `SIP`) before US stocks/ETFs ingestion; add `America/New_York` session calendars, corporate actions, and mixed-calendar portfolio alignment.
- Optional future cleanups: retire `src/lib/pinescript/`, add `desktop/` Electron shell. Write `docs/architecture-upgrade/phase-7-<topic>.md`.

---

## 5. Phase Tracking Convention

After completing **every** phase (in parallel with updating `docs/ARCHITECTURE.md`, `docs/testing/FEATURE_MAP.md`, and the matching subsystem doc under `docs/`), create a dedicated phase log file:

- `docs/architecture-upgrade/phase-1-<topic>.md`
- `docs/architecture-upgrade/phase-2-<topic>.md`
- ...and so on for each completed phase, capturing:
  1. What was built & which files changed
  2. Contracts/schemas added or changed
  3. Exact verification gate outputs (`verify:all`, `scope_check.mjs`, E2E if applicable)
  4. Any open caveats or deferred items for the next phase
