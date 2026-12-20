# Market Data & Query Layer (`src/services/queries/` & `src/services/market-data/`)

This document details the market data pipeline, caching mechanisms, WebSocket bridge, and data normalization implemented in Project Quant. Zero offline fake charts or simulated JSON fallbacks exist (removed permanently in Phase 4).

---

## 1. Directory Structure

```
src/services/
├── api/                        # FastAPI & WS clients (<300 lines each)
│   ├── backendClient.ts        # Core REST client for instruments, candles, paper & persistence
│   ├── instrumentMapper.ts     # Maps backend instrument DTOs (crypto, equities, forex, cfd) & session windows
│   ├── request.ts              # Fetch client intercepting HTTP 429 rate limits -> feedStatusStore
│   ├── backtestClient.ts       # Backtests, Monte Carlo, Efficient Frontier & AST scripts
│   ├── liveClient.ts           # USDⓈ-M Futures ingestion, credentials, Risk Guard & live orders
│   ├── multiAssetClient.ts     # Session clocks, Yahoo multi-asset search, Alpaca IEX/SIP & Windows MT5 Bridge
│   ├── apiWsClient.ts          # Multiplexed /ws/market client with coalescing & resync
│   ├── migrateLocalState.ts    # Idempotent one-time localStorage -> Postgres importer
│   ├── shortTtlCache.ts        # Short-TTL boot request deduplication
│   └── chart-templates.ts      # Chart layout template persistence helpers
├── market-data/                # Unified Market Data Subsystem (<280 lines each)
│   ├── index.ts                # Central barrel export
│   ├── types.ts                # Market data mode, query, and metadata interfaces
│   ├── binanceClient.ts        # Binance REST client: spot v3 + USDⓈ-M futures routing, mirror racing (errors explicitly on failure; zero fake fallback)
│   ├── candleRepository.ts     # Single Source of Truth for candles with contiguity checks
│   ├── binance.ts              # Barrel re-export for binance/* helpers
│   ├── bus.ts                  # Client UI toast/audio pub-sub bus
│   └── binance/                # Binance REST facade & ticker storage
│       ├── tickers.ts          # Fetches 24h ticker price change and volumes (spot + futures)
│       ├── priceStorage.ts     # LocalStorage cache for last known prices & 24h changes
│       └── symbolMapping.ts    # Market inference (spot/futures/equities/forex/cfd), pair aliases, search mapping
├── queries/                    # TanStack React Query hooks (<240 lines each)
│   ├── keys.ts                 # Deterministic query key factories
│   ├── market.ts               # useSymbols, useEconomicCalendar, useCandles (with alpacaFeedMode key), prefetchCandles
│   ├── trading.ts              # usePositions, useOrders, useFills, useClosedPositions, etc.
│   ├── accounts.ts             # useMyAccounts, stats, equity, ledger, payouts & metrics
│   ├── journal.ts              # useJournalEntries, create/update/delete journal mutations
│   ├── analytics.ts            # Performance analytics and win-rate queries
│   ├── features.ts             # Profiles, scaling, split, merge, useReplaySession, useDailyPnl
│   ├── aiTrader.ts             # AI trader toggle & status hooks
│   ├── competitions.ts         # Trading competition queries & mutations
│   ├── supportAndFirm.ts       # Support tickets & useFeatureFlags hooks
│   └── botAndNotifications.ts  # Bot activity logs, status & alert notifications
└── stores/                     # Zustand stores & tick buffers
    ├── feedStatusStore.ts      # Alpaca Live (IEX) vs SIP (15m Delay) mode, per-symbol delay metadata & HTTP 429 countdown state
    ├── useAuthStore.ts         # Auth session, JWT refresh scheduling & logout cleanup
    ├── useTradingStore.ts      # High-frequency ticks, candle updates, replay & account state
    ├── watchlistSlice.ts       # Watchlist tabs, symbol ordering, and bookmarks (Postgres-synced in live mode)
    ├── watchlistStorage.ts     # Test-mode fallback adapter (live mode persists to Postgres via /api/persistence/watchlists)
    └── useTickStore.ts         # RAF tick buffer maps, enqueueRafTick batcher & _pipDecimals helper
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
            │ (no offline JSON fallback — explicit error on failure)
            ▼
candleRepository.ts ──► priceStorage.ts (spot prices/24h cache) & seriesMap
            │
            ▼
useCandles (React Query) ──► Chart Data Pipeline
```

