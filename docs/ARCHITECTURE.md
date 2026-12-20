# Project Quant — System Architecture

> **Rule for AI Agents & Engineers**:
> **Before any task, read this document to identify the subsystem, then immediately read the dedicated feature doc in `docs/`. Open ONLY the 1-2 source files relevant to the task. Never scan the whole repo. Whenever code or structure changes, update the corresponding feature doc and this index.**

---

## 1. Subsystem Routing Index

Use this index to jump straight to the dedicated documentation and exact source directory for any feature without scanning the codebase:

| Subsystem / Feature Area | Dedicated Feature Doc | Source Directories | Primary Entry Points |
| :--- | :--- | :--- | :--- |
| **Chart Viewport & Lifecycle** | [docs/CHART_ENGINE.md](./CHART_ENGINE.md) | `src/pages/trading/chart/` | `ChartPanel.tsx`, `chartConfig.ts`, `chartFraming.ts` |
| **Drawing Tools & Chart Plugins** | [docs/DRAWINGS_AND_PLUGINS.md](./DRAWINGS_AND_PLUGINS.md) | `src/lib/chart-plugins/` | `drawing-tools/manager.ts`, `heatmap/`, `footprint/` |
| **Technical Indicators & Pine Script** | [docs/INDICATORS.md](./INDICATORS.md) | `src/lib/indicators/`, `src/lib/pinescript/`, `src/pages/trading/bottom-indicators/`, `src/pages/trading/` | `useIndicators.ts`, `useIndicatorsBuiltins.ts`, `useIndicatorsPineApply.ts`, `pineWorker.ts`, `pineMigrator.ts`, `preloaded/`, `BottomIndicatorsPanel.tsx` |
| **Paper Trading, Orders & Dialogs** | [docs/TRADING_ENGINE.md](./TRADING_ENGINE.md) | `backend/src/brokers/`, `mt5_bridge/`, `backend/src/api/routes_{paper*,research,scripts,backtests,data,live*,futures,multi_asset,mt5}.py`, `src/pages/trading/order-panel/`, `src/pages/trading/backtester/`, `src/components/trading-dialogs/` | `brokers/{paper,risk_guard,binance_live,mt5_adapter}.py`, `OrderPanel.tsx`, `BacktesterView.tsx`, `BacktesterPanel.tsx`, `DownloadDataDialog.tsx`, `MonteCarloView.tsx`, `PortfolioFrontierPanel.tsx`, `PythonScriptModal.tsx`, `LiveRiskOpsTab.tsx`, `MultiAssetBridgeTab.tsx`, `useTradingActions.ts` |
| **Market Data, Repository & Feeds** | [docs/DATA_LAYER.md](./DATA_LAYER.md) | `src/services/market-data/`, `src/services/api/`, `src/services/queries/`, `src/services/stores/` | `backendClient.ts`, `candleRepository.ts`, `useTradingStore.ts`, `MarketDataBridge.tsx` |
| **UI Layout, Toolbar, Panels & Theme** | [docs/UI_AND_STYLING.md](./UI_AND_STYLING.md) | `src/pages/trading-page/`, `src/pages/trading/`, `src/styles/`, `src/components/mobile-trading/` | `TradingPage.tsx`, `LeftSidebar.tsx`, `useWorkspaceMode.ts`, `ChartToolbar.tsx`, `global.css` |
| **Historical Replay** | [docs/REPLAY_SYSTEM.md](./REPLAY_SYSTEM.md) | `src/pages/trading/` (Replay hooks & HUD) | `useReplayPlayback.ts`, `ReplayScrubber.tsx`, `ReplayHUD.tsx` |
| **Watchlist & Symbol Search** | [docs/WATCHLIST_AND_SEARCH.md](./WATCHLIST_AND_SEARCH.md) | `src/pages/trading/watchlist/`, `src/components/symbol-search/` | `WatchlistPanel.tsx`, `SymbolSearchModal.tsx`, `watchlistSlice.ts` |
| **Critical Gotchas & Bug Solutions** | [docs/GOTCHAS_AND_LESSONS.md](./GOTCHAS_AND_LESSONS.md) | Cross-cutting traps, subtle bugs, and proven fixes | Canvas crashes, stale closures, layout race conditions |
| **Engineering Conventions & Runbook** | [docs/CONVENTIONS.md](./CONVENTIONS.md) | Technology stack, coding style, 300-line limit | Test commands (`npm test`), build, and typecheck |
| **Testing Rules (post-change)** | [docs/testing/TESTING.md](./testing/TESTING.md) | Two-layer gate, scoped test matrix, blast-radius lock, definition of done | `npm run verify`, `npm run test:e2e`, `scripts/scope_check.mjs` |
| **Feature Map & Ownership** | [docs/testing/FEATURE_MAP.md](./testing/FEATURE_MAP.md) | Subsystem owner directories, covering tests, regression watchpoints | `scripts/scope_check.mjs`, feature docs |
| **Architecture Upgrade Plan** | [docs/architecture-upgrade/upgrade-plan.md](./architecture-upgrade/upgrade-plan.md) | Python backend, Parquet lake, `FillCore`, Backtester, `quant_sdk`, Postgres + Fenced Worker + FastAPI, `PaperBroker`, Monte Carlo / Efficient Frontier, USDⓈ-M Futures, Risk Guard, Live Binance, Windows `mt5_bridge/` & Multi-Asset Expansion (`phase-1..7`) | `backend/src/{quant_engine,quant_sdk,api,worker,brokers}/`, `mt5_bridge/`, `database/`, `upgrade-plan.md` |

