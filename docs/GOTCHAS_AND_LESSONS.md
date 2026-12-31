# Critical Gotchas & Architectural Lessons

This document catalogs non-obvious engineering gotchas, solved bugs, and architectural rules discovered in Project Quant.

---

## 1. Lightweight Charts Gotchas

### A. Non-Monotonic Timestamps Crash the Canvas
- **Gotcha**: If `series.setData()` or `series.update()` receives two identical timestamps or an out-of-order timestamp, Lightweight Charts throws an unrecoverable exception that white-screens the chart.
- **Fix**: All timestamps must be integer seconds (`Math.floor(ms / 1000)`). The data pipeline in `useChartDataPipeline.ts` runs a deduplication and sorting pass before any data reaches the series.

### B. Sub-Pixel Bar Collapse on Deep Zoom
- **Gotcha**: Zooming out too far causes bars to collapse below 1 physical pixel width, creating severe canvas flickering.
- **Fix**: Set `minBarSpacing: 1.5` in `chartConfig.ts` and clamp wheel zoom events in `chartWheelHandler.ts`.

### C. Right Price Scale Margins & Subchart Alignment
- **Gotcha**: Sub-chart indicator panes (RSI, MACD) in `BottomIndicatorsPanel` will visually misalign with `mainChart` if price scale label widths differ (e.g. 5-digit BTC price vs 2-digit RSI number).
- **Fix**: Both charts enforce `minimumWidth: 80` on `rightPriceScale`, ensuring identical canvas widths and 1:1 vertical crosshair alignment.

### D. Subchart Lifecycle & Series Rebuilding on Symbol Change
- **Gotcha**: When `mainChart` changes (which occurs on symbol changes), `useIndicatorChart` was previously including `mainChart` in its dependency array, destroying and recreating the sub-chart canvas. Meanwhile, `useIndicatorSeries` retained `seriesStateRef.current` pointing to series from the destroyed chart instance. When switching to cached coins (like BTC or ETH) where candles are immediately available, `isSameSeries` evaluated to `true`, attempting to `setData()` on the old destroyed series, leaving the new sub-chart canvas empty with no series attached.
- **Fix**: 
  1. Remove `mainChart` from `useIndicatorChart` dependencies and use `mainChartRef.current` for initial alignment so the sub-chart canvas is not torn down on symbol changes.
  2. Store `chart` instance in `SeriesState` and require `state.chart === chart` in `isSameSeries` so any chart recreation automatically triggers a full series rebuild on the active chart instance.
  3. Pass `chartEpoch` to `useIndicatorSeries` and include it in its dependencies.
  4. Synchronize `visibleLogicalRange` with `mainChart` immediately and on RAF in both update and rebuild paths.

### E. Infinite Animation Frame Loop in Custom Series Primitives
- **Gotcha**: If a custom series primitive (`ISeriesPrimitive`) implements `protected dataUpdated()` and calls `this.requestUpdate()`, Lightweight Charts schedules another animation frame to redraw. When redrawn, `dataUpdated` fires again, creating an infinite 60+ FPS loop that consumes 100% CPU and generates millions of temporary coordinate objects, bloating V8 memory into gigabytes.
- **Fix**: Never invoke `this.requestUpdate()` inside `dataUpdated()`. Only update internal view states, allowing the chart's existing render cycle to pick up the updated views naturally.

---

## 2. React & High-Frequency State Gotchas

### A. React Re-render Thrashing on 50ms Ticks
- **Gotcha**: Subscribing whole components to `useTradingStore` causes the entire DOM tree to re-render at 20 FPS, causing high CPU usage.
- **Fix**: Always use atomic selectors: `useTradingStore((s) => s.ticks[symbol])`. For canvas elements, bypass React entirely and update the series imperatively.

### B. Stale Closures in Chart Event Callbacks
- **Gotcha**: Lightweight Charts event listeners registered on chart creation capture initial component state in closures.
- **Fix**: Store mutable reactive state in ref objects via `useChartStateRefs.ts` and `useDrawingManagerRefs.ts`.

### C. Coalescing Cache Invalidations
- **Gotcha**: Rapid WebSocket order fills can trigger multiple TanStack Query refetches per second.
- **Fix**: `coalesceInvalidation.ts` coalesces invalidations within a 100ms debounce window.