### Binance Multi-Cluster Mirror Racing
To guarantee sub-second (<500ms) chart loading when switching or opening new coins, `binanceClient.ts` races requests across official Binance endpoints (`api.binance.com`, `api1.binance.com`, `api2.binance.com`, `api3.binance.com`) using `Promise.any` paired with `AbortController` signals (2.5s timeout). Offline/unavailable hosts surface errors cleanly without fake simulated fallback data.

### Spot vs USDⓈ-M Futures Routing
- **Market inference**: `inferMarket(symbol)` treats a USDT-suffixed app symbol as `futures`; everything else is `spot`. Futures symbols keep the raw pair name (`AGTUSDT`), spot symbols keep the USD alias (`BTCUSD`).
- **Klines**: spot uses `/api/v3/klines` raced across the four spot hosts; futures uses `/fapi/v1/klines` on `fapi.binance.com`. The repository derives the market from the **app symbol**, never from the Binance pair — `BTCUSD` (spot) also maps to `BTCUSDT`, so inferring from the pair would misroute it.
- **Tickers**: `getBinanceTickers()` fetches spot and futures 24h lists with `Promise.allSettled`, maps spot pairs to USD aliases and futures pairs to their full names, tags each row with `market`, merges, and sorts by quote volume. One source failing still returns the other, keeping the failed venue's previous rows.
- **24h change index**: exact symbols win; the exchange pair and base asset are spot-only aliases and never overwrite another row's exact symbol. Without this, spot `BTCUSD` (pair `BTCUSDT`) and the futures `BTCUSDT` symbol clobber each other's change.
- **Prices**: `fetchSinglePrice` routes to `/api/v3/ticker/price` or `/fapi/v1/ticker/price` by inferred market.
- **Search**: futures rows carry `market: "futures"`, a `PERP` badge, and register a futures `Symbol` on selection. Non-crypto catalog symbols are excluded from the Binance-backed search.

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
- `staleTime: 30_000` & `gcTime: 90_000` (scoped strictly to `useCandles`): Historical candle windows stay warm across depth expansion and immediate switches while stale windows are reclaimed after 90s.
- **Leaf-Only Tick Subscriptions**: `TradingPage` and `useTradingPageData` never subscribe to `ticks` or `liveCandleUpdates`; live prices subscribe atomically inside leaf consumers (`ChartRealtimeBridge`, `ChartLegendHeader`, `PriceAxisCountdown`, `OrderPanel`, `DOMPanel`, `WatchlistSymbolRow`, and open dialogs).

---

## 5. Unified Candle Repository & Contiguity Invariant (`src/services/market-data/`)

The `CandleRepository` is the terminal's Single Source of Truth for candlestick series. It enforces strict invariants to prevent data corruption and charting anomalies:

1. **Request Deduplication**: `binanceClient.ts` maintains an in-flight promise map (`inflightRequests`) keyed by `${binancePair}:${timeframe}:${safeLimit}:${start}:${end}`. Concurrent calls collapse into a single fetch.
2. **Strict Contiguity Check (`areCandlesConnecting`)**: Two candle chunks are only stitched if the gap between them does not exceed 4 intervals or 4 calendar days (accounting for weekend forex closures). If disconnected, the repository replaces the current series with the requested chunk instead of creating Frankenstein charts.
3. **Monotonic Timestamps**: Any candle array loaded into memory is validated for strict monotonic order (`t[i] > t[i-1]`). Duplicate timestamps are merged or discarded.
4. **Targeted Historical Windows (`loadHistoricalWindow`)**: Fetches a centered window dynamically sized around the requested anchor timestamp.
5. **Bidirectional Range Fetching (`fetchOlder` & `fetchNewer`)**: Supports scrolling backward (`fetchOlder`) and forward (`fetchNewer`), with `loadLive` enforcing `nowSec - lastTime <= intervalSec * 3` before serving cached intraday live series.
6. **No Import-Time Network I/O**: Tests (`import.meta.env.MODE === "test"`) mock transport at the module boundary and never fire background prefetches at import time.
7. **Market-Safe Symbol Keys**: Repository keys are `${symbol}_${timeframe}`; futures symbols (`AGTUSDT`) and spot aliases (`BTCUSD`) never collide. Any new data path must derive spot/futures from the app symbol, not from `symbolToBinancePair()`.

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

---

## 8. Python Parquet Lake & Resampler (`backend/src/quant_engine/data/`)

