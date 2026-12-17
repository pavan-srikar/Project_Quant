# Watchlists & Symbol Search (`src/pages/trading/watchlist/` & `src/components/symbol-search/`)

This document details the symbol discovery, search query filtering, and custom watchlist persistence subsystems in Project Quant.

---

## 1. Directory Structure

```
src/
├── components/symbol-search/
│   ├── SymbolSearchModal.tsx       # Dialog coordinator with keyboard navigation & debounced Yahoo remote lookup
│   ├── SymbolSearchResultRow.tsx   # Result row with venue/exchange badge (BINANCE, YAHOO, ALPACA, MT5, PERP), price, 24h % & watchlist toggle
│   ├── CategoryFilterBar.tsx       # Category tabs (All, Crypto, Stocks / India, Forex, Watchlist)
│   ├── searchResults.ts            # Pure buildCombinedResults (crypto), buildMultiAssetResults (India/US/FX) & filterSearchResults
│   ├── useSymbolSearchResults.ts   # Hook wiring searchResults.ts, Binance 24h tickers & /api/multi-asset/search
│   └── types.ts                    # Search item interfaces and query contracts
├── pages/trading/watchlist/
│   ├── WatchlistPanel.tsx          # Master watchlist sidebar coordinator (stabilized callbacks, no ticks subscription)
│   ├── WatchlistTabBar.tsx         # Multi-tab switcher between Flagged, custom lists & All
│   ├── WatchlistSymbolRow.tsx      # Memoized row (`React.memo`) with per-symbol atomic tick selector, bid/ask, 24h % & quick-trade buttons
│   ├── WatchlistBurgerMenu.tsx     # Menu for creating, renaming, deleting lists
│   ├── WatchlistNameEditor.tsx     # Shared inline input for creating/renaming lists
│   ├── RibbonFlagIcon.tsx          # Red bookmark ribbon toggle icon
│   ├── useTickerChanges.ts         # 24h percentage change map (cache, WS/ticker events & 15s poll)
│   └── types.ts                    # Watchlist state types and row models
└── services/stores/
    ├── watchlistSlice.ts           # Zustand slice managing CRUD operations
    └── watchlistStorage.ts         # LocalStorage persistence adapter
```

---

## 2. 24h Ticker Change & Live Watchlist Prices (`useTickerChanges.ts`)

`useTickerChanges.ts` keeps 24h percentage changes (`change24h`) and Bid/Ask prices synchronized across watchlist rows:
- Initializes immediately from `getCachedTickers()` (`pq_binance_tickers_v2`, up to `1500` ranked Spot + Futures rows), subscribes to `onTickersUpdated`, and polls `getBinanceTickers()` every 15s (with `.catch()` and unmount cleanup).
- Seeds missing or stale (`> 15s`) ticks (`seedMissingTicks`) across both `row.symbol` and `row.binancePair` fallbacks, resolves smaller Spot/Futures coins via `getKnownPrice()` / `fetchSinglePrice()`, and fetches non-crypto watchlist quotes (Equities `.NS`/US, Indices, Forex) via `GET /api/multi-asset/quotes` (`60s` backend cache + `ws_hub` tick seeding).
- Indexes changes by `symbol`, `binancePair`, and `baseAsset` via a shared `buildChangeIndex()` helper.

---

## 3. Custom Watchlist Persistence (`watchlistSlice.ts` + Postgres)

Users can create multiple named watchlists (e.g., "Main", "Favorites", "DeFi"):
- **Authoritative Postgres Storage (Cross-Browser Sync)**: On boot, `hydrateAndBindWatchlistSync` runs one-time migration (`POST /api/persistence/migrate` — only importing local watchlists if the DB `watchlists` table is empty so new browsers cannot overwrite saved DB state), hydrates Zustand directly from `GET /api/persistence/state` (`hydrateWatchlists`), clears legacy `oc_user_watchlists` / `oc_user_watchlist` / `oc_active_watchlist_id` / `oc_flagged_symbols` browser copies, and binds all watchlist CRUD actions to persist atomically to Postgres via `PUT /api/persistence/watchlists` (`watchlists` and `workspace_state` tables). LocalStorage fallback persists only in `MODE === "test"` unit runs.
- Symbols can be added, removed, flagged (`flaggedSymbols` red ribbon toggle viewed under the `Flagged` tab), and dragged to reorder within a watchlist (inserting above the top-highlighted target row).
- **Inactive instruments stay visible** inside a user watchlist or the Flagged tab so they can still be inspected and removed; only the `All` catalog hides entries with `isActive === false`, and its badge counts visible rows.

