# UI Layout, Styling & Terminal Panels

This document covers the UI hierarchy, layout coordinator, responsive adaptations, modular toolbar, rail systems, and CSS architecture of Project Quant.

---

## 1. Directory Structure

```
src/
├── pages/
│   ├── trading-page/                 # Master page layout coordinator (<280 lines each)
│   │   ├── TradingPage.tsx           # Assembles header, main center view, and right sidebar
│   │   ├── LeftSidebar.tsx           # Full-height left rail: Live Chart, Download Data, Backtester icon buttons
│   │   ├── useWorkspaceMode.ts       # chart | data | backtest workspace mode, persisted in localStorage "workspaceMode"
│   │   ├── TradingPageHeader.tsx     # Brand header wrapper, MarketClosedBanner & FeedStatusBanner (HTTP 429 countdown + delay pill)
│   │   ├── TradingMainArea.tsx       # Center area hosting tool rail, chart, bottom indicators
│   │   ├── TradingCenterView.tsx     # Main chart canvas and bottom indicator splitters
│   │   ├── TradingRightPanel.tsx     # Right sidebar switching: Watchlist / Order / DOM
│   │   ├── TradingDialogContainer.tsx# Wrapper mounting symbol search, confirm & modify dialogs
│   │   ├── MobileTradingSection.tsx  # Responsive mobile account bar & trading panel launcher
│   │   ├── useTradingPageData.ts     # Aggregates account, positions, orders, ticks & PnL queries
│   │   ├── useTradingActions.ts      # Order confirmation, one-click & quick-order handlers
│   │   ├── useTradingChartControls.ts# Active indicators, drawings & plugin toggles
│   │   ├── useTradingLayoutResize.ts # Splitter dragging and panel width resize hooks
│   │   ├── useTradingShortcuts.ts    # Type-to-search keyboard shortcut for opening symbol search
│   │   ├── useChartViewportController.ts # Coordinates calendar-time & zoom across switches
│   │   └── types.ts                  # Shared trading page action and layout types
│   └── trading/
│       ├── chart-toolbar/            # Top horizontal chart toolbar (<275 lines each)
│       │   ├── ChartToolbar.tsx      # Main toolbar bar container
│       │   ├── SymbolAndChartTypeCapsule.tsx # Unified enlarged symbol badge & chart type selector
│       │   ├── TimeframeSelector.tsx # 1m, 5m, 15m, 1h, 4h, 1d, 1w quick buttons
│       │   ├── chartTypeOptions.tsx  # Candles vs Footprint vs Liquidation Heatmap options & FootprintIcon
│       │   ├── ChartTypeSettingsModal.tsx # Dedicated modal for Footprint & Heatmap settings
│       │   ├── HeatmapSettingsTab.tsx # Heatmap intensity, band height, and colormap options
│       │   ├── DrawingToolsDropdown.tsx # Quick drawing tools dropdown menu
│       │   ├── ToolButton.tsx        # Reusable compact toolbar icon/action button
│       │   ├── IndicatorMenu.tsx     # Indicator dropdown with search, ♥ Favorites, Active & {/} Pine
│       │   ├── IndicatorMenuRow.tsx  # Indicator menu item with heart favorite toggle
│       │   ├── PineScriptEditorModal.tsx # Universal indicator Pine Script editor & test runner
│       │   ├── PineEditorSubparts.tsx # Line-numbered editor, cursor bar & worker console
│       │   ├── PluginsDropdown.tsx   # Toggles crosshair, session, session-breaks, bands, tooltip, delta-tooltip
│       │   ├── RightPanelSelector.tsx# Switches right sidebar (Watchlist, Order, DOM)
│       │   ├── AlpacaFeedSwitch.tsx  # Live (IEX) vs SIP (15m Delay) toggle & delay pill for US equities
│       │   └── types.ts              # Shared toolbar symbol & option types
│       ├── drawing-rail/             # Left vertical tool rail (<200 lines each)
│       │   ├── DrawingToolRail.tsx   # Primary tool rail with active indicators & magnets
│       │   ├── CompactRail.tsx       # Compact rail variant for narrower screens
│       │   ├── ReorganizePanel.tsx   # Modal for drag-and-drop tool reordering
│       │   ├── useRailReorder.ts     # Hook managing favorite tool order in localStorage
│       │   └── types.ts              # Rail tool & reorder types
│       ├── drawing-overlay/          # Floating drawing toolbars & dialogs
│       │   ├── DrawingFloatingToolbar.tsx # Floating quick-action bar (color, width, delete)
│       │   ├── DrawingSettingsDialog.tsx # Full coordinates and style editor dialog (settings/ subfolder)
│       │   ├── DrawingContextMenu.tsx # Context menu (clone, lock, hide, delete)
│       │   └── types.ts              # Overlay & callback types
│       ├── chart-settings/           # Canvas settings modal (<200 lines each)
│       │   ├── ChartSettingsDialog.tsx # Modal container coordinating settings tabs
│       │   ├── form-controls.tsx     # Shared switch / toggle / colour rows
│       │   ├── tabs/AppearanceTab.tsx # Background color, grid lines, watermark, countdown
│       │   ├── tabs/ColorsTab.tsx    # Bullish/bearish candle bodies, wicks, and borders
│       │   ├── tabs/TradingTab.tsx   # Toggle positions, order lines, and execution arrows
│       │   ├── tabs/EventsTab.tsx    # Session break lines and economic news markers
│       │   └── types.tsx             # Chart settings types
│       ├── chart-templates/          # Layout & indicator template persistence
│       │   ├── ChartTemplatesMenu.tsx# Dropdown menu to save/apply templates
│       │   ├── TemplateList.tsx      # Saved templates list with delete actions
│       │   ├── templateSerializer.ts # JSON serializer for indicators and chart options
│       │   ├── useChartTemplates.ts  # Template save/apply hook
│       │   └── types.ts              # Template types
│       └── bottom-panel/             # Bottom tabbed tray (<270 lines each)
│           ├── BottomPanel.tsx       # Tray coordinator with minimize/maximize toggles
│           ├── BottomPanelTabBar.tsx # Radix Tabs bar with badge counters (Positions, Orders, Trade History, etc.)
│           ├── TradeHistoryTable.tsx # Historical ledger of closed trades and fees
│           └── types.ts              # Bottom tab types (Orders/Positions tables live at trading/OrdersTable.tsx, PositionsTable.tsx)
│       └── data-manager/             # Full-screen Download Data workspace (<300 lines each)
│           ├── DataManagerView.tsx   # Page header, 2-card Download/Upload grid, and inventory table
│           ├── DownloadBox.tsx       # Searchable Binance/Yahoo/Alpaca/Dukascopy download card
│           ├── downloadSources.ts    # Source metadata, supported intervals, depth hints & search option types
│           ├── useDownloadJob.ts     # Download job start/poll/cancel hook with toast feedback
│           ├── UploadBox.tsx         # Two-step CSV/TSV/Parquet/ZIP upload dropzone + UTC preview
│           ├── UploadMappingForm.tsx # Column mapping, TZ (incl. HistData UTC-5), calendar & split-adj controls
│           ├── DataInventoryTable.tsx# Searchable, filterable DB library keyed by venue+symbol with fixed columns, DD-MM-YYYY dates, Preview & 2-click Delete
│           ├── DataPreviewDialog.tsx # Standalone local-Parquet preview: YYYY Mon D header range, fixed OHLCV row, bottom-left metadata badges & TF selector
│           ├── usePreviewChart.ts    # React wrapper for preview state & live Chart Settings option sync (skips redundant volume redraws)
│           ├── previewChartController.ts # Imperative preview lifecycle: bidirectional scroll loading, wheel price-zoom/clamp & TF anchor framing
│           ├── previewChartSetup.ts  # Chart/series factory, non-timeScale option sync, viewport anchor capture/frame & edge-only last-price line
│           └── previewFormatters.ts  # Candle merge (prependedCount), FX/crypto price precision, volume & UTC formatters (YYYY Mon D, DD-MM-YYYY)
│       └── backtester/               # Strategy Backtester, Monte Carlo, Frontier, Risk & Multi-Asset UI (<300 lines each)
│           ├── BacktesterView.tsx    # Full-screen backtest workspace: symbol picker & Download Data jump button
│           ├── BacktesterPanel.tsx   # Main Backtester, Frontier, Futures & Multi-Asset coordinator
│           ├── CoverageBar.tsx       # Local-data coverage banner (ready vs missing months for the selected window)
│           ├── DownloadProgress.tsx  # Per-month download status chips for an active job (shared with data-manager)
│           ├── StrategyRunForm.tsx   # Compact backtest launch controls card
│           ├── BacktestResultsView.tsx # Equity/drawdown SVGs, fills table & Monte Carlo section
│           ├── MonteCarloView.tsx    # Trade reshuffle, block bootstrap & slippage fan/table UI
│           ├── PortfolioFrontierPanel.tsx # Mixed-calendar Efficient Frontier curve & weights
│           ├── PythonScriptModal.tsx # AST-validated Python strategy editor modal
│           ├── LiveRiskOpsTab.tsx    # USDⓈ-M Futures prerequisites, credentials, Risk Guard & Kill-All UI
│           ├── MultiAssetBridgeTab.tsx # NY/FX session clock, Alpaca IEX/SIP & Windows MT5 controls
│           └── types.ts              # Overlay & callback types
├── components/
│   ├── ui/                           # Shared primitives — reuse these first (see docs/DESIGN_SYSTEM.md)
│   │   ├── button.tsx                # Button with variants (default, destructive, outline, secondary, ghost, link, buy, sell, success, warning) & loading
│   │   ├── card.tsx                  # Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter
│   │   ├── tooltip.tsx               # Tooltip, TooltipTrigger, TooltipContent, TooltipProvider
│   │   ├── dialog.tsx                # Radix Dialog shell (overlay, focus trap, Escape, close X)
│   │   ├── dropdown-menu.tsx         # Radix DropdownMenu parts
│   │   ├── select.tsx                # Radix Select (compact trigger, portal content)
│   │   ├── table.tsx                 # Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableFooter, TableCaption
│   │   ├── tabs.tsx                  # Radix Tabs (role=tab triggers)
│   │   ├── badge.tsx                 # Badge + badgeVariants (default/secondary/outline/destructive/success/buy/sell/warning)
│   │   ├── input.tsx                 # Compact form input
│   │   ├── popover.tsx               # Radix Popover (anchored flyout)
│   │   ├── icon-button.tsx           # IconButton (ghost/outline/secondary/destructive, active state)
│   │   ├── toolbar.tsx               # Toolbar, ToolbarGroup, ToolbarSeparator
│   │   ├── panel-header.tsx          # PanelHeader (title + actions row)
│   │   ├── empty-state.tsx           # EmptyState (centered muted message)
│   │   ├── sonner.tsx                # Sonner Toaster wrapper (mounted in main.tsx)
│   │   └── label.tsx                 # Accessible form label
│   ├── color-picker/                 # TradingView-style color picker system
│   │   ├── ColorPicker.tsx           # Palette swatch button with inline & flyout popovers
│   │   ├── ColorPickerContext.tsx    # Context managing flyout positioning & active target
│   │   └── RgbPickerPanel.tsx        # 2D saturation/brightness spectrum, Hue & Opacity sliders
│   ├── indicator-settings/           # Universal indicator & Pine input/style settings modal
│   │   ├── IndicatorSettingsModal.tsx# Modal coordinator with live preview & revert
│   │   ├── IndicatorInputsTab.tsx    # Numeric steppers & Pine inputs delegator
│   │   ├── PineScriptInputsSection.tsx # Inline-grouped Pine inputs, colors & steppers
│   │   ├── IndicatorStyleTab.tsx     # Color pickers, line widths & Pine plot styles
│   │   ├── PineScriptStyleSection.tsx# Plot styles, precision & status line toggles
│   │   ├── IndicatorVisibilityTab.tsx# Timeframe visibility toggles
│   │   ├── EmaSlotsSection.tsx       # Multi-EMA 5-slot manager
│   │   ├── NumberStepper.tsx         # Decrement/increment numeric input
│   │   ├── ColorPickerOverlay.tsx    # Desktop/mobile RGB color flyout
│   │   └── types.ts                  # Settings modal types
│   └── mobile-trading/               # Dedicated mobile trading drawer (<200 lines each)
│       ├── MobileTradingPanel.tsx    # Horizontal swipe tabbed drawer (Order / Positions / Alerts)
│       ├── MobileOrderTab.tsx        # Compact touch-friendly order form
│       ├── MobilePositionsTab.tsx    # Card-based active position list
│       ├── MobileSymbolSelector.tsx  # Compact symbol dropdown with price badge
│       ├── MobileAccountBar.tsx      # Account equity, margin, and unrealized PnL summary
│       └── types.ts                  # Mobile tab & position contracts
└── styles/
    ├── global.css                    # Tailwind directives & base styles
    ├── theme.css                     # CSS variables for light/dark color tokens
    └── components.css                # Custom scrollbars, dialog backdrops & animations
```