Added in Architecture Upgrade **Phase 1** (offline Parquet historical storage & resampling; Phase 3+ routed `api.ts` & `ws.ts` to FastAPI/Postgres and Phase 4 retired `demoApi`):
- **Immutable Raw Partitions**: `data/candles/{venue}/{venue_symbol}/{tf}/YYYY-MM.parquet` written atomically via temp-file + `fsync` + `os.replace` from Binance Vision Spot monthly ZIPs (`GET` + `.CHECKSUM` SHA-256 verification; never `HEAD`; normalizes ms and 2025+ µs timestamps). `build_monthly_kline_urls`/`parse_kline_zip_bytes`/`download_month_archive`/`download_months_range` accept `interval` (all 8 app timeframes; default `1m`), and `load_candles` reads 1m partitions (resampled on read) or, when none exist, direct-interval partitions.
- **JSON Manifests & Survivorship Snapshots**: `data/manifests/data_manifest.json` (`venue`, `venue_symbol`, `interval`, `month`, `sha256`, `first_bar_ts`, `last_bar_ts`, `bar_count`, `gap_count`, `status`) and `data/manifests/universe_snapshots.json`.
- **Causal Spike Cleaner & Cache**: `clean_spikes()` in `cleaner.py` uses a strictly trailing rolling median (`shift(1)`) and caches cleaned `1m` files under `data/cleaned/{cleaner_version}/{venue}/{venue_symbol}/1m/YYYY-MM.parquet` invalidated by source `.sha256` sidecars.
- **Polars Reader & Resampler**: `scan_monthly_parquets()` + `merge_archive_and_tail()` (archive wins on exact month-boundary overlap) + `resample_candles()` via `group_by_dynamic` across `1m..1w` (`1w` aligned strictly to Monday `00:00 UTC` via `start_by="monday"`).
- **CLI**: `uv run --project backend quant download` and `uv run --project backend quant query`. The same Binance Vision download also runs in-app from the Backtester's **Download Data** dialog (`POST /api/data/download` → background `DownloadJobRegistry` thread in `api/data_download_jobs.py`, per-month `ready|skipped|failed` states polled via `GET /api/data/download/{job_id}`, max 24 months, current month rejected, manifests + universe snapshots + Postgres `data_manifest` updated on completion).
- **Local-Only Backtests**: `POST /api/backtests` pre-flights manifest coverage (`routes_backtests.py`, 409 `NO_LOCAL_DATA` + `missing_months` using the same 1m-else-direct-tf rule as `load_candles`); `worker/job_runner.py` raises when local candles are empty and never calls `fetch_rest_candles`, and `worker/research_runner.py` disables research REST fallback (`allow_rest = False`). `GET /api/data/coverage?symbol=` returns ready months per interval for the UI coverage banner.

---

## 9. Phase 3–8 Postgres, Fenced Worker, FastAPI Gateway, Futures, Multi-Asset Data & MCP