---

## 3. Architecture & Refactoring Rules

### A. The 300-Line Limit
- Every file in `src/` must remain under 300 lines.
- If a file grows, extract submodules by responsibility (e.g. types, state hooks, math helpers, subcomponents).

### B. Backward-Compatible Facade Barrels
- When decomposing large files (e.g. `TradingPage.tsx`, `ChartPanel.tsx`, `manager.ts`), leave a 1-line facade re-export at the original file path:
  ```ts
  export { TradingPage } from "./trading-page/TradingPage";
  export default TradingPage;
  ```
- This prevents broken imports across tests, routes, or consumers.

### C. Single Source of Truth for Utilities
- Never duplicate helper functions (`getErrorMessage`, `formatNumber`, `hexToRgba`). Import from `src/lib/utils.ts`.

### D. Always Consult ARCHITECTURE.md & Feature Docs First
- AI agents and engineers must read `docs/ARCHITECTURE.md` to identify the subsystem, then open the specific feature doc in `docs/` to inspect ONLY the relevant 1-2 files without scanning the entire repo.

### E. Keep Documentation In Sync With Code
- Whenever modifying code, changing interfaces, fixing bugs, or adding new capabilities, ALWAYS update the corresponding feature doc in `docs/` (and `ARCHITECTURE.md` if high-level routes change) so the documentation stays 100% current and authoritative for future prompt sessions.

---

## 4. Sub-Chart & Viewport Lessons

### A. Series State Leaks on Destroyed Lightweight Charts Instances
- **Symptom**: When switching between cached coins (e.g., BTC to ETH), indicator sub-charts (like RSI) appeared blank until toggled to MACD and back.
- **Root Cause**: `mainChart` recreation triggered `useIndicatorChart` to destroy and rebuild the sub-chart canvas. However, `useIndicatorSeries` kept `seriesStateRef.current` because `type` and `settingsKey` were identical. It attempted to update series on the old, destroyed chart instance.
- **Fix**: Always include the active `chart: IChartApi` reference inside `SeriesState`. If `seriesStateRef.current.chart !== chartRef.current`, force a complete series rebuild on the new chart instance.

### B. Auto-Collapse Effects Causing Tab Flashing Glitches
- **Symptom**: Clicking the "Indicators" tab in the bottom bar instantly collapsed in a split second.
- **Root Cause**: An aggressive `useEffect` monitored `bottomTab === "indicators" && !hasBelowIndicators` and immediately called `setIsBottomCollapsed(true)`.
- **Fix**: Avoid auto-collapsing active tabs. Instead, render a clean, non-interactive empty state message explaining how to add indicators from the top toolbar.

### C. Persistent Memory for Active Indicators
- **Rule**: Never leave active indicators in volatile React state (`useState([])`). Persist active indicators in `ChartPreferences` (`useChartPreferences.ts`) with direct synchronous `localStorage` fallback so page refreshes and browser reloads seamlessly restore both overlay lines and sub-chart oscillators.

---

## 5. Historical Data & Viewport Pagination Lessons

### A. Live-Tick Contamination of Historical Datasets ("Long Ass Candle")
- **Symptom**: Viewing historical candles (e.g. August at \$78,964) rendered an impossible giant vertical candle jumping to the live Bitcoin price (\$83,316).
- **Root Cause**: `applyTick` and `applyServerCandle` unconditionally updated `lastCandle.current` with the incoming live tick price without checking if the dataset was at the live edge. Furthermore, the staleness watchdog noticed the last bar was older than 2 intervals and repeatedly invalidated React Query every 1.5s, flooding the network.
- **Fix**: Guard all candle mutations and stale watchdog refetches with `isSeriesAtLiveEdge(lastBarTimeSec, timeframe)`. If the active dataset is historical, incoming live ticks do not append or mutate bars. Real-time Bid/Ask lines and header badges continue updating without corrupting the historical candlestick series.