---

## 2. Layout Structure & Resizing (`src/pages/trading-page/`)

The terminal utilizes a full-height left workspace rail beside a column holding the top toolbar and the two-column workspace (chart+right panel):
1. **Workspace Rail (`LeftSidebar.tsx`, `useWorkspaceMode.ts`)**: 44px full-height rail rendered at page level in `TradingPage` (so it extends to the very top alongside the toolbar) with three square icon buttons — Live Chart (candlestick), Download Data (download arrow), then Backtester (flask). Clicking sets `workspaceMode` (`chart` | `data` | `backtest`, persisted in `localStorage`, active icon highlighted). In `data` mode `DataManagerView` fills the workspace (multi-source downloads, CSV/Parquet/ZIP uploads, searchable local inventory). In `backtest` mode `BacktesterView` fills the workspace (local-data-only backtests). Click the candlestick icon to return.
2. **Top Toolbar**: `ChartToolbar` strip (`px-3 py-1.5`, horizontal scroll on mobile, wrap on desktop); `ChartPanel` fills remaining height or splits with `BottomIndicatorsPanel` via the draggable horizontal splitter (`useTradingLayoutResize.ts`, persisted in `localStorage`).
   - `BottomPanel`: Tabbed tray (Indicators, Positions, Orders, Trade History) with minimize toggle. Backtester is no longer a bottom tab — it lives in the left workspace rail.
