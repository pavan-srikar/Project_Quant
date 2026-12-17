# Indicators & Pine Script Subsystem

This document covers the technical architecture, mathematical calculations, rendering pipelines, Pine Script execution VM, and configuration interfaces for Project Quant' indicators.

---

## 1. Directory Structure

```
src/
├── lib/
│   ├── indicators/                   # Pure calculation library (<200 lines each)
│   │   ├── types.ts                  # Indicator definitions, settings & data types
│   │   ├── registry.ts               # Indicator metadata, defaults & pane routing
│   │   ├── moving-averages.ts        # SMA, EMA (multi-slot), VWAP
│   │   ├── oscillators.ts            # RSI, MACD, Stochastic, ATR, CCI, Williams %R
│   │   └── volatility.ts             # Bollinger Bands & ATR calculations
│   └── pinescript/                   # Custom Pine Script VM & Parser (<300 lines each)
│       ├── index.ts                  # Central barrel export
│       ├── types.ts                  # AST types, plot/hline/box/line/label/table specs
│       ├── parser.ts                 # Tokenizer & parser with multi-line folding & tuple support
│       ├── parserHelpers.ts          # Color parser, argument splitter & line folder
│       ├── evaluator.ts              # Mathematical AST evaluation VM over candles
│       ├── evaluatorHelpers.ts       # Binary/comparison ops & TA/math dispatch
│       ├── pineVM.ts                 # Specialized LuxAlgo simulator coordinator
│       ├── pineRuntime.ts            # Dynamic drawing heap helpers & formatters
│       ├── pineSanitizer.ts          # Code sanitizer, header booster & request.security_lower_tf shim
│       ├── pineWorker.ts             # Dedicated Web Worker executing PineTS & simulators off-thread
│       ├── pineMigrator.ts           # Comment/string-masked Pine v1-v4 -> v5 transpiler
│       ├── pineMigratorTables.ts     # Masking, call rewriter & v3/v4/v5 symbol tables
│       ├── pineMigratorHoist.ts      # Nested series history index hoisting pass
│       ├── pineTSRunner.ts           # PineTS worker RPC, 15s timeout restart, hash cache & sample bars
│       ├── pineTSExtractors.ts       # Drawing extractors (boxes, lines, labels, polylines, tables)
│       ├── pineTSResultBuilder.ts    # Shared PineTS initialization (symbol/tf/mintick) & result builder
│       ├── mathFunctions.ts          # Pure series TA math (SMA, EMA, RSI, MACD, highest/lowest, etc.)
│       ├── forecastEngine.ts         # LuxAlgo MACD price forecasting simulation & percentile cloud
│       ├── liquiditySweepsEngine.ts  # LuxAlgo Liquidity Sweeps box/line simulation & breakout detection
│       ├── liquiditySwingsEngine.ts  # LuxAlgo Liquidity Swings pivot boxes & level lines simulation
│       ├── indicatorTemplates.ts     # Pine Script v5 code generator for built-in indicators
│       ├── storage.ts                # LocalStorage sync, in-place updates & event dispatcher
│       ├── samples.ts                # Built-in library & templates (Supertrend, ADX/DMI, Donchian, Keltner, LuxAlgo)
│       └── preloaded/                # Pre-loaded custom Pine indicators (<300 lines each)
│           ├── index.ts              # Preloaded registry and DEFAULT_PRELOADED_PINE_SCRIPTS array
│           ├── macdForecast.ts       # LuxAlgo MACD Based Price Forecasting script & metadata
│           ├── liquiditySweeps.ts    # LuxAlgo Liquidity Sweeps script & metadata
│           ├── liquiditySwings.ts    # LuxAlgo Liquidity Swings script & metadata
│           ├── alphaTrend.ts         # AlphaTrend script & metadata
│           ├── fxEvoDeltaProfile.ts  # FX EVO Delta Profile (facade + fxEvoDeltaProfilePart1..3.ts)
│           └── leBreaker.ts          # LE Breaker v1.9.2 (facade + leBreakerPart1..5.ts)
├── pages/trading/
│   ├── useIndicators.ts              # Main-chart overlay & Pine worker lifecycle hook
│   ├── useIndicatorsBuiltins.ts      # Built-in overlay series calculation & update hook
│   ├── useIndicatorsPineApply.ts     # Applies Pine plots, primitives, forecast offsets & tables
│   ├── bottom-indicators/            # Multi-pane stacked oscillator sub-chart system
│   │   ├── BottomIndicatorsPanel.tsx # Coordinator rendering stacked sub-chart panes
│   │   ├── IndicatorPane.tsx         # Individual sub-chart container with chart instance
│   │   ├── IndicatorHeader.tsx       # TradingView-style header (title, params, values)
│   │   ├── IndicatorContextMenu.tsx  # Context menu for pane actions & removal
│   │   ├── indicatorDataAlignment.ts # Timestamp alignment with main chart candles
│   │   ├── seriesBuilders.ts         # LineSeries and HistogramSeries builder factory
│   │   ├── seriesBuilderHelpers.ts   # 4-color MACD histogram & multi-plot builder helpers
│   │   ├── seriesUpdate.ts           # Updates active series data on candle tick
│   │   ├── useChartSync.ts           # Horizontal logical range & crosshair sync
│   │   ├── useIndicatorChart.ts      # Mounts and resizes Lightweight Charts instances
│   │   ├── useIndicatorCalculation.ts# Cached indicator math evaluation runner
│   │   ├── useIndicatorSeries.ts     # Series addition, removal, and styling
│   │   └── types.ts                  # Configuration and pane state contracts
│   └── chart-toolbar/
│       ├── IndicatorMenu.tsx         # Compact dropdown with search, ♥ Favorites/Active/Pine tabs & {/}
│       ├── IndicatorMenuRow.tsx      # Compact row with heart favorites toggle & localStorage sync
│       ├── PineScriptEditorModal.tsx # Universal script editor, file upload & worker test runner
│       ├── PineEditorSubparts.tsx    # Line-numbered editor, footer & worker test console
│       └── PineScriptImportModal.tsx # Backward-compatible facade for Pine imports
└── components/indicator-settings/     # Indicator settings modal dialog
    ├── IndicatorSettingsModal.tsx    # Modal coordinator with real-time live chart preview & revert
    ├── IndicatorInputsTab.tsx        # Numeric steppers and Pine input delegator
    ├── PineScriptInputsSection.tsx   # TV-grade inline grouping, interactive color swatches & steppers
    ├── NumberStepper.tsx             # Stepper with increment/decrement buttons and direct editing
    ├── ColorPickerOverlay.tsx        # Responsive desktop side-panel and mobile color picker overlay
    ├── EmaSlotsSection.tsx           # Multi-EMA configuration (5 slots with toggles)
    ├── IndicatorStyleTab.tsx         # Color pickers, line widths, and Pine Script plot styles
    ├── PineScriptStyleSection.tsx    # TradingView-grade plot controls, polylines, precision & status line toggles
    ├── IndicatorVisibilityTab.tsx    # Resolution and timeframe visibility configuration tab
    └── types.ts                      # Settings tab and form contracts
```

