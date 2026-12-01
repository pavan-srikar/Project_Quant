# Market Data & Query Layer (`src/services/queries/` & `src/services/demo/binance/`)

This document details the market data pipeline, caching mechanisms, WebSocket bridge, and data normalization implemented in Project Quant.

---

## 1. Directory Structure

```
src/services/
├── market-data/                # Unified Market Data Subsystem (<280 lines each)
│   ├── index.ts                # Central barrel export
│   ├── types.ts                # Market data mode, query, and metadata interfaces
│   ├── binanceClient.ts        # Direct Binance v3 REST multi-mirror client & JSON fallback
│   └── candleRepository.ts     # Single Source of Truth for candles with contiguity checks
├── queries/                    # TanStack React Query hooks (<240 lines each)
│   ├── keys.ts                 # Deterministic query key factories
│   ├── market.ts               # useSymbols, useEconomicCalendar, useCandles, prefetchCandles
│   ├── trading.ts              # usePositions, useOrders, useFills, useClosedPositions, etc.
│   ├── accounts.ts             # useMyAccounts, stats, equity, ledger, payouts & metrics
│   ├── journal.ts              # useJournalEntries, create/update/delete journal mutations
│   ├── analytics.ts            # Performance analytics and win-rate queries
│   ├── features.ts             # Profiles, scaling, split, merge, useReplaySession, useDailyPnl
│   ├── aiTrader.ts             # AI trader toggle & status hooks
│   ├── competitions.ts         # Trading competition queries & mutations
│   ├── supportAndFirm.ts       # Support tickets & useFeatureFlags hooks
│   └── botAndNotifications.ts  # Bot activity logs, status & alert notifications
├── demo/binance/               # Binance REST facade & ticker storage
│   ├── klines.ts               # Direct Binance historical OHLCV klines helper
│   ├── tickers.ts              # Fetches 24h ticker price change and volumes
│   ├── priceStorage.ts         # LocalStorage cache for last known prices & 24h changes
│   └── symbolMapping.ts        # Maps standard pairs (BTCUSD -> BTCUSDT)
└── stores/                     # Zustand stores & tick buffers
    ├── useAuthStore.ts         # Auth session, JWT refresh scheduling & logout cleanup
    ├── useTradingStore.ts      # High-frequency ticks, candle updates, replay & account state
    ├── watchlistSlice.ts       # Watchlist tabs, symbol ordering, and bookmarks
    ├── watchlistStorage.ts     # LocalStorage persistence for custom watchlists & flags
    └── useTickStore.ts         # RAF tick buffer maps & scientific-safe _pipDecimals helper
components/market-data-bridge/  # Headless WebSocket -> Store / Query cache bridge
├── MarketDataBridge.tsx        # Mounts WS listeners for market, account, orders & positions
├── types.ts                    # WebSocket event contracts
├── coalesceInvalidation.ts     # 150ms debounced cache invalidation helper
├── useMarketDataWs.ts          # Ticks, HftLiveTick, CandleUpdate, CandleClosed & Replay events
├── useAccountWs.ts             # Live equity updates and account status refresh
├── useOrderWsCache.ts          # Direct order cache patching & WS reconnect gap-fill
└── usePositionWsCache.ts       # 50ms batched position cache patching & cleanup
```

---

## 2. Market Data Ingestion Pipeline

```
Binance Cluster Endpoints (api.binance.com, api1, api2, api3) ──► Promise.any Race (2.5s timeout)
            │ (on failure / offline)
            ▼
Bundled JSON Fallback (../demo/data/*.json via binanceClient.ts)
            │
            ▼
candleRepository.ts ──► priceStorage.ts (spot prices/24h cache) & seriesMap
            │
            ▼
useCandles (React Query) ──► Chart Data Pipeline
```

### Binance Multi-Cluster Mirror Racing
To guarantee sub-second (<500ms) chart loading when switching or opening new coins, `binanceClient.ts` races requests across official Binance endpoints (`api.binance.com`, `api1.binance.com`, `api2.binance.com`, `api3.binance.com`) using `Promise.any` paired with `AbortController` signals (2.5s timeout), falling back to bundled demo JSON data when offline.

### Candle Normalization
Binance kline arrays `[time, open, high, low, close, volume, ...]` are mapped into strictly typed `Candle` objects:
- `time`: Normalized to integer seconds (`Math.floor(rawTime / 1000)`).
- `open`, `high`, `low`, `close`, `volume`: Converted from strings to floating-point numbers.
- Deduplication: Consecutive bars sharing identical timestamps are merged or dropped to prevent chart crashes.

---

## 3. WebSocket Integration (`src/components/market-data-bridge/`)