Added across Architecture Upgrade **Phases 3–8**:
- **Postgres 16 & Alembic (`database/`, `backend/src/quant_engine/db/`)**: `database/docker-compose.yml` runs `postgres:16-alpine` on `127.0.0.1:5433` (configurable via `POSTGRES_PORT` / `QUANT_DATABASE_URL`); Alembic migrations (`0001_phase3_core_schema` → `0002_phase5_research_jobs` → `0003_phase6_futures_risk_live`) create `instruments`, `data_manifest`, `universe_snapshots`, `accounts`, `broker_credentials`, `orders`, `fills`, `positions`, `ledger_entries`, `watchlists`, `workspace_state`, `chart_drawings`, `chart_templates`, `python_scripts`, `backtest_runs`, `risk_guard_configs`, and `live_order_reconciliations`.
- **USDⓈ-M Futures & Multi-Asset Parquet Lake (`quant_engine/data/`)**: Phase 6 ingests `/fapi/v1/fundingRate`, `/fapi/v1/markPriceKlines`, `/fapi/v1/premiumIndexKlines`, and tiered `brackets.json` atomically under `data/futures/um/{venue_symbol}/`. Phase 7/7b adds `calendars.py` (`America/New_York` NYSE 09:30–16:00 ET + holidays, Forex 17:00 ET Sun–Fri, `252/260/365` annualization), `corporate_actions.py` (deterministic split & dividend adjustment under `data/corporate_actions/`), `alpaca_data.py` (`IEX` free vs `SIP (15m Delay)` via `allow_delayed_sip` clamping `end <= now - 16m`, or paid `SIP`, using env keys or Fernet-encrypted Postgres `broker_credentials`), `yahoo_data.py` + `yahoo_auth.py` + `yahoo_cleaner.py` (key-free Indian stocks `.NS`/`.BO`, US stocks, indices & FX fallback using cached `fc.yahoo.com` cookie + `/v1/test/getcrumb` session auth with 1× refresh retry and 0-volume close-print cleanup), `mt5` Parquet/bridge bars (Forex MT5-first → Yahoo `=X` fallback), `research/mixed_alignment.py` (DuckDB `intersection` & causal `calendar_ffill`), and structured `RateLimitExceededError` (`HTTP 429` `Retry-After` / `X-RateLimit-Reset` countdowns surfaced via `useFeedStatusStore`). Phase 8 adds key-free Yahoo 429 failover: `sina_fx.py` (Sina FX quotes/daily/minute bars for `=X` pairs, no volume), `nse_india.py` (NSE `.NS` quotes, `chart-databyindex` intraday & `historical/cm/equity` daily with cookie refresh), `nse_bhavcopy.py` (`sec_bhavdata_full` daily CSV from `nsearchives.nseindia.com`, ≤30 days, used when the NSE API is blocked) and `groww_quote.py` (Groww live quote for `.NS`), selected by `api/yahoo_failover.py` behind a cooldown gate. Yahoo historical windows now drop any bar stamped after `period2` (Yahoo appends a 0-volume live-quote bar even for past chunks) and `cleanup_yahoo_bars` never folds a 0-volume close print across days, so chunked history paging can't create fake wicks; demerger-style price gaps (e.g. `VEDL.NS` 2026-04-30) are adjusted via `data/corporate_actions/<SYMBOL>.json` splits.
- **FastAPI Gateway (`backend/src/api/`)**: Binds strictly to `127.0.0.1:8000` (CORS default `http://localhost:5173`), serving `/api/health`, `/api/instruments` (including `/api/instruments/register` multi-asset resolution), `/api/market/candles` (in-memory Parquet + bidirectional pre-Parquet left backfill & post-Parquet live tail REST merge + corporate-action adjustment on equities + MT5/Alpaca/Yahoo/Binance REST routing with `alpaca_feed` query/body selector), `/api/market/search`, `/api/backtests`, `/api/research/*`, `/api/scripts/*`, `/api/futures/*`, `/api/live/*`, `/api/multi-asset/*` (including `/api/multi-asset/search` via Yahoo with a 60s in-memory TTL cache), `/api/data/*` (`/api/data/coverage`, `/api/data/download`, `/api/data/download/{job_id}`), `/api/persistence/*`, `/ws/market`, and the loopback-only MCP endpoint (`POST /mcp`, JSON-RPC Streamable HTTP; read-only tools for instruments, candles, quotes, paper accounts/positions/orders, and backtests).
- **Fenced Worker Supervisor (`backend/src/worker/`)**: Claims `backtest_runs` atomically via `FOR UPDATE SKIP LOCKED` with a UUID `lease_token`, runs strategies in sanitized child subprocesses without DB/broker secrets, renews heartbeats conditionally on `lease_token`, and kills child processes on `cancel_requested` or `run_timeout`.
- **Frontend API Mode (`src/services/api.ts`, `ws.ts`, `api/backendClient.ts`, `api/backtestClient.ts`, `api/liveClient.ts`, `api/migrateLocalState.ts`, `api/apiWsClient.ts`)**: Phase 4 removes all offline demo/fake data permanently (`api.ts` and `ws.ts` route strictly to FastAPI/Postgres `PaperBroker`). Maps `/api/instruments` into `SymbolSchema` (`stepSize`, `minNotional`, `venue`, `instrumentId`) while preserving `BTCUSD` display names, runs idempotent one-time migration via `POST /api/persistence/migrate` (which never overwrites non-empty DB watchlists) plus authoritative cross-browser watchlist hydration/sync via `GET /api/persistence/state` and `PUT /api/persistence/watchlists` (`routes_persistence.py` + `persistence_helpers.py`), clearing legacy `localStorage` watchlist copies in live mode while leaving Pine scripts/journal/device prefs local. Executes Spot v1 `MARKET` orders through `/api/paper/*`, submits/polls/cancels vetted & AST-validated Python backtests/research via `/api/scripts`, `/api/backtests`, `/api/research/*`, and exposes `/api/futures/*` & `/api/live/*` via `liveClient.ts`.