---

## 2. System Topology & Architectural Layers

Project Quant is a high-performance in-browser quantitative trading terminal built with **React 19**, **TypeScript**, **Tailwind CSS**, **Zustand**, **TanStack React Query**, and TradingView's **Lightweight Charts (v4.2.0)**.

```
┌────────────────────────────────────────────────────────────────────────┐
│                              App.tsx                                   │
│                        (Auth / Bootstrap)                              │
│                                 │                                      │
│                                 ▼                                      │
│                      src/pages/TradingPage.tsx                         │
│             (Delegates to src/pages/trading-page/ coordinator)         │
├────────────────────────────────────────────────────────────────────────┤
│ Viewport & Layout Layer                                                │
│  ├── TradingPageHeader  ── Symbol search, connection, layout toggles   │
│  ├── ChartToolbar       ── Timeframe, chart type, indicator toggles    │
│  ├── DrawingToolRail    ── Vertical rail for drawing tools & magnets   │
│  ├── ChartPanel         ── Candlesticks, volume, price lines, plugins  │
│  ├── DrawingOverlay     ── Floating toolbars, drawing property dialogs │
│  ├── BottomIndicators   ── Sub-chart oscillators (RSI, MACD, STOCH)    │
│  ├── Top Toolbar        ── Workspace switch (Live Chart ↔ Backtester)  │
│  ├── BacktesterView     ── Full-screen local-data backtester workspace  │
│  ├── BottomPanel        ── Indicators, positions, orders, history, AI   │
│  ├── WatchlistPanel     ── Live market quotes, bid/ask, % change       │
│  └── OrderPanel         ── Spot v1 MARKET order placement & risk       │
├────────────────────────────────────────────────────────────────────────┤
│ State, Query & Event Bus Layer                                         │
│  ├── useTradingStore    ── High-frequency ticks, candle updates, lists │
│  ├── useTickStore       ── Dedicated ultra-fast symbol ticker quotes   │
│  ├── useAuthStore       ── Local API trader session & Paper account    │
│  ├── TanStack Queries   ── useCandles, usePositions, useOrders cache   │
│  └── market-data/bus.ts ── UI event bus (OrderFilled/PositionClosed)   │
├────────────────────────────────────────────────────────────────────────┤
│ Calculation & Execution Layer                                          │
│  ├── src/lib/indicators ── Pure math: SMA, EMA, RSI, MACD, BOLL, ATR   │
│  ├── src/lib/pinescript ── Parser, evaluator VM, preloaded scripts & {/} templates │
│  ├── src/lib/chart-plugins ─ Drawing tools, footprint, heatmap, pine primitive │
│  ├── backend/src/brokers/paper.py ─ Postgres PaperBroker + FillCore    │
│  └── src/services/{api,market-data} ─ backendClient, CandleRepository  │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Communication Channels

Project Quant uses four distinct communication channels to maximize performance and decouple state:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Communication Channels                          │
├────────────────────────────────────────────────────────────────────────┤
│ 1. High-Frequency State (Zustand: useTradingStore, useTickStore)       │
│    • 50ms price updates, live tick bars, active watchlist selection.   │
│    • Subscribed via atomic selectors: (s) => s.ticks[symbol]           │
├────────────────────────────────────────────────────────────────────────┤
│ 2. Asynchronous Server State (TanStack React Query: useCandles, etc.)  │
│    • Historical candles, account ledgers, positions, orders.           │
│    • Automatic caching, background refetch, and stale-time management. │
├────────────────────────────────────────────────────────────────────────┤
│ 3. Decoupled Pub/Sub Event Bus (src/services/market-data/bus.ts)       │
│    • Global UI events synced with /ws/market broker/market updates.    │
│    • Connects execution events to UI toasts and audio cues.            │
├────────────────────────────────────────────────────────────────────────┤
│ 4. Lightweight Charts Canvas Bridge (ChartPanel -> Primitives)         │
│    • Direct imperatively synced 60 FPS Canvas2D rendering.             │
│    • Custom primitives bypass React DOM for drawings, footprint, heat. │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 4. End-to-End Data Journeys

### A. Live Market Data Flow
```
FastAPI /api/market/candles (Parquet + REST tail) ──► useCandles ──► series.setData()
                                                                         │
