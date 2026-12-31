# 🗺️ Feature Map — Subsystems, Owners, and Covering Tests

> Single source of truth for **who owns what** and **which tests cover it**. It is the change-isolation lock and the scoped-test lookup.

**How to use it**
1. Find the subsystem you are changing.
2. Edit **only** its owner directories.
3. If you must touch a **Shared** path or a second subsystem, stop and declare the blast radius (`node scripts/scope_check.mjs` prints it).
4. Run only the covering tests for that subsystem. Shared/cross-subsystem changes run the full suite.

---

## 1. Ownership & Test Matrix

| Subsystem | Owner directories | Feature doc | Covering tests (`src/__tests__/`) |
| :--- | :--- | :--- | :--- |
| **Chart Engine** | `src/pages/trading/chart/`, `src/pages/trading/chart-toolbar/`, `src/pages/trading/chart-settings/`, `src/pages/trading/chart-templates/`, `ChartPanel.tsx`, `ChartToolbar.tsx`, `ChartContextMenu.tsx`, `ChartSettingsDialog.tsx`, `ChartTemplatesMenu.tsx` | `docs/CHART_ENGINE.md` | `chartPerformanceAndHistory`, `chartDataPipeline`, `realtimeFeed` |
| **Drawings & Plugins** | `src/lib/chart-plugins/`, `src/pages/trading/drawing-overlay/`, `src/pages/trading/drawing-rail/`, `DrawingToolRail.tsx`, `DrawingToolsOverlay.tsx`, `drawingStyles.ts`, `drawingToolMeta.ts`, `ObjectTreePanel.tsx` | `docs/DRAWINGS_AND_PLUGINS.md` | `drawingCrossTimeframe`, `drawingPlacement`, `rectangleAndMeasureStats`, `volumeProfileHitTest`, `positionHandles`, `heatmapGenerator`, `footprintGenerator`, `orderFlowDelta`, `favoriteDrawingTools`, `avwap` |
| **Indicators & Pine Script** | `src/lib/indicators/`, `src/lib/pinescript/`, `src/pages/trading/bottom-indicators/`, `BottomIndicatorsPanel.tsx`, `useIndicators.ts`, `useIndicatorsBuiltins.ts`, `useIndicatorsPineApply.ts`, `src/components/indicator-settings/`, `IndicatorSettingsModal.tsx` | `docs/INDICATORS.md` | `indicators`, `pinescript` |
| **Trading Engine** | `src/lib/livePnl.ts`, `src/pages/trading/order-panel/`, `src/pages/trading/backtester/`, `OrderPanel.tsx`, `OrdersTable.tsx`, `PositionsTable.tsx`, `src/pages/trading/bottom-panel/`, `BottomPanel.tsx`, `src/components/trading-dialogs/`, `TradingDialogs.tsx`, `useSlTpDrag.ts` | `docs/TRADING_ENGINE.md` | `livePnl`, `tradingUtils`, `liveClient`, `multiAssetClient`, `dataCoverage`, `tradingStrategies` |
| **Data Layer** | `src/services/market-data/`, `src/services/api/`, `src/services/queries/`, `src/lib/dataCoverage.ts`, `src/pages/trading/data-manager/`, `src/services/api.ts`, `src/services/ws.ts`, `src/components/market-data-bridge/`, `MarketDataBridge.tsx`, `ConnectionIndicator.tsx` | `docs/DATA_LAYER.md` | `marketDataRepository`, `symbolMapping`, `binanceMarketRouting`, `changeIndex`, `backendApiAndMigration`, `liveClient`, `multiAssetClient`, `dataCoverage`, `dataManager` |
| **Watchlist & Symbol Search** | `src/pages/trading/watchlist/`, `WatchlistPanel.tsx`, `src/components/symbol-search/`, `SymbolSearchModal.tsx` | `docs/WATCHLIST_AND_SEARCH.md` | `watchlist`, `watchlistUi`, `searchResults` |
| **UI Shell & Layout** | `src/pages/trading-page/`, `src/pages/TradingPage.tsx`, `src/components/mobile-trading/`, `MobileTradingPanel.tsx`, `src/components/color-picker/`, `ErrorBoundary.tsx`, and remaining `src/pages/trading/*` chrome (`MarketClosedBanner.tsx`, `FeedStatusBanner.tsx`, `DOMPanel.tsx`, `utils.ts`) | `docs/UI_AND_STYLING.md` | `button`, `uiShell`, `tradingUtils`, `feedStatusBanner` |
| **Backend Engine & SDK** | `backend/src/quant_engine/`, `backend/src/nt_engine/`, `backend/src/quant_sdk/` | `docs/DATA_LAYER.md`, `docs/TRADING_ENGINE.md` | `backend/tests/` (`pytest`: Parquet lake, `manifest_lock`, `csv_import`, `yahoo_writer`, `alpaca_writer`, `dukascopy_data`, `FillCore`, Nautilus `nt_engine` bars/instruments/equities/dividends/futures-backtest/futures-rollover/ibkr-adapter/funding/mapping/parity/regressions/artifact-snapshot/persistence/ws-relay/live-supervisor, `canary`, Monte Carlo, Efficient Frontier, DuckDB mixed alignment, Futures, NY/NSE/FX/CME-Globex calendars, corporate actions, universe survivorship guard, Alpaca IEX/SIP, AST allowlist, Sina FX / NSE India backups, Yahoo chunk-boundary cleanup) |
| **Backend API, Worker & Brokers** | `backend/src/api/`, `backend/src/worker/`, `backend/src/brokers/`, `mt5_bridge/` | `docs/TRADING_ENGINE.md`, `docs/DATA_LAYER.md` | `backend/tests/` (`pytest`: FastAPI routes, worker lease/fencing, sandbox rlimits, script CRUD, Risk Guard, encrypted credentials, live Binance & Windows `mt5_bridge/` adapter/auth/kill-all, parity, Yahoo failover, MCP `/mcp` protocol, `/api/data` coverage+inventory+preview (`before_ts`/`after_ts`)+upload+cancel+venue-scoped delete+custom instrument removal, bounded download queue, local-only backtest 409 guard, Binance Vision interval downloads) |
| **Database** | `database/` | `docs/DATA_LAYER.md` | `backend/tests/` (Alembic migrations `0001..0005`, manifest import) |
| **Shared (blast radius)** | `src/lib/utils.ts`, `src/lib/colorUtils.ts`, `src/services/schemas.ts`, `src/services/stores/`, `src/services/store.tsx`, `src/services/toast.ts`, `src/pages/trading/constants.ts`, `src/hooks/`, `src/components/ui/`, `src/styles/` | `docs/CONVENTIONS.md` | `utils`, `colorUtils` |
| **Tests & tooling (non-code)** | `src/__tests__/`, `tests/e2e/`, `backend/tests/`, `backend/pyproject.toml`, `backend/uv.lock`, `scripts/`, `playwright.config.ts`, `playwright.api.config.ts`, `vitest.config.ts`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `package.json` | `docs/testing/TESTING.md` | the gate itself |
| **Docs (non-code)** | `docs/`, `AGENTS.md`, `GEMINI.md`, `.agents/`, `README.md` | — | none |