3. **Drawing Rail**: Floating tools overlay inside the chart (48px default, 36px compact).
4. **Right Sidebar**:
   - Resizable width ($260\text{px}$ up to `Math.min(750, window.innerWidth - 350)`), draggable divider with unmount cleanup.
   - Hosts `WatchlistPanel`, `OrderPanel`, or `DOMPanel`.

### Persisted Splitter & Sidebar Sizes
- `bottomPanelHeight` is accepted only in `[100, 600]` (default 220) and `rightPanelWidth` only in `[250, 800]` (default 320); invalid stored values fall back to defaults.
- Drag deltas clamp the bottom panel to `[100, 600]` and the right panel to `[260, min(750, innerWidth - 350)]`; values persist on mouse/touch release.

### Global Type-to-Search Shortcut (`useTradingShortcuts.ts`)
- Any alphanumeric key outside `INPUT`/`TEXTAREA`/`contentEditable` opens symbol search seeded with that character; `/` opens it blank.
- Ctrl/Meta/Alt combinations are ignored.

### Market Status Banner & Feed Alerts (`MarketClosedBanner.tsx`, `FeedStatusBanner.tsx`)
- Crypto symbols never show the closed banner; equities use `tradingHoursStart`/`tradingHoursEnd` + `sessionTimezone` (NSE `.NS`/`.BO` `09:15–15:30 Asia/Kolkata` and US equities `09:30–16:00 America/New_York`), and forex falls back to the default Sun 22:00 → Fri 22:00 UTC week.
- A recent tick (< 3 min) hides the closed banner; an empty tick store gets a 10 s startup holdoff before schedule logic kicks in.
- The next-open scan (up to 7 days minute-by-minute) is memoised to once per minute and reuses a cached `Intl.DateTimeFormat` per timezone — it must not rerun on every 1 s countdown tick.
- `FeedStatusBanner.tsx` renders a live-ticking red alert banner on HTTP `429` (`resets in Xh Ym Zs`) from Alpaca or Yahoo, plus an amber delay/depth banner (`Data delayed by X min` / Yahoo interval depth limits).