### B. Unidirectional Pagination Causing Forward Voids
- **Symptom**: Scrolling forward on a historical chart or switching timeframes while viewing past data left an empty black void on the right where forward candles would not load.
- **Root Cause**: `makeHistoryLoader` only listened for left-edge scroll (`barsBefore <= 20`). When viewing past windows, the right edge was treated as a dead end.
- **Fix**: Added bidirectional loader with `isLoadForwardEligible(logicalRange, totalBars, newestBarMs)` that fetches 1,000-bar chunks strictly after `newestMs` (`fromMs = newestMs + 1`, deduplicated by `lastFetchedAfterMs` + `5s` cooldown). `useCandlesMerge` retains contiguous loaded bars per `${symbol}:${timeframe}` so clearing `historicalTargetTime` (deferred until `lr.to` actually reaches the live edge) never drops left-side history, and `chartDataSync.ts` locks `{ min, max }` price range + applies backward `+prepended` `logicalRange` shifts synchronously with `series.setData()`. `ChartPanel.tsx` runs `useRealtimeEffects` before `useChartOverlaysIntegration` (`useIndicators`), and `useIndicators` skips updates while `deferredDataSyncRef.current` is true (never calling `getVisibleLogicalRange`/`setVisibleLogicalRange` synchronously after `syncSeriesDataWithLocks`, because Lightweight Charts defers `setVisibleLogicalRange` to `InvalidateMask` until RAF).

### C. Single-Consumption Framing Targets vs. Recursive Scroll Loops
- **Symptom**: Zooming out on 4h and switching to 30m caused the chart to slowly scroll backwards indefinitely every 500ms.
- **Root Cause**: `pendingHistoricalTargetRef.current` was never reset to `null` after framing. Each data update or prepended chunk re-executed `useRealtimeEffects`, re-framed the target, and tripped `barsBefore <= 20` again in a loop. Additionally, wheel interactions on sub-charts lacked a timeout, permanently locking `isSubInteractingRef`.
- **Fix**: 
  1. Set `pendingHistoricalTargetRef.current = null` immediately upon framing.
  2. Increase default historical window to 2000 bars centered symmetrically so the initial frame does not land within the 20-bar load threshold.
  3. Add a 1500ms debounce reset to sub-chart wheel events.

### D. Circular Import Trap Between Zustand and Low-Level Data Modules
- **Symptom**: Importing `useTradingStore` inside a low-level market-data module (the old `candleRepository.ts`) caused a circular bundle dependency: `store` $\rightarrow$ `api.ts` $\rightarrow$ `data module` $\rightarrow$ `store`, leaving the module undefined during test bootstrap.
- **Fix**: Keep low-level data modules in `src/services/market-data/` strictly decoupled from Zustand store modules. Pass viewport state through hook params / `useTradingStore.setChartViewportAnchor` from the coordinator hook (`useChartViewportController`) instead.

---

## 6. Viewport Synchronization & Timeframe Transition Gotchas

### A. Options Ordering in Lightweight Charts (`barSpacing` vs `setVisibleLogicalRange`)
- **Trap**: Applying `timeScale.applyOptions({ barSpacing, rightOffset })` after setting `setVisibleLogicalRange({ from, to })` causes Lightweight Charts to recalculate logical boundaries, displacing the pinned historical candle.
- **Fix**: Always apply `timeScale.applyOptions({ barSpacing, rightOffset })` **before** `timeScale.setVisibleLogicalRange({ from, to })`. This ensures the explicit logical range takes final precedence without displacement.

### B. High-Timeframe Multiplier Trap (e.g. `1d` $\to$ `30m`)
- **Trap**: On daily charts (`1d`), each candle spans 86,400s. Standard wheel zooming or slight panning easily shifts `scrollPos` by -3 to -10 bars (just a few days). A rigid threshold like `scrollPos >= -2` treats this normal view as historical, anchoring the chart 40 days in the past. In `30m` candles, 40 days is $\approx 1,920$ bars, causing unexpected network fetches and violent viewport flashes.
- **Fix**: Verify whether the latest candle index (`totalBars - 1`) is within the visible viewport bounds (`latestBarIdx >= lr.from - 10 && latestBarIdx <= lr.to + 50`) or within 30 bars of the right margin (`scrollPos >= -30 || lr.to >= totalBars - 30`).