`MarketDataBridge.tsx` runs headlessly to connect live WebSocket feeds with stores and queries:
- `useMarketDataWs.ts`: Subscribes to market events (`Tick`, `HftLiveTick`, `CandleUpdate`, `CandleClosed`, `ReplayStateChanged`) and pushes into `useTradingStore`.
- `useAccountWs.ts`: Listens for equity and account lifecycle updates.
- `useOrderWsCache.ts` & `usePositionWsCache.ts`: Patch already-cached order/position queries directly (preserving unmounted REST fetches and handling WS reconnect invalidations).
- `coalesceInvalidation.ts`: Debounces high-frequency invalidations with a `150ms` default window.

---

## 4. Query Key Factory Pattern (`keys.ts`)

To avoid cache collision across symbols, timeframes, and replay states, all React Query keys use strongly typed factories:
```ts
export const queryKeys = {
  market: {
    symbols: ["symbols"] as const,
    candles: (symbol: string, tf: string) => ["candles", symbol, tf] as const, // + [limit, replayVer, targetTimeSec] in market.ts
    economicCalendar: (currencies: string[]) => ["economicCalendar", ...currencies] as const,
  },
  trading: {
    positions: (accountId: string) => ["positions", accountId] as const,
    orders: (accountId: string, status?: string) => ["orders", accountId, status] as const,
  },
};
```
- Custom `placeholderData` matching the active symbol & timeframe preserves existing candles when expanding bar counts without flashing empty content.
- `staleTime: 30_000`: Historical candle data is cached for 30 seconds before triggering background refetch.

---

## 5. Unified Candle Repository & Contiguity Invariant (`src/services/market-data/`)

The `CandleRepository` is the terminal's Single Source of Truth for candlestick series. It enforces strict invariants to prevent data corruption and charting anomalies:

1. **Request Deduplication**: `binanceClient.ts` maintains an in-flight promise map (`inflightRequests`) keyed by `${binancePair}:${timeframe}:${safeLimit}:${start}:${end}`. Concurrent calls collapse into a single fetch.
2. **Strict Contiguity Check (`areCandlesConnecting`)**: Two candle chunks are only stitched if the gap between them does not exceed 4 intervals or 4 calendar days (accounting for weekend forex closures). If disconnected, the repository replaces the current series with the requested chunk instead of creating Frankenstein charts.
3. **Monotonic Timestamps**: Any candle array loaded into memory is validated for strict monotonic order (`t[i] > t[i-1]`). Duplicate timestamps are merged or discarded.
4. **Targeted Historical Windows (`loadHistoricalWindow`)**: Fetches a centered window dynamically sized around the requested anchor timestamp.
5. **Bidirectional Range Fetching (`fetchOlder` & `fetchNewer`)**: Supports scrolling backward (`fetchOlder`) and forward (`fetchNewer`), with `loadLive` enforcing `nowSec - lastTime <= intervalSec * 3` before serving cached intraday live series.

---

## 6. Viewport Synchronization Across Timeframes (`useChartViewportController.ts`)

TradingView never calculates bar index offsets across resolutions because bar counts differ drastically between timeframes (1 day = 1 bar in 1d, 6 bars in 4h, 48 bars in 30m).

Instead, the terminal uses **calendar-time viewport synchronization with rightmost candle pinning**:
- **Rightmost Candle Pinning**: The controller tracks the rightmost visible candle timestamp (`lastVisibleTime`, `lastVisibleEndTime`) and `rightMarginBars`. When switching timeframes, the rightmost visible candle is anchored at its exact position.
- **Zoom Ratio Preservation**: The exact `barSpacing` (candle pixel width) is captured and restored before setting series data, keeping the user's zoom ratio completely stable.
- **Vertical Price Range Preservation**: Visible price range `{ min, max }` is extracted via `getChartPriceRange()` and locked via `setChartPriceRange()`, preventing auto-scale jumps or price disorientation.
- **Timeframe Transition**: When switching timeframes (e.g. 4h to 30m or 1h):
  1. If the user is inspecting historical data (e.g. last year), the rightmost visible candle remains pinned in place at its historical timestamp without jumping to today.
  2. If the user is at the live edge (`rightBarIdx >= totalBars - 2 && rightMarginBars <= 20`), the chart locks to the live edge with right margin.
  3. Cooldown window (1500ms) and interaction state reset prevent backwards auto-scroll chaining.

---

## 7. Realtime Feed & Live Edge Isolation (`realtimeFeed.ts`)

Incoming live WebSocket ticks and 1s polling updates are isolated from historical charts via `isSeriesAtLiveEdge`:
- If the chart series ends at a historical date (e.g. several months or weeks ago), incoming live ticks **do not** append or mutate historical bars.
- Bid/ask price lines and badges continue updating in real-time, but the historical candle series remains pure with zero artificial "jump" candles.
- Once the user scrolls forward to the present day, live candle formation automatically resumes seamlessly.