### Combined Symbol & Chart Visualization Capsule (`SymbolAndChartTypeCapsule.tsx`)
Inspired by TradingView's compact header layout, the symbol search trigger and the chart type visualization selector are unified into a single rounded pill:
- **Left Capsule Section**: Current symbol trigger (e.g. `BTCUSDT`), opens the symbol search modal (`onOpenSymbolSearch`) or fallback inline dropdown.
- **Inner Separator**: Subtle vertical divider (`h-4 w-px bg-border mx-1`).
- **Right Capsule Section**: Icon button displaying the active visualization mode (`CandlestickChart`, `FootprintIcon`, or `Flame`) with a subtle down chevron. Clicking opens the visualization dropdown.
- **Clean Dropdown Menu**: Individual gear settings buttons next to options are removed. Each option displays its icon, title, description, and an active checkmark. Clicking any row selects the mode and closes the dropdown immediately.
- **Dedicated Settings Gear**: A quick settings gear button sits right after the capsule, immediately before the timeframe selector, opening the `ChartTypeSettingsModal` for configuring Footprint and Liquidation Heatmap parameters.

### Chart Visualization Icons (`chartTypeOptions.tsx`, `SymbolAndChartTypeCapsule.tsx`)
The toolbar uses professional TradingView/CoinGlass-aligned vector iconography:
- **Candles**: `CandlestickChart` from `lucide-react` representing standard Japanese candlesticks.
- **Footprint**: `FootprintIcon` custom SVG depicting split Bid × Ask order flow volume cluster ladders with wicks.
- **Liquidation Heatmap**: `Flame` from `lucide-react` representing high-leverage liquidation pools.
- **Controls & Modals**: `Settings` and `X` from `lucide-react` for modal triggers and actions.