### C. Pre-emptive Price Range Lock Before `setData`
- **Trap**: Calling `series.setData()` immediately triggers Lightweight Charts' internal auto-scaler if `autoScale` is enabled, causing a visible 1-frame price scale jump before post-data effects can run.
- **Fix**: Lock `chart.priceScale("right").applyOptions({ autoScale: false })` and apply `setChartPriceRange(chart, preservedPriceRange)` *synchronously before* `series.setData()`.

### D. Production Minification of Lightweight Charts Private Properties
- **Trap**: Relying on internal properties like `chart._private__chartWidget` works in development, but fails in Vite production bundles where Lightweight Charts is minified (e.g. `chart.aw` and `pane.$t`), causing price scale extraction to return `null` and fallback to resetting autoscale.
- **Fix**: Use the public API `candleSeries.coordinateToPrice(0)` (top) and `candleSeries.coordinateToPrice(paneHeight)` (bottom) with `chart.paneSize().height`. This provides an exact, reliable price range across all environments with zero private name dependencies.

### E. Time-Based Rightmost Candle Pinning Across Timeframes
- **Trap**: When switching timeframes (e.g., 1d to 30m), 1 bar represents 48x more time. Storing and restoring logical bar indices (`from`, `to`) causes the viewport to jump to completely different candles.
- **Fix**: Capture the exact timestamp of the rightmost visible candle (`lastVisibleTime`) and its margin offset (`rightMarginBars`). On the new timeframe, use `findClosestCandleIndex(data, lastVisibleTime)` to find the matching rightmost bar index, then compute `to = rightIdx + 1 + rightMarginBars` and `from = Math.max(0, to - visibleBars)`. Re-apply `barSpacing` immediately after to preserve the exact zoom ratio.

### F. Series `autoscaleInfoProvider` Locking
- **Trap**: Lightweight Charts' internal layout passes can re-trigger auto-scale even when `autoScale: false` is set on the price scale.
- **Fix**: In addition to setting `autoScale: false`, provide a custom `autoscaleInfoProvider` on the series returning `{ priceRange: { minValue: range.min, maxValue: range.max } }`. This makes the scale lock mathematically immutable.

### G. The Cross-Timeframe Historical Jumping Bug ("The Jump to Today")
- **Symptom**: A user scrolls back months or years into history on a higher timeframe (e.g. 4h in 2023). When switching to a lower timeframe (e.g. 30m), the chart suddenly jumps forward to the latest candle (today) instead of staying pinned on the historical candles.
- **Root Causes**:
  1. *Array Decoupling*: `TradingPage.tsx` previously passed `allCandles.length` instead of the live `allCandles` array to `useChartViewportController`. `useChartViewportController` only had `candles` from `useCandles` (the default ~2,000 live edge bars). When viewing older paginated history, `rightBarIdx` was larger than `candles.length`, causing lookups and `getChartTimeScaleState(chart, candles)` to clamp to `candles.length - 1` (today).
  2. *False Live Edge Trigger*: `isAtLiveEdge` checked `rightBarIdx >= totalBars - 2` without checking whether timestamps were actually live. With clamped indices, `isAtLiveEdge` false-triggered as `true`, setting `fromTime = 0` and `centerTime = 0`, forcing the chart into the live framing path.
  3. *Resolution Boundary Asymmetry*: Higher-timeframe bars (e.g. 4h) span 14,400 seconds. Anchoring solely to bar start time $T$ displaced the right edge on lower timeframes (e.g. 30m) by up to 7 bars (3.5 hours).
  4. *In-Flight Stale Data Consumption*: When switching timeframes, if TanStack Query had cached live edge data or an in-flight background query returned before the historical query resolved, `useRealtimeEffects` consumed the anchor against modern data.
