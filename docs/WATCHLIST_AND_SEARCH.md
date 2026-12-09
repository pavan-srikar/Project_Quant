# Watchlists & Symbol Search (`src/pages/trading/watchlist/` & `src/components/symbol-search/`)

This document details the symbol discovery, search query filtering, and custom watchlist persistence subsystems in Project Quant.

---

## 1. Directory Structure

```
src/
├── components/symbol-search/
│   ├── SymbolSearchModal.tsx       # Dialog coordinator with keyboard navigation
│   ├── SymbolSearchResultRow.tsx   # Result row with BINANCE badge, price, 24h % & watchlist toggle
│   ├── CategoryFilterBar.tsx       # Category tabs (All, Crypto, Watchlist)
│   ├── searchResults.ts            # Pure build/dedupe/category/query filter (unit-tested)
│   ├── useSymbolSearchResults.ts   # Hook wiring searchResults.ts + Binance 24h ticker fetch on open
│   └── types.ts                    # Search item interfaces and query contracts
├── pages/trading/watchlist/
│   ├── WatchlistPanel.tsx          # Master watchlist sidebar coordinator & Add Symbol trigger
│   ├── WatchlistTabBar.tsx         # Multi-tab switcher between Flagged, custom lists & All
│   ├── WatchlistSymbolRow.tsx      # Draggable row showing ticker, bid/ask, 24h % & quick-trade buttons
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

## 2. 24h Ticker Change Tracking (`useTickerChanges.ts`)

`useTickerChanges.ts` keeps 24h percentage changes (`change24h`) synchronized across watchlist rows:
- Initializes immediately from `getCachedTickers()`, subscribes to `onTickersUpdated`, and polls `getBinanceTickers()` every 15s (with `.catch()` and unmount cleanup).
- Indexes changes by `symbol`, `binancePair`, and `baseAsset` via a shared `buildChangeMap()` helper.

---

## 3. Custom Watchlist Persistence (`watchlistSlice.ts`)

Users can create multiple named watchlists (e.g., "Main", "Favorites", "DeFi"):
- Data is saved in `localStorage` under `oc_user_watchlists` (plus `oc_active_watchlist_id` and `oc_flagged_symbols`; legacy `oc_user_watchlist` / `watchlist_favorites` keys are migrated on load).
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
- **Filter (`filterSearchResults`)**: the `watchlist` category restricts results to the active list's symbols; `crypto` keeps rows whose `category` is `CRYPTO` (Binance rows default to it); the query is trimmed, uppercased and matched against `symbol`, `baseAsset`, and `displayName`; the output is capped at 80 rows.
- Selecting a futures row registers a `Symbol` with `market: "futures"`; the chart/repository then routes its candles and prices to `fapi.binance.com`.
- Adding an already-present symbol is a no-op in the store and no longer shows a misleading "Added" toast.