---

## 4. Watchlist Tab Bar & Burger Menu (`WatchlistTabBar.tsx`, `WatchlistBurgerMenu.tsx`)

- **Tab Carousel (`WatchlistTabBar.tsx`)**: Horizontal tab switcher (`Flagged`, custom watchlists, `All`) with inverted vertical mouse-wheel scrolling (`scrollLeft -= deltaY`) and edge-fade cues on overflow.
- **Burger Menu (`WatchlistBurgerMenu.tsx`)**, anchored to the `relative` floating watchlist carousel pill in `WatchlistPanel.tsx`:
- **Flush Alignment**: Positioned `left-0 right-0 top-full mt-2` so the popover aligns cleanly with both edges of the pill bar and pairs block at any sidebar width.
- **Elevated Surface**: Uses a brighter `#222736` card surface with `#3a4256` border and subtle highlight ring so the open menu stands out over the `#131722` pairs list.
- **Layout**: Header with watchlist count badge, interactive watchlist rows (with right-aligned symbol counts and hover rename/delete controls), `+ Create New Watchlist` button/input, and a clickable `Flagged items` footer shortcut.

---

## 5. Search Result Pipeline (`searchResults.ts`)

`useSymbolSearchResults` delegates all list building to pure helpers so the behaviour is deterministic and unit-tested:

- **Build & dedupe (`buildCombinedResults`)**: registered/local **crypto** symbols come first, then Binance tickers; a ticker is dropped when its symbol is already loaded. Non-crypto catalog symbols (forex/futures/equities) are excluded so no phantom `EURUSDT` pair is fabricated. Local rows borrow the matching ticker's price/change and derive `baseAsset` by stripping a trailing `USD`/`USDT`. Each row carries `market` (`spot` or `futures`); futures rows keep the raw pair name (`AGTUSDT`) and show a `PERP` badge, spot rows use the USD alias (`BTCUSD`).
- **Remote multi-asset lookup gating (`resolveRemoteSearchQuery`)**: `useSymbolSearchResults` only queries `/api/multi-asset/search` (Yahoo/Alpaca/MT5) when `category` is `all`, `equities`, or `forex` (never on `crypto` or `watchlist`), with a 250ms debounce, loading indicator (`remoteLoading`), and a 60s client-side query cache. On the backend, multi-word queries that return no Yahoo results fall back to the first 3+ char token (helping tolerate typos like `"hdfc bacnk"`).
- **Filter (`filterSearchResults`)**: the `watchlist` category restricts results to the active list's symbols; `crypto` keeps rows whose `category` is `CRYPTO` (Binance rows default to it); `equities` keeps `EQUITIES` plus `^`-prefixed indices; `forex` keeps `FOREX`. Query matching normalizes spaces/slashes/hyphens/equals (so `usdinr` matches `USD/INR`, `hdfcbank` matches `HDFC BANK`) and supports multi-word tokens while preserving active-query remote Yahoo matches (`isRemote`). Under `all`, remote multi-asset matches reserve up to 30 slots so >80 crypto matches never crowd out stocks or forex; total output is capped at 80 rows.
- Selecting a futures row registers a `Symbol` with `market: "futures"`; the chart/repository then routes its candles and prices to `fapi.binance.com`.
- Adding an already-present symbol is a no-op in the store and no longer shows a misleading "Added" toast.
- Watchlist rows keep the last closing price & daily % change visible when an asset's market is closed, styled in muted Nord colors (`#8fbcbb` / `#a3be8c` green, `#bf616a` red) via `isMarketClosed` (`marketSession.ts`).