- **Permanent Prevention Rules**:
  1. Always pass the active `allCandles: Candle[]` array into `useChartViewportController`. Use `displayCandles = allCandles.length > 0 ? allCandles : candles` for all index lookups and `getChartTimeScaleState`.
  2. Always enforce timestamp sanity: `isHistoricalTime = vrToSec > 0 && (nowSec - vrToSec > 86400 * 3)`. If the visible right edge is more than 3 days in the past, `isAtLiveEdge` MUST be `false`.
  3. Track `lastVisibleEndTime = candleAtRight.time + TF_SECONDS[oldTf]` and anchor on the new timeframe with `anchorTime = lastVisibleEndTime - TF_SECONDS[newTf]`.
  4. Guard anchor clearance in `useRealtimeEffects`: verify `Number(chartData[0]!.time) <= anchor.toTime + 86400 * 30`. If incoming data is stale live data while historical fetch is in-flight, retain the anchor and do not reframe until real historical data arrives.
  5. Apply `ts.applyOptions({ barSpacing, rightOffset })` BEFORE `ts.setVisibleLogicalRange({ from, to })` so options do not overwrite the logical range, and expand leftwards (`from = data.length >= 100 ? to - visibleBars : Math.max(0, to - visibleBars)`).
  6. Clear `allCandles` synchronously on `handleTimeframeChange` (and emit `[]` from `useCandlesMerge` when empty) and guard `useChartViewportController`'s forward-live-edge reset with `hasForwardExtendedToLive` so stale previous-timeframe `allCandles` (e.g. `4h` ending today) cannot clear `historicalTargetTime` right when `30m` historical bars resolve.

### H. Preserving User Chart Preferences (`autoScale = false`, Zoom Ratio & Candle Position)
- **Rules**:
  1. **Auto-Scale Stays Disabled**: Never enable `priceScale("right").applyOptions({ autoScale: true })` when pruning/hiding indicators or on `isNewChart` in `useIndicators.ts`. Momentary symbol-switch framing in `useRealtimeEffects.ts` / `chartFraming.ts` must restore `autoScale: false` whenever `!chartPrefs.autoScale`.
  2. **Hide/Show Indicators Never Moves Candles**: Visibility toggles (`VOL`, built-ins, and Pine forecast indicators via `hadForecastRef`) must not alter `rightOffset`, `setVisibleLogicalRange`, `autoScale`, or recreate `ChartPanel` `colors`.
  3. **Zoom Ratio Persists Across Coin Switches**: `useChartLifecycle.ts` captures `barSpacing`, `visibleBars`, and `rightOffset` via `captureTimeScaleOnUnmount` before destroying the old chart, and `resolvePreservedTimeScale` + `frameLatestCandles` (unclamped `from = to - visibleBars` when `barCount >= 100`) preserve exact zoom on the new symbol.
  4. **Cross-Coin Sub-Chart Invalidation**: `SeriesState` (`seriesUpdate.ts`), `timePriceMap` (`useIndicatorCalculation.ts`), and overlay `setOrAdd` (`useIndicators.ts`) must fingerprint `firstBarTime`, `firstBarClose`, and parameter keys so switching coins with identical timestamps/bar counts performs a full `setData(...)`.

---

## 4. Pine Script Engine & Compatibility Gotchas

### A. Pine Script v4 Compatibility & `ClosedWorldViolation`
- **Trap**: Thousands of popular indicators in circulation use Pine Script v4 syntax (`//@version=4`, `study(...)`, untyped `input(...)`, and global built-ins like `rsi(...)`, `macd(...)`, `pivothigh(...)`). PineTS strictly rejects version 4. Furthermore, PineTS's `ClosedWorldVerifier` throws `ClosedWorldViolation: Undeclared identifier` if a nested expression inside a series index (e.g. `close[array.get(all_divs, x)]`) fails AST variable scoping.
- **Fix**:
  1. `pineMigrator.ts` automatically transpiles v1–v4 code into v5: upgrades headers, namespaces technical functions to `ta.*`, math to `math.*`, string conversions to `str.tostring`, and infers typed inputs (`input.int`, `input.float`, `input.bool`, etc.).
  2. Series history indexing expressions containing function calls (e.g. `[array.get(...)]` or `[ta.barssince(...)]`) are automatically hoisted into temporary local variables (e.g. `__h_idx_0 = ...`) immediately prior to the statement, ensuring 100% clean compilation and scoping in PineTS.

### B. Multi-Line Label Canvas Rendering
- **Trap**: Pine Script indicators (such as multi-indicator divergence monitors) generate multi-line labels separated by `\n` (e.g. `"Hist\nRSI\nStoch\nOBV\n7"`). The standard HTML5 2D Canvas `fillText()` method does not process newline characters, resulting in broken or single-line rendering.
- **Fix**: In `PineFgRenderer` (`pine-renderer-primitive.ts`), all label strings are split by `\n`. The renderer computes the maximum line width and total badge height (`lines.length * lineHeight + 4`), draws the background rounded rectangle, and renders each line centered vertically and horizontally.