---

## 2. User-facing surfaces (smoke coverage)

The e2e smoke (`tests/e2e/smoke.spec.ts`) asserts these boot and render without an uncaught error:

- App boots past the loading screen into the terminal (no login screen).
- Candlestick chart canvas renders for the default symbol `BTCUSD`.
- Timeframe switch (`1m` → `5m`) updates and persists to `trading_timeframe`.
- Symbol picker / symbol search opens.
- Bottom panel tabs render (`Indicators`, `Positions`, `Orders`, `Trade History`).
- Watchlist / right panel renders.
- Zero `pageerror` events across the run; console errors pass only through the explicit offline allowlist.

---

## 3. Regression watchpoints

A change must not silently alter these behaviours or make a known issue worse.

| Area | Watchpoint |
| :--- | :--- |
| Chart | Auto-scale stays off unless the user enabled it. No candle jump or zoom reset on indicator hide/show or coin/timeframe switch. |
| Chart | Timestamps are integer seconds, deduplicated and sorted before `setData`/`update`. Sub-chart series must rebuild when the chart instance changes. |
| Chart | Never call `this.requestUpdate()` inside a primitive's `dataUpdated()` — infinite RAF loop. |
| Indicators | Cross-coin and parameter changes run full `setData`, not a live `update` on stale series. Sub-chart price-scale width stays aligned (`minimumWidth: 80`). |
| Trading | Margin checks, PnL rounding, and order status transitions stay stable. Public engine exports and storage keys do not change without a task. |
| Data | Unit tests never make real network I/O; mock the transport at the module boundary. |
| UI | Atomic Zustand selectors for tick data; no whole-store subscriptions in hot components. |
| Tests | Node 26's global `localStorage` shadows jsdom; the shim lives in `src/__tests__/setup.ts`. Do not add per-test guards. |
