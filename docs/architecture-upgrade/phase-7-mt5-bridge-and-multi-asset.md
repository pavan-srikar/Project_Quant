# Phase 7 — Windows MT5 Bridge & Multi-Asset Expansion

> **Status:** Complete (all verification gates passing)  
> **Scope:** Authenticated Windows `mt5_bridge/` (`MetaTrader5` API + Bearer auth), unified `BrokerAdapter` + `MT5BridgeAdapter` with Risk Guard enforcement, `America/New_York` Equities/Forex session calendars, explicit Alpaca `IEX` vs `SIP` policy verification & ingestion, deterministic corporate actions (splits & dividends), DuckDB mixed-calendar portfolio alignment, and `Multi-Asset & MT5` UI tab.

---

## 1. What Was Built & Files Changed

1. **Authenticated Windows MT5 Bridge (`mt5_bridge/`)**:
   - [pyproject.toml](file:///home/pavan/AntiGravity%20stuff/Project_Quant/mt5_bridge/pyproject.toml), [__init__.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/mt5_bridge/__init__.py): Standalone Windows-compatible bridge package (`MetaTrader5` dependency gated to `sys_platform == 'win32'`).
   - [auth.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/mt5_bridge/auth.py): Constant-time Bearer token authenticator (`MT5_BRIDGE_TOKEN`), rejecting empty configs (`503`) and missing/invalid tokens (`401`).
   - [gateway.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/mt5_bridge/gateway.py) & [app.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/mt5_bridge/app.py): `MT5Gateway` Protocol + `RealMT5Gateway` raising `MT5UnavailableError` cleanly when MT5 is absent (never returning fake data); FastAPI endpoints `/health`, `/account`, `/symbol/{symbol}`, `/quote/{symbol}`, `/bars/{symbol}` (broker-native OHLCV + native `spread` points + swaps), `/positions`, `/orders`, `/positions/{ticket}/close`, `/cancel-all`.

2. **Backend `BrokerAdapter` & `MT5BridgeAdapter` (`backend/src/brokers/`)**:
   - [adapter.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/adapter.py) & [mt5_adapter.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/brokers/mt5_adapter.py): Canonical `BrokerAdapter` Protocol and `MT5BridgeAdapter` communicating with `mt5_bridge/` over `httpx`, converting broker-native bars into canonical OHLCV + `spread_points` frames and checking Pre-Trade Risk Guard limits via `risk_guard.py` (`get_or_create_risk_config` safely auto-creating `DEFAULT_PAPER_ACCOUNT_ID` when needed).

3. **Multi-Asset Calendars, Corporate Actions & Alpaca `IEX`/`SIP` (`backend/src/quant_engine/data/`)**:
   - [contracts.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/contracts.py) & [reader.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/reader.py): Multi-venue symbol validation (`binance_spot`, `binance_futures`, `alpaca_stocks`, `mt5`) and interval-aware Parquet partition scanning without forced resampling when reading native `1d`/`1h` partitions.
   - [calendars.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/calendars.py): Pure stdlib `ZoneInfo("America/New_York")` NYSE holiday/early-close calendar (`09:30–16:00 ET`), Forex `17:00 ET` Sun–Fri rollover calendar, `annualization_days` (`252` equities / `260` forex / `365` crypto), and daily `00:00 UTC` session-date guard.
   - [corporate_actions.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/corporate_actions.py): Atomic `data/corporate_actions/{symbol}.json` store and deterministic backward price/volume adjuster (`SplitAction`, `DividendAction`, `apply_corporate_actions`).
   - [alpaca_data.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/data/alpaca_data.py): Explicit `verify_alpaca_feed_policy` (`IEX` free ~2–3% vs `SIP` paid Market Data Plus) and atomic monthly Parquet ingestion under `data/candles/alpaca_stocks/{symbol}/{interval}/YYYY-MM.parquet`.

4. **Mixed-Calendar Portfolio Alignment & FastAPI Routes (`backend/src/quant_engine/research/`, `backend/src/api/`, `backend/src/worker/`)**:
   - [mixed_alignment.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/quant_engine/research/mixed_alignment.py), [research_runner.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/research_runner.py), [supervisor.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/worker/supervisor.py), [routes_research.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_research.py): DuckDB session-date `intersection` (capturing crypto weekend compounded returns on shared trading days at matched `periods_per_year`) and causal `calendar_ffill` with `flat_fill_counts`.
   - [routes_multi_asset_schemas.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_multi_asset_schemas.py), [routes_multi_asset.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_multi_asset.py), [routes_mt5.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_mt5.py), [routes_market.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/routes_market.py), [app.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/src/api/app.py): Mounted `/api/multi-asset/*` and `/api/multi-asset/mt5/*`, and routed `alpaca_stocks` / `mt5` candle queries cleanly to Parquet + corporate actions without falling back to Binance REST.

5. **Frontend UI & Verification (`src/`, `backend/tests/`)**:
   - [multiAssetClient.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/api/multiAssetClient.ts), [backtestClient.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/services/api/backtestClient.ts), [MultiAssetBridgeTab.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/MultiAssetBridgeTab.tsx), [PortfolioFrontierPanel.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/PortfolioFrontierPanel.tsx), [StrategyRunForm.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/StrategyRunForm.tsx), [BacktesterPanel.tsx](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/pages/trading/backtester/BacktesterPanel.tsx).
   - [test_phase7_multi_asset_and_mt5.py](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/tests/test_phase7_multi_asset_and_mt5.py), [multiAssetClient.test.ts](file:///home/pavan/AntiGravity%20stuff/Project_Quant/src/__tests__/multiAssetClient.test.ts), [package.json](file:///home/pavan/AntiGravity%20stuff/Project_Quant/package.json), [pyproject.toml](file:///home/pavan/AntiGravity%20stuff/Project_Quant/backend/pyproject.toml), [scope_check.mjs](file:///home/pavan/AntiGravity%20stuff/Project_Quant/scripts/scope_check.mjs).

---

## 2. Verification Gate Results

- **`node scripts/scope_check.mjs`**: exit `1` (`BLAST RADIUS > 1`: `6` subsystems touched, `44` files changed → Layer B Fresh-Context Review executed).
- **`npm run verify:all`** (exit `0`):
  - `tsc --noEmit`: `0` errors
  - `eslint src/`: `0` errors
  - `vitest run`: `30 passed (30)` files, `247 passed (247)` tests
  - `vite build`: succeeded (`2192 modules transformed`)
  - `ruff check backend mt5_bridge` & `ruff format --check backend mt5_bridge`: `All checks passed!`, `97 files already formatted`
  - `mypy backend/src backend/tests mt5_bridge`: `Success: no issues found in 97 source files`
  - `pytest backend/tests`: `54 passed` (`test_phase7_multi_asset_and_mt5.py`: `4 passed`, incl. NYSE July 4th/observed holidays and bidirectional MT5 short Risk Guard regression assertions)
- **`npm run test:e2e`**: `1 passed` (`smoke.spec.ts`).
- **Layer B Fresh-Context Re-Review (`4f616213-9f0b-4fb1-a8d5-b1040140dd45`)**: **PASS** (`0` blockers across all 5 checklist items after fixing Independence Day NYSE holiday & bidirectional MT5 Risk Guard).
- **300-Line Limit**: Every modified/created source file under `src/`, `backend/src/`, and `mt5_bridge/` verified strictly `< 300` lines (`wc -l`).

---

## 3. Open Caveats / Optional Cleanups
- `MetaTrader5` terminal execution runs on a Windows host running `mt5_bridge/app.py`; on Linux hosts `RealMT5Gateway` explicitly raises `MT5UnavailableError` and offline CI tests validate bridge auth, bar/spec parsing, Risk Guard, and Kill-All via `FakeMT5Gateway` + `httpx.MockTransport`.
- Live Alpaca v2 network requests require valid `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` environment keys (`feed='iex'` free tier vs paid `'sip'`); offline tests verify payloads deterministically via `httpx.MockTransport`.
- Optional future cleanups noted in `upgrade-plan.md` (`src/lib/pinescript/` retirement & `desktop/` Electron shell) are intentionally left untouched so existing chart indicators keep working seamlessly.

---

## 4. Phase 7b — Key-Free Yahoo Finance, MT5 → Yahoo Forex Priority, Stored Alpaca Keys & Rate-Limit Countdown UI

1. **Key-Free Yahoo Finance Provider (`backend/src/quant_engine/data/yahoo_data.py`, `yahoo_cleaner.py`)**:
   - Ported `wickline`'s key-free Yahoo Finance v8/v1 search & chart loaders supporting Indian stocks (`RELIANCE.NS`, `TCS.NS`), US/global equities, indices (`^NSEI`), futures (`GC=F`), and Forex (`EURUSD=X`, `USDINR=X`).
   - Preserves `cleanup_yahoo_bars` cleaning 0-volume close-print edge cases, daily FX `close == open` / intraday dashes, `4h` resampling from Yahoo `1h` bars, and Yahoo lookback depth notices (`1m: 7d–30d, 1h: 2y max on Yahoo`).
   - Integrated `spec.venue == "yahoo"` fallback into `mixed_alignment.py` (`_load_asset_session_df`) so mixed-calendar portfolio portfolios align Yahoo/India/FX series with crypto cleanly.
2. **Forex Routing Priority & Stored Alpaca Credentials (`backend/src/api/multi_asset_helpers.py`, `multi_asset_market.py`, `alpaca_data.py`)**:
   - **Forex (`MT5` first → Yahoo fallback)**: `load_multi_asset_candles` tries live/Parquet `mt5` bridge bars first for FX pairs and falls back seamlessly to Yahoo Finance (`=X`) when MT5 is unconfigured/offline.
   - **Stored Encrypted Alpaca Keys & Delayed SIP**: `resolve_alpaca_credentials` resolves `APCA_API_KEY_ID`/`APCA_API_SECRET_KEY` env vars or decrypts Fernet-encrypted `broker_credentials` (`venue="alpaca_stocks"`) stored in Postgres. Free Basic accounts can toggle `Live (IEX)` vs `SIP (15m Delay)` (`allow_delayed_sip=True` clamping `end <= now - 16m`, returning `delayed_minutes=15`), with automatic fallback to Yahoo if Alpaca returns sparse bars.
3. **Structured HTTP `429` Rate-Limit Countdown & Multi-Asset Search UI**:
   - Upstream HTTP `429` responses from Alpaca (`X-RateLimit-Reset` / `Retry-After`) and Yahoo raise `RateLimitExceededError`, serialized cleanly by FastAPI (`detail: { error: "rate_limit", provider, retry_after_sec, reset_at_iso, message }`).
   - Frontend `request.ts` intercepts `429` and updates `useFeedStatusStore`, displaying a dismissible red countdown banner (`FeedStatusBanner.tsx`, `Xh Ym Zs`) alongside an amber delay/depth pill, a toolbar `AlpacaFeedSwitch.tsx` toggle on US equities, Equities/Forex market hours in `MarketClosedBanner.tsx`, and debounced Yahoo search tabs (`Stocks / India`, `Forex`) in `SymbolSearchModal.tsx`.