---

## 2. Indicator Categories & Viewport Targets

| Category | Indicators | Target Viewport | Implementation |
| :--- | :--- | :--- | :--- |
| **Overlay** | SMA, EMA (up to 5 lines), VWAP, Bollinger Bands (BOLL), Volume (VOL), Custom Pine Scripts (`overlay=true`) | Main Chart Pane (`ChartPanel`) | Rendered directly on `mainChart` as `LineSeries`, `HistogramSeries`, or custom shaded primitives (`bands-indicator.ts`). |
| **Sub-Chart** (Oscillators) | RSI, MACD, Stochastic (STOCH), ATR, CCI, Williams %R (WR), Custom Pine Scripts (`overlay=false`) | Bottom Oscillator Pane (`BottomIndicatorsPanel`) | Rendered in dedicated Lightweight Charts instances synchronized horizontally with `mainChart`. |

---

## 3. Mathematical Calculations (`src/lib/indicators/`)

All calculations are pure functions with zero DOM or React dependencies:

### A. Moving Averages (`moving-averages.ts`)
- **SMA**: Rolling arithmetic mean over period $N$.
- **EMA (Multi-EMA)**: Multiplier $k = \frac{2}{N + 1}$.  
  $$\text{EMA}_t = \text{Close}_t \times k + \text{EMA}_{t-1} \times (1 - k)$$
  Supports up to 5 independent EMAs simultaneously within a single indicator entry. Users can tick/untick individual EMAs (EMA 1 to EMA 5), set distinct periods (e.g. 20, 50, 100, 200, 9), and customize colors independently.
- **VWAP**: Cumulative volume-weighted typical price:
  $$\text{Typical Price} = \frac{\text{High} + \text{Low} + \text{Close}}{3}, \quad \text{VWAP} = \frac{\sum (\text{Typical Price} \times \text{Volume})}{\sum \text{Volume}}$$

### B. Oscillators (`oscillators.ts`)
- **RSI**: Wilder's 14-period smoothed Relative Strength Index bounded $[0, 100]$ with overbought (70), midline (50), and oversold (30) levels.
- **MACD**: Fast EMA (12) minus Slow EMA (26). Signal line is 9-period EMA of MACD. Histogram is MACD minus Signal anchored with a 0 baseline, using TradingView's 4-color momentum palette (`#26a69a`, waning bull, `#ef5350`, waning bear) on full series builds and 2-color up/down updates on live ticks (`seriesUpdate.ts`).
- **Stochastic Oscillator**:
  $$\%K = \frac{\text{Close} - \text{Lowest Low}_{14}}{\text{Highest High}_{14} - \text{Lowest Low}_{14}} \times 100, \quad \%D = \text{SMA}_3(\%K)$$