---

## 2b. Shared UI Primitives & Reuse Policy

See [`docs/DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) for the canonical primitive inventory — `Button`, `IconButton`, `Card`, `Tooltip`, `Dialog`, `DropdownMenu`, `Select`, `Table`, `Tabs`, `Badge`, `Input`, `Label`, `Popover`, `Toaster` (sonner), `Toolbar`, `PanelHeader`, `EmptyState` — plus the design-token table, the reuse decision flow, and the rules for adding new primitives. Any UI change must reuse existing primitives rather than hand-rolling a button, card, tooltip, modal shell, or icon set.

---

## 3. Color System, Theme Tokens & CSS (`src/styles/`)

`src/styles/global.css` imports `theme.css` and `components.css` alongside Tailwind layers. `components.css` provides custom scrollbars, `.safe-area-bottom`, `.no-scrollbar`, mobile body/table density at `max-width: 768px`, and touch-target rules (`44px` tap targets + `16px` inputs to stop iOS zoom) scoped to `@media (pointer: coarse)` so narrow desktop windows keep compact 28px controls.

Project Quant implements HSL CSS custom properties in `src/styles/theme.css`:

| Token Group | CSS Variables | Purpose |
| :--- | :--- | :--- |
| **Surfaces & Ink** | `--background`, `--foreground`, `--panel`, `--card`, `--panel-header`, `--secondary`, `--muted`, `--surface-hover` | Page canvas, chrome/sidebar/toolbar (`--panel`), headers, cards, row hover |
| **Borders & Focus** | `--border`, `--border-subtle`, `--input`, `--ring`, `--radius`, `--glow` | Panel borders, low-contrast dividers, form outlines & focus rings |
| **Brand & Accent** | `--primary`, `--accent`, `--accent-soft` | Active controls, primary buttons, armed/soft-primary surfaces |
| **Trading Semantics** | `--buy`, `--sell`, `--success`, `--destructive`, `--warning` | Bullish/bearish actions, positive/negative PnL & alerts |
| **Elevation** | `--shadow-panel`, `--shadow-glow` | Floating surfaces (dialogs, menus, popovers) & armed glow |

Type scale (`text-2xs` 10 → `text-3xl` 26), control heights (28/32/36), fonts (Geist Variable / JetBrains Mono Variable, imported in `src/main.tsx` via `@fontsource-variable/*`), and the forbidden-class guard live in `docs/DESIGN_SYSTEM.md` §3.

---

## 4. Mobile & Touch Adaptations (`src/components/mobile-trading/`)

For viewports under `768px`:
- Desktop sidebars (OrderPanel, Watchlist) automatically collapse into the background.
- `MobileTradingPanel.tsx` mounts in a bottom sheet with horizontal swipe tabs (`Order`, `Positions`, `Alerts`).
- Hit detection radiuses in `touch.ts` are scaled by $2\times$ (`TOUCH_HIT_SCALE`) for reliable finger interaction.
- Long-press ($500\text{ms}$) opens drawing settings without requiring double-tap.
