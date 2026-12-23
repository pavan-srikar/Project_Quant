# UI Layout, Styling & Terminal Panels

This document covers the UI hierarchy, layout coordinator, responsive adaptations, modular toolbar, rail systems, and CSS architecture of Project Quant.

---

## 1. Directory Structure

```
src/
├── pages/
│   ├── trading-page/                 # Master page layout coordinator (<280 lines each)
│   │   ├── TradingPage.tsx           # Assembles header, main center view, and right sidebar
│   │   ├── LeftSidebar.tsx           # Full-height left rail with the Live Chart + Backtester icon buttons
│   │   ├── useWorkspaceMode.ts       # chart | backtest workspace mode, persisted in localStorage "workspaceMode"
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
│       │   ├── RailButton.tsx        # Interactive button with hover tooltip and active dot
│       │   ├── ReorganizePanel.tsx   # Modal for drag-and-drop tool reordering
│       │   └── useRailReorder.ts     # Hook managing favorite tool order in localStorage
│       ├── drawing-overlay/          # Floating drawing toolbars & dialogs
│       │   ├── DrawingToolsOverlay.tsx # Container mounting floating toolbars over drawings
│       │   ├── DrawingFloatingToolbar.tsx # Floating quick-action bar (color, width, delete)
│       │   ├── DrawingSettingsDialog.tsx # Full coordinates and style editor dialog
│       │   └── DrawingContextMenu.tsx # Context menu (clone, lock, hide, delete)
│       ├── chart-settings/           # Canvas settings modal (<200 lines each)
│       │   ├── ChartSettingsDialog.tsx # Modal container coordinating settings tabs
│       │   ├── tabs/AppearanceTab.tsx # Background color, grid lines, watermark, countdown
│       │   ├── tabs/ColorsTab.tsx    # Bullish/bearish candle bodies, wicks, and borders
│       │   ├── tabs/ScalesTab.tsx    # Auto, normal, log, percent price scale modes
│       │   ├── tabs/TradingTab.tsx   # Toggle positions, order lines, and execution arrows
│       │   └── tabs/EventsTab.tsx    # Session break lines and economic news markers
│       ├── chart-templates/          # Layout & indicator template persistence
│       │   ├── ChartTemplatesMenu.tsx# Dropdown menu to save/apply templates
│       │   ├── TemplateList.tsx      # Saved templates list with delete actions
│       │   └── templateSerializer.ts # JSON serializer for indicators and chart options
│       └── bottom-panel/             # Bottom tabbed tray (<270 lines each)
│           ├── BottomPanel.tsx       # Tray coordinator with minimize/maximize toggles
│           ├── BottomPanelTabBar.tsx # Tab bar with badge counters (Positions, Orders, Trade History, etc.)
│           ├── OrdersTab.tsx         # Active working orders table with cancel buttons
│           ├── PositionsTab.tsx      # Open positions table with live PnL & TP/SL inputs
│           └── TradeHistoryTable.tsx # Historical ledger of closed trades and fees
│       └── backtester/               # Strategy Backtester, Monte Carlo, Frontier, Risk & Multi-Asset UI (<300 lines each)
│           ├── BacktesterView.tsx    # Full-screen backtest workspace (replaces live chart): symbol picker, Download Data, Live Chart exit
│           ├── BacktesterPanel.tsx   # Main Backtester, Frontier, Futures & Multi-Asset coordinator
│           ├── CoverageBar.tsx       # Local-data coverage banner (ready vs missing months for the selected window)
│           ├── DownloadDataDialog.tsx # Binance Vision crypto download modal (symbol/interval/month range, force, polling)
│           ├── DownloadProgress.tsx  # Per-month download status chips for an active job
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
│   │   ├── label.tsx                 # Accessible form label
│   │   └── separator.tsx             # Divider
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
1. **Workspace Rail (`LeftSidebar.tsx`, `useWorkspaceMode.ts`)**: 44px full-height rail rendered at page level in `TradingPage` (so it extends to the very top alongside the toolbar) with two square icon buttons — Live Chart (candlestick) then Backtester (flask). Clicking sets `workspaceMode` (`chart` | `backtest`, persisted in `localStorage`, active icon highlighted). In `backtest` mode the live header, chart, bottom panel and right sidebar unmount and `BacktesterView` fills the workspace (local-data-only backtests). Click the candlestick icon to return.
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
- **Inner Separator**: Subtle vertical divider (`w-px h-3.5 bg-[#2a2e39]`).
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

See [`docs/DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) for the canonical primitive inventory (Button, Card, Tooltip), the design-token table, the reuse decision flow, and the rules for adding new primitives. Any UI change must reuse existing primitives rather than hand-rolling a button, card, tooltip, modal shell, or icon set. Known gaps (no primitive yet): Input, Select, Modal/Dialog, Badge, Table.

---

## 3. Color System, Theme Tokens & CSS (`src/styles/`)

`src/styles/global.css` imports `theme.css` and `components.css` alongside Tailwind layers. `components.css` provides custom scrollbars, `.safe-area-bottom`, `.no-scrollbar`, and mobile touch-target rules (`max-width: 768px`).

Project Quant implements HSL CSS custom properties in `src/styles/theme.css`:

| Token Group | CSS Variables | Purpose |
| :--- | :--- | :--- |
| **Surfaces & Ink** | `--background`, `--foreground`, `--card`, `--secondary`, `--muted`, `--panel-header` | Page canvas, headers, sidebars, cards & panels |
| **Borders & Focus** | `--border`, `--input`, `--ring`, `--radius`, `--glow` | Panel borders, form outlines & focus rings |
| **Brand & Accent** | `--primary`, `--accent` | Active controls, primary buttons & highlights |
| **Trading Semantics** | `--buy`, `--sell`, `--success`, `--destructive`, `--warning` | Bullish/bearish actions, positive/negative PnL & alerts |

---

## 4. Mobile & Touch Adaptations (`src/components/mobile-trading/`)

For viewports under `768px`:
- Desktop sidebars (OrderPanel, Watchlist) automatically collapse into the background.
- `MobileTradingPanel.tsx` mounts in a bottom sheet with horizontal swipe tabs (`Order`, `Positions`, `Alerts`).
- Hit detection radiuses in `touch.ts` are scaled by $2\times$ (`TOUCH_HIT_SCALE`) for reliable finger interaction.
- Long-press ($500\text{ms}$) opens drawing settings without requiring double-tap.