- **ATR**: 14-period Wilder's smoothing of True Range $\max(H - L, |H - C_{\text{prev}}|, |L - C_{\text{prev}}|)$.
- **CCI**: Deviation from statistical mean with Lambert's 0.015 scaling constant.
- **Williams %R**: Momentum oscillator bounded $[-100, 0]$ with levels at $-20$ and $-80$.

### C. Bollinger Bands (`bands.ts`)
- Middle line: 20-period SMA of Close.
- Upper / Lower bands: Middle line $\pm (2 \times \sigma)$ where $\sigma$ is rolling standard deviation.

---

## 4. Sub-Chart Panel Implementation (`src/pages/trading/bottom-indicators/`)

Oscillator indicators are rendered in vertically stacked panes below the main chart:

1. **Zero-Lag Subchart Synchronization (`useChartSync.ts`)**:
   - `mainChart.timeScale().subscribeVisibleLogicalRangeChange((range) => { ... })` synchronizes all sub-chart ranges at 60 FPS.
   - Right price scale widths are kept aligned by polling `mainChart.priceScale("right").width()` every 1000ms to sync `minimumWidth` on the sub-chart.
   - Main-chart crosshair moves mirror vertically onto sub-chart panes (`onSubCrosshair` updates the sub-chart's header readout).
   - User wheel interactions on subcharts engage a 1500ms debounce timer on `isSubInteractingRef`, preventing reciprocal range feedback loops.
2. **Single Bottom Date Axis**:
   - Only the bottom-most active pane renders the time scale (`showTimeScale = index === activeBelow.length - 1`). Upper panes have `timeScale: { visible: false, borderVisible: false }`.
3. **High-Contrast Dividers & Empty State**:
   - Stacked panes are separated by a 1px brand-blue dividing line (`divide-y divide-[#2962ff]`).
   - When no below indicators are active, displays clean centered guidance text.

---

## 5. Custom Pine Script Engine (`src/lib/pinescript/` & `src/lib/chart-plugins/pine-primitive/`)

Traders can import TradingView Pine Script (v4/v5) files or paste code into the terminal:

1. **Parser (`parser.ts`, `parserHelpers.ts`)**:
   - Tokenizes and parses declarations (`indicator`, `study`), inputs, assignments, and series functions.
   - Extracts grouped input metadata: `group`, `options` dropdown lists, `minval`/`maxval`, `step`, and `inline` styling.
   - Supports multi-line statement continuations across parentheses and operator bounds.
   - Supports plot style directives: `plot.style_columns`, `plot.style_histogram`, `plot.style_line`, `plot.style_area`.
   - Supports variable-assigned `plot(...)` calls (`init_plot = plot(...)`, `price_plot = plot(...)`) and keyword arguments.
   - Accurately respects `display = display.none`, suppressing hidden plots from drawing redundant visible line series.
   - Captures `fill(...)` directives and forward-projecting `polyline.new(...)` calls.
   - Supports tuple destructuring (`[macd, signal, _] = ta.macd(...)`), `var` / `varip` state declarations, and `:=` re-assignments.
2. **Universal Pine Script Engine (`pineTSRunner.ts`) & Evaluator VM (`evaluator.ts`)**:
   - **PineTS Transpiler & Runtime**: Powered by LuxAlgo's official `pinets` engine, executing native Pine Script v5/v6 code directly with 1:1 bar-by-bar AST execution, historical series indexing (`[1]`), dynamic variable scoping (`var`/`varip`), user-defined types (UDTs), methods, and drawing heaps.
   - **Universal Historical Barstate & Syminfo Shims**:
     - Evaluates `barstate.isconfirmed` as true for historical candle calculation, strictly adhering to TradingView's specification where historical bars are closed and confirmed.
     - Automatically supplies `tickerId`, inferred chart `timeframe`, and asset-calibrated `syminfo.mintick` / `pricescale` via `createPineTS` (`pineTSResultBuilder.ts`), fixing `request.security(...)` multi-timeframe calls and `math.round_to_mintick(...)` across all instruments without hardcoded regex overrides.
     - Multi-variable tuple de-structuring and graceful shimming for `request.security_lower_tf` (supporting 1-tuple, 3-tuple, and 5-tuple forms like `[io, ih, il, ic, iv]`).
     - Supplies standard Kline timestamps (`openTime` and `closeTime`), unlocking native Pine Script date/session functions (`timeframe.change("D")`, `timeframe.change("W")`, `timeframe.change("M")`, `time_close`, and session anchor resets).
     - Automatic trailing garbage/stray keyword truncation for pasted user notes or dangling connector keywords.
   - **Universal Graphical Primitives Extraction**:
     - **Candle Corridors & Profiles (`plotcandle`)**: Directly maps `plotcandle` layers (such as Zeiierman rolling candle pressure corridors and volume delta heatmaps) into bar-aligned bounding boxes with exact alpha tinting and background colors.
     - **Shaded Ribbon Polygon Fills (`fill`)**: Extracts `fill(...)` directives between plot series and hlines, mapping top and bottom values into continuous polygon bands with support for custom alpha and gradient values.
     - **Dynamic Labels & Badges (`label.new`)**: Maps labels with rounded pill badge backgrounds or clean floating text with dark drop shadows, white or custom text colors, vertical styles (`style_label_up`, `style_label_down`, `style_label_center`), and dynamic font sizing (`tiny` to `huge`).
     - **Lines & Level Boxes**: Seamlessly extracts and maps native `box.new`, `line.new`, and `polyline.new` objects with exact colors, widths, styles (`solid`/`dashed`/`dotted`), and inside box text (`text`, `text_color`, `text_halign`, `text_valign`, `text_size`) into chart primitives (`pine-canvas-draw.ts`). Automatically suppresses default `#2962ff` borders when no border is specified, filters `barcolor`/`bgcolor` from emitting bogus line series, and skips collapsed 0-width boxes.
    - **Labels & Directional Pointers**: Supports `style_label_up`, `style_label_down`, `style_label_left`, `style_label_right`, and centered badges, plus `border_width = 0` tables and horizontal rule divider rows in `PineTablesOverlay.tsx`.
   - **Input Overrides Integration**: Seamlessly maps reactive settings overrides (`customInputs`) to input definitions before execution.
   - **Supported TA functions**: `ta.sma`, `ta.ema`, `ta.rma` (Wilder's Running Moving Average), `ta.rsi`, `ta.atr`, `ta.highest`, `ta.lowest`, `ta.macd`, `ta.stdev`, `ta.cross`, `ta.crossover`, `ta.crossunder`, `ta.pivothigh`, `ta.pivotlow`.
   - **Supported Math & utility functions**: `math.abs`, `math.max`, `math.min`, `math.round`, `math.sqrt`, `nz`, `na`.
   - **Percentile Price Forecasting (`forecastEngine.ts`)**: Tracks historical episode memory across trend durations (`upMemory`, `dnMemory`), computes linear percentile interpolation (`percentile_linear_interpolation`) across custom percentiles (top, average, bottom), and projects future cone bounds ($N \dots N+\text{fcast}$).
   - Synthesizes future polylines and shaded ribbon fill points between candle prices and reference lines.
3. **Canvas Primitive Renderer (`PineRendererPrimitive`)**:
   - Implements Lightweight Charts `ISeriesPrimitive<Time>` under `src/lib/chart-plugins/pine-primitive/`.
   - **Dual Z-Order Views**: Uses `PineRendererBgPaneView` with `zOrder: 'bottom'` to paint shaded boxes, blocks, and fills behind the candlestick bodies and wicks, and `PineRendererFgPaneView` with `zOrder: 'normal'` to draw crisp breakout lines, polyline strokes, and volume badges on top of candles.
   - **Native Drawing Rendering**: Renders exact `box` rectangles, `line` levels, and `label` badges directly produced by the Pine runtime with zero hardcoded approximations.
   - Projects bar indices (including future projection bars $N+1 \dots N+\text{fcast}$) to canvas $X$ coordinates via `timeScale.logicalToCoordinate()`.
   - Projects prices to canvas $Y$ coordinates via `series.priceToCoordinate()`.
   - Renders forward-projected **Forecast Cones** (shaded percentile cloud + upper/lower boundary strokes + trajectory midline) directly in future whitespace.
   - Automatically expands time scale `rightOffset` (45–80 bars) and adjusts visible logical range so the forward prediction is framed in full view without being clipped.
   - Decoupled `autoscaleInfo` ensures chart vertical scale is anchored exclusively to candlestick price action, preventing runaway drawing bounds from compressing candles.
   - Suppresses fills when one of the plots has `display = display.none` per Pine Script v5 specification.
4. **Pane Routing & Drawing Separation**:
   - `overlay=true`: Injected as dynamic series and canvas primitives on the main candlestick chart. Tables and overlay drawings render directly on the main chart viewport.
   - `overlay=false`: Dynamically mounts as an isolated pane in `BottomIndicatorsPanel`, rendering all visible plots (lines, columns, histograms, areas, and step-lines) with full PineTS AST execution and associated horizontal boundary levels (`hline`). Sub-chart shapes (`plotshape` / milestone circles, continuation diamonds, and exhaustion markers) are rendered directly inside the sub-chart canvas via a pane-level `PineRendererPrimitive`.
   - **Cross-Pane `force_overlay=true` Forwarding**: Any drawings created by sub-chart indicators with `force_overlay=true` (such as `Trend Exhaustion`'s 25 outer trend leg container boxes and birth/exhaustion diamonds) are automatically routed to the main chart candlestick primitive instead of polluting or distorting the oscillator's scale.
   - **Floating Pine Table HUD (`PineTablesOverlay.tsx`)**: Directly renders native Pine tables (`table.new`, `table.cell`, `table.merge_cells`) as clean TradingView-grade floating HUD cards (e.g. AlgoAlpha VWAP status dashboards and trend scanners) with exact positions (`top_right`, `bottom_left`, etc.), cell backgrounds, font sizes, text alignments, borders, and hover tooltips.
5. **Universal Editor Modal (`PineScriptEditorModal.tsx`, `PineEditorSubparts.tsx`) & Indicator Menu (`IndicatorMenu.tsx`)**:
   - **Line-Numbered Editor**: Synced line-number gutter, `Line:Col` cursor position, `@version` auto-upgrade indicator, `Tab`/auto-indent, `Ctrl+S` test run, and `Ctrl+Enter` save & apply.
   - **Worker Test Console**: `Test Run` executes scripts via `runPineTSDetailed` on active/sample bars (`generateSampleCandles`), reporting migration warnings, execution time (`ms`), output counts, and runtime errors; runaway workers exceeding the 15s budget are terminated and cleanly respawned.
   - **Compact Indicator Menu & Heart Favorites**: `IndicatorMenu` / `IndicatorMenuRow` persists favorited indicators in `localStorage` (`project_quant_indicator_favorites`) with compact rows, heart toggles, and `♥` Favorites / `Active` filter tabs.
6. **1:1 TradingView Primitive Rendering Fidelity & High-Performance Caching**:
   - **Web Worker Background Execution (`pineWorker.ts` & `pineTSRunner.ts`)**:
     - All heavy Pine Script computations—including PineTS AST evaluation, specialized LuxAlgo Liquidity Swings ($O(N^2)$ checks), Liquidity Sweeps, and MACD Percentile Forecasting—run completely off the main UI thread in a dedicated Web Worker (`pineWorker.ts`).
     - Decouples high-frequency WebSocket and simulated ticks from historical AST evaluation. Live price ticks update open bar values in $O(1)$ time without re-running AST trees.
     - The main UI thread experiences 0% lockup, ensuring uninterrupted 60 FPS chart panning, zooming, and crosshair interaction, completely eliminating Chrome "Page Unresponsive" popups.
   - **Historical Pagination Persistence & Queued Scheduling (`useIndicators.ts` & `useIndicatorsPineApply.ts`)**:
     - When scrolling backward in time to load older bars on the same coin, existing indicator series and primitives are NEVER cleared (`setData([])`), preserving uninterrupted visual continuity like TradingView.
     - Implements a queued evaluation runner (`hasPendingRunRef` / `schedulePineRun`) ensuring that rapid pan/zoom pagination requests never drop in-flight calculations or leave stale indicator states.
     - Dual-view screen-space culling in `PineRendererBgPaneView` and `PineRendererFgPaneView` skips off-screen drawing primitives outside the visible viewport ($[-100, \text{canvasWidth} + 100]$), reducing canvas operations by over 95%.
   - **Clean Indicator Detachment & Anti-Merging**: Pruning routines in `useIndicators.ts` and `useIndicatorsPineApply.ts` wipe drawing heaps (`p.updateData([], [], [], [], [])`) and detach primitives from `candleSeries` upon indicator removal, preventing previously active drawings from lingering on canvas or merging into subsequent indicators.
   - **Cross-Coin Series Purge & Price Scale Recalibration**: On symbol change (`isNewChart`), previous indicator line series are removed (`chart.removeSeries(s)`) and primitives detached before new candle ingestion. Prevents historical Bitcoin price points ($60k+) from pinning the price axis when switching to low-priced assets like SOL ($72) or ETH ($1.7k).
   - **Authentic TradingView Visual Fidelity**:
     - **AlphaTrend**: Extracts and renders dynamic cloud ribbon fills between `AlphaTrend` and `AlphaTrend[2]` with bullish green and bearish maroon tints (`#00E60F` / `#80000B`).
     - **MACD Based Price Forecasting**: Renders price-to-reference signal ribbon fills between close and reference prices, paired with translucent boundary cones.
     - **Liquidity Swings**: Restores official TradingView red (`#f23645`) and green (`#089981`) palette with compact 9px `tiny` volume labels.
     - **Liquidity Sweeps**: Supports full 300-bar sweep projection spans without premature 20-bar cutoff.
   - **Evaluation Token Isolation & Tick Decoupling (`useIndicators.ts` & `useIndicatorCalculation.ts`)**:
     - Decouples high-frequency WebSocket and simulated ticks from heavy historical AST evaluation. Live price ticks update only the open bar value in $O(1)$ time without re-running 1,000-candle AST trees.
     - `useIndicatorCalculation.ts` memoizes `toIndicatorCandles(candles)` so crosshair hovers and unrelated renders never recompute oscillator series.
     - Tracks generation tokens (`activeEvalTokenRef` and `activeCompKeyRef`) instead of fragile cleanup booleans (`cancelled = true`). Prevents in-flight calculations from being aborted by live tick re-renders on coin switch.
   - `PineRendererPrimitive`: Renders boxes with column-width alignment (`halfBar` coverage), dashed/dotted level lines with accurate dash array patterns (`[4, 4]`), and clean floating labels with 6px vertical standoff, dark drop shadows, and exact TradingView style placement.
   - **Infinite RAF Loop Elimination**: `PineRendererPrimitive.dataUpdated` strictly updates internal views without invoking `this.requestUpdate()`, preventing cascading animation frame loops between series data updates and canvas redraws.
   - **Fill Band Viewport Culling**: Polyline ribbons and shaded fills index candle coordinates chronologically and cull points outside $[minBar - 5, maxBar + 5]$, eliminating redundant coordinate projections and reducing per-frame canvas operations by over 95%.
   - **Universal PineTS Evaluation Cache**: `runPineTSDetailed` maintains a true LRU cache (`max = 8`) keyed on symbol, `hashPineCode`, inputs, candle count, and bar boundaries, eliminating duplicate VM executions across overlay and sub-chart consumers, and drains/terminates idle `pineWorker` instances after `30s` of inactivity.
   - **Line Series `setData` & Style Updates**: Overlay `setOrAdd` applies series option changes (`s.applyOptions(opts)`) and avoids redundant `setData` calls when keys match.
   - **Stable Table Identity**: Floating table overlays compare serialized cell payloads (`JSON.stringify`) before dispatching state updates, ensuring cell edits re-render cleanly without unnecessary updates.
   - **Polygon Bounding-Box Culling**: Evaluates whole-polygon bounding ranges against viewport logical bounds instead of culling individual vertices, preventing forecast cones and cloud fills from slicing or distorting into dark quadrilateral slabs.
   - **Engine Isolation in `pineVM.ts`**: Dedicated engines (`computeLiquiditySwings`, `computeLiquiditySweeps`, `computeForecastAndFills`) strictly execute only when specifically matched against script flags (`isLiquiditySwings`, `isLiquiditySweeps`, `hasForecastPolyline`), preventing generic indicators with `max_lines_count = 500` (e.g. MACD Forecast) from mistakenly inheriting or merging drawing heaps.
   - **Non-Blocking Worker Guarantees (`pineTSRunner.ts` & `pineWorker.ts`)**: Backgrounds all AST script runs with a 15-second budget and strictly prevents synchronous fallback on browser main threads to prevent "Page Unresponsive" freezing.
   - **Screen-Space Label Batching & Viewport Culling (`pine-renderer-primitive.ts`)**: Replaces synchronous `ctx.measureText` with direct character arithmetic layout, processes viewport elements in reverse order, and clamps screen-space rendering to 100 labels to preserve 60 FPS performance.
   - `pineTSRunner` & `pineTSExtractors`: Automatically filters out deleted, uninitialized (`NaN`), collapsed 0-width, or transparent (`color = na`, `#00000000`) lines and boxes, while extracting both base and overlay heaps (`__boxes__` and `__boxes_overlay__`).
   - `ChartLegendHeader`: Displays active input parameters next to indicator titles (e.g. `Liquidity Swings [LuxAlgo] 11 Wick Extremity`), matching TradingView's legend format.

---

## 6. Indicator Settings & Dynamic Pine Inputs (`src/components/indicator-settings/`)

- `IndicatorSettingsModal.tsx`:
  - Coordinates tabs for Inputs and Style, with a `{/}` header shortcut to inspect and edit the indicator's Pine Script.
  - **Live Real-Time Background Preview (`onPreview`)**: As parameters, steppers, dropdowns, or colors change, updates are previewed live on the chart in real time. Closing or canceling the modal reverts back to initial settings, while clicking "Apply" commits changes permanently.
  - **Pine Script Defaults Reset**: The "Defaults" button dynamically reads AST default values from the parsed script and restores them with live preview.
- `PineScriptInputsSection.tsx`:
  - **TV-Grade Inline Grouping**: Detects inputs sharing identical `inline` tokens (e.g. `inline = 'css'`, `inline = 'areas'`, `inline = 'signal'`) and renders them side-by-side on a single row with unified label and swatches.
  - **Interactive Color Swatches**: Renders 28x28px swatches with transparency pattern and opacity support. Clicking any swatch opens the responsive `RgbPickerPanel` popout overlay.
  - **Numeric Steppers (`NumberStepper.tsx`)**: Replaces plain inputs with TradingView-style decrement/increment stepper buttons (`−` / `+`) and direct numeric inputs.
  - **Persistent Storage**: Preserves custom Pine indicators and built-in settings in `useIndicatorSettings`, broadcasting `CUSTOM_PINE_UPDATED_EVENT` and settings events across main chart overlay primitives and oscillator sub-chart panes.
- `EmaSlotsSection.tsx`: Specialized multi-slot EMA manager allowing independent toggle, period, and color per slot.
- `IndicatorStyleTab.tsx`: Palette swatches, RGB spectrum picker, line width sliders (1-4px), and line styles (solid, dashed, dotted).

---

## 7. Universal `{/}` Pine Script Indicator Editor

Every indicator in Project Quant features a `{/}` icon button allowing traders to inspect and edit its underlying Pine Script v5 source code:
- **Available Entry Points**:
  1. Main Chart Overlay Legend HUD (`ChartLegendHeader.tsx`)
  2. Sub-chart Oscillator Pane Header (`IndicatorHeader.tsx`)
  3. Indicators Dropdown Menu (`IndicatorMenu.tsx`)
  4. Indicator Settings Dialog (`IndicatorSettingsModal.tsx`)
- **Built-in Indicator Templates (`indicatorTemplates.ts`)**: Automatically synthesizes real-time Pine Script v5 code matching the indicator's active parameters (periods, standard deviations, colors).
- **In-Place Updates & Conversion**: Custom scripts are updated in place, while edited built-in indicators convert seamlessly to customized instances and apply directly to the chart.

---

## 8. High-Performance Incremental Indicator Pipeline & TradingView Replication

To prevent memory leaks, GC pauses, and browser crashes ("Aw, Snap! Out of Memory") when multiple indicators are running on high-frequency live tick feeds (20–50 ticks/sec), Project Quant employs TradingView's production update pattern:

1. **Zero-Allocation Incremental Candle Conversion (`toIndicatorCandles` in `utils.ts`)**:
   - Maintains a module-level cached output buffer with fast paths for live ticks (same bar timestamp and count) and single-bar closures (count + 1).
   - Ticks on the active candle update only the last bar's properties in place, completely eliminating per-tick `new Map()`, 10,000-object allocations, and `.sort()` calls.
2. **Atomic Live Tick Mutations (`series.update()` in `seriesUpdate.ts`)**:
   - `SeriesState` tracks `lastBarCount` and `lastBarTime`.
   - On incoming ticks on the open bar (or newly closed bars), `tickUpdateSeries` invokes `series.update({ time, value })` directly.
   - Destructive full-corpus `series.setData(...)` is strictly reserved for cold paths (symbol switch or initial history load), eliminating B-tree rebuilds and canvas thrashing on 15+ indicator series.
3. **Overlay Deduplication & Live Updates (`useIndicators.ts`)**:
   - Overlay indicators (SMA, Multi-EMA up to 5 slots, Bollinger Bands 3 lines, VWAP) pass deterministic `candleKey` references.
   - When `isLiveTick` is true, updates are piped to `s.update()` in $O(\log N)$ time, preventing 10,000-point re-mappings per tick.
4. **Stable Crosshair & Sync Reference Listeners (`useChartSync.ts` & `useIndicatorSeries.ts`)**:
   - `timePriceMap` is cached via `timePriceMapRef`, decoupling crosshair tracking from React hook dependency arrays so listeners are never repeatedly unsubscribed and re-subscribed on ticks.
   - Horizontal logical range RAF sync in `useIndicatorSeries` executes only when new bars close, bypassing redundant per-tick coordinate recalculations.
5. **Instrument Fingerprinting & Cross-Coin Invalidation**:
   - Both AST execution caches (`pineCacheRef` in `useIndicators.ts`, `compKey` in `useIndicatorCalculation.ts`, and `pineEvaluationCache` in `pineTSRunner.ts`), crosshair lookup maps (`timePriceMap` in `useIndicatorCalculation.ts`), and series buffers (`SeriesState` in `seriesUpdate.ts` / `useIndicatorSeries.ts`) fingerprint datasets using `firstBarTime`, `firstBarClose`, and indicator parameter keys (`lastParamsKey`).
   - Overlay series updates in `useIndicators.ts` (`setOrAdd`) also require `prevKey === dataKey` before using `s.update()`, ensuring parameter edits trigger a full `setData(...)`.
   - When switching coins/instruments (e.g. ADA to BTC) with identical bar counts and timestamps on the same timeframe, the difference in `firstBarClose` immediately invalidates the live-tick fast path, rebuilds `timePriceMap`, clears stale cache hits, re-evaluates Pine scripts for the new asset, and performs a complete `series.setData(...)`.
6. **Main-Thread Pine Execution Guard & Native VM Fast-Path (`evaluator.ts`, `parser.ts`, `pineWorker.ts` & `pineTSRunner.ts`)**:
   - `parser.ts` detects `isLiquiditySwings` and `isLiquiditySweeps` strictly from the parsed `indicator(...)` / `study(...)` header title rather than scanning raw comments or tooltip strings, preventing unrelated PineTS scripts (such as `FX EVO Delta Profile`) whose tooltips mention `"liquidity sweeps"` from being hijacked into the legacy simulator.
   - `pineWorker.ts` routes only the specialized LuxAlgo simulation scripts (`method forecast` / `MACD Based Price Forecasting`, `isLiquiditySwings`, `isLiquiditySweeps`) to native TypeScript engines (~3ms), while all general v1–v6 Pine scripts (including generic `polyline.new` scripts) execute through the full `PineTS` AST engine in the Web Worker and compare serialized table cells in `useIndicators.ts` so table content updates never go stale.
   - `pineTSRunner.ts` passes the full candle window received by the hook to the worker (up to the chart's loaded candle count).
   - `boostPineHeader` in `pineSanitizer.ts` automatically boosts `max_boxes_count = 500, max_lines_count = 500, max_labels_count = 500, max_bars_back = 500` in the Pine indicator declaration, preventing PineTS from default-capping drawings at 50 and discarding older buy/sell labels and profile boxes.
7. **Async Evaluation Token Cancellation & Re-entrant Execution (`useIndicators.ts`)**:
   - `activeEvalTokenRef` tags each run with symbol, timeframe, bar count, settings, and active indicators. In-flight async worker evaluations that complete after the user has toggled an indicator off or switched symbols are discarded before applying.
   - `latestSchedulePineRunRef` captures the latest execution closure, ensuring pending runs queued during in-flight evaluations execute with fresh state rather than stale closures.
   - Before applying Pine results, `pineIndicators.includes(type)` verifies that the indicator was not deselected during evaluation.
8. **Primitive Detachment & Canvas Invalidation**:
   - Lightweight Charts' `series.detachPrimitive(prim)` only unregisters the primitive from the internal list; it does not trigger a canvas repaint.
   - When primitives or series are pruned (either removed or hidden via `settings[type].visible === false`), `useIndicators.ts` and `useIndicatorsPineApply.ts` detach primitives, remove series, clear hidden Pine tables, and call `chart.timeScale().applyOptions({})` to invalidate canvas raster buffers and clear orphaned drawings without altering `priceScale("right").autoScale` or candle viewport positions.
   - `targetBoxes`, `targetLines`, and `targetLabels` explicitly default to `[]`, preventing stale or undefined references from lingering in primitive views.
9. **Right Price Scale Autoscale Invalidation on Coin Switch**:
   - Indicator series attached to `priceScaleId: "right"` retain their price bounds in the chart model until autoscale is re-evaluated.
   - On symbol change (`isNewChart`), `useIndicators.ts` purges old indicator line series and primitives without forcing `autoScale: true` (letting `useRealtimeEffects.ts` / `chartFraming.ts` perform the momentary fit and restore `chartPrefs.autoScale`), while keeping `hadForecastRef` stable across visibility toggles so hiding/showing forecast indicators never alters `rightOffset` or candle positions.

---

## 9. Pre-Loaded Custom Pine Script Indicators (`src/lib/pinescript/preloaded/`)

Project Quant ships with 6 pre-loaded custom TradingView Pine Script indicators available out-of-the-box across all user profiles and sessions:

1. **MACD Based Price Forecasting [LuxAlgo]** (`pine_lux_macd_forecast`):
   - Categorized under Main Chart Overlay (`overlay = true`).
   - Forecasts price trajectories using MACD regime shifts and historical percentiles with forward polylines and ribbon fills.
2. **Liquidity Sweeps [LuxAlgo]** (`pine_lux_liquidity_sweeps`):
   - Categorized under Main Chart Overlay (`overlay = true`).
   - Detects swing highs/lows, breakout retests, and wick liquidity sweeps with dynamic colored boxes and breakout levels.
3. **Liquidity Swings [LuxAlgo]** (`pine_lux_liquidity_swings`):
   - Categorized under Main Chart Overlay (`overlay = true`).
   - Institutional swing zones with wick/full-range boxes, order count, volume delta labels, and dynamic level lines.
4. **AlphaTrend** (`pine_alphatrend`):
   - Categorized under Main Chart Overlay (`overlay = true`).
   - ATR and MFI/RSI momentum filter with blue/red trailing stop levels, cloud fill, and BUY/SELL shape signals.
5. **FX EVO Delta Profile** (`pine_fxevo_delta_profile`):
   - Categorized under Main Chart Overlay (`overlay = true`).
   - Builds BSL/SSL 4-quadrant volume-delta zones with decay health labels, sweep reversal signals (`ABS`, `EXH`, `DIV`, `REJ`), and a live performance dashboard table.
6. **LE Breaker v1.9.2** (`pine_le_breaker`):
   - Categorized under Main Chart Overlay (`overlay = true`).
   - Multi-timeframe (`request.security`) Breaker, Mitigation, Order Block, and Reaper FVG zone engine with HTF confluence and live status dashboard.

### Storage & Cross-Profile Hydration
- Managed via `src/lib/pinescript/storage.ts`: `getCustomPineIndicators()` automatically seeds and merges any missing default indicators from `DEFAULT_PRELOADED_PINE_SCRIPTS` into `localStorage`.
- Explicit user deletions are tracked in `DELETED_DEFAULTS_KEY` so deleted indicators are not resurrected, while ensuring all new profiles, incognito windows, or fresh browser sessions start with all 6 indicators pre-loaded and accessible in the Indicators dropdown menu and Pine editor templates.