Binance WS -> FastAPI /ws/market (MarketWsHub)                           ▼
         │                                                  Main Candlestick Canvas
         ▼                                                               ▲
  apiWsClient.ts ──► useTradingStore.ticks / liveCandleUpdates ──────────┘
```
- Historical bars load initially (400 bars first paint, expanded via `CandleRepository` and FastAPI `/api/market/candles`).
- High-frequency ticks push into `useTradingStore.ticks` and feed `series.update()` directly on Lightweight Charts (zero simulated feeds).

### B. Order Placement & Execution Flow
```
User clicks Buy ──► OrderPanel ──► useTradingActions ──► POST /api/paper/orders
                                                                │
                                                                ▼
Audio cue / Toast ◄── /ws/market (OrderFilled) ◄─── PaperBroker -> FillCore -> Postgres
         │                                                      │
         ▼                                                      ▼
React Query Invalidation ──► usePositions() updates ──► PositionsTable
```
- Spot v1 `MARKET` orders submit to FastAPI `PaperBroker`, validating steps/fees via pure Python `FillCore` (`Decimal`) and persisting in Postgres (`orders`, `fills`, `positions`, `ledger_entries`).
- Execution events broadcast over `/ws/market`, debounced by `coalesceInvalidation.ts` to update React Query caches.

### C. Drawing Tool Placement & Interaction Flow
```
Rail Click ──► DrawingToolsManager.setTool("trendline")
                        │
                        ▼
Canvas PointerDown ──► PointerManager ──► PlacementController.start()
                        │
Canvas PointerMove ──► Snap to OHLC (magnet.ts) ──► Live Preview
                        │
Canvas PointerUp   ──► PlacementController.commit() ──► useChartDrawings (localStorage)
                                                           │
                                                           ▼
                                                DrawingsPrimitive Canvas2D render
```

---

## 5. Architectural Invariants & Maintenance Rules

1. **300-Line Limit**: Every source file in `src/` must remain strictly under 300 lines. Decompose large files into focused submodules with a facade barrel re-export.
2. **Zero Whole-Repo Scans**: Never run broad searches (`find`, `grep` across the whole codebase). Use Section 1 above to pinpoint the exact feature doc and files.
3. **Documentation Maintenance (Strict Invariant)**:
   - **Whenever code changes** (logic, types, UI, parameters, or new features), **ALWAYS update the corresponding feature doc in `docs/`** to keep documentation 100% in sync with the codebase.
   - If any file structure changes or a subsystem is decomposed, update the routing index in Section 1 above.