---

## 5. Test Environment Gotchas

### A. Node 26 Global `localStorage` Shadows jsdom
- **Trap**: Node 26 defines `globalThis.localStorage` as a non-writable, configurable own property with value `undefined` unless `--localstorage-file` is passed. Vitest's jsdom environment does not override existing globals, so stores that read storage at module load throw `Cannot read properties of undefined (reading 'getItem')`, and a whole test file reports "Failed Suites (0 tests)".
- **Fix**: One in-memory `Storage` shim in `src/__tests__/setup.ts`, installed only when `typeof globalThis.localStorage === "undefined"` (for both `localStorage` and `sessionStorage`). Never add per-test guards; the setup file is the single fix point.

### B. `AbortSignal` Mismatch Between Node Fetch and jsdom
- **Trap**: jsdom provides its own `AbortController`/`AbortSignal`, while `fetch` is Node's undici, which rejects a jsdom signal with `TypeError: RequestInit: Expected signal ... to be an instance of AbortSignal`.
- **Rule**: Unit tests must not perform real network I/O. Mock the transport at the module boundary; keep live calls for a scoped integration check. If the messages come from a deliberately failing-path test, assert the retry/fallback behaviour instead of suppressing the log.

### C. Value-Free Tests Let Sign/Quantile Bugs Through (mutation spot-check, 2026-12)
- **Trap**: `compute_drawdown_series` was only ever called to feed the Sharpe test, so flipping the drawdown sign passed all 164 backend tests. `_quantiles_dict` had no assertion on which percentile maps to which key, so `p5` reading `q[4]` (the 95th) also passed. `backtest/universe.py` (`available_symbols_at_start`, `assert_symbol_in_universe_at_start`) had no test at all.
- **Rule**: when a test touches a money/risk function, assert one known value, not just that the call succeeds. Regression tests: `test_polish_audit.py::test_drawdown_series_reports_positive_drop_from_running_peak`, `test_phase5_research_and_sandbox.py::test_monte_carlo_quantile_dict_maps_p5_to_the_5th_percentile`, `test_universe_survivorship.py`.

---

## 6. Radix UI Modal & Pointer-Events Gotchas

### A. Duplicate `@radix-ui/react-dismissable-layer` Leaves `body { pointer-events: none }`
- **Symptom**: Opening Chart Settings from `ChartContextMenu` and closing it left `document.body.style.pointerEvents = "none"`, blocking all clicks across the terminal. Nested `ColorPicker` `Popover`s inside `ChartSettingsDialog` were also blocked.
- **Root Cause**:
  1. `@radix-ui/react-tooltip@1.2.9` pinned `@radix-ui/react-dismissable-layer@1.1.12` at the root of `node_modules`, forcing `@radix-ui/react-dialog`, `@radix-ui/react-menu`, `@radix-ui/react-popover`, and `@radix-ui/react-select` to install separate nested copies of `1.2.5`, each with its own `DismissableLayerContext` and `originalBodyPointerEvents` state.
  2. `ChartContextMenu`'s `DropdownMenuItem.onSelect` fired inside `ReactDOM.flushSync` before `rootContext.onClose()`, so `ChartSettingsDialog` mounted while `body.style.pointerEvents === "none"` and saved `"none"` as `originalBodyPointerEvents`, restoring `"none"` on close.
- **Fix & Rule**:
  1. Keep `@radix-ui/react-tooltip` (`^1.5.1`) aligned on `@radix-ui/react-dismissable-layer@1.2.5` and `@radix-ui/react-portal@1.3.1` so all Radix primitives share one deduplicated `DismissableLayerContext` (`npm ls @radix-ui/react-dismissable-layer` shows `deduped`).
  2. In `ChartContextMenu.tsx`, close the menu (`onClose()`) and defer dialog-opening actions (`afterMenuClose` via `window.setTimeout(fn, 0)`) so the menu's `DismissableLayer` tears down before the modal mounts.

