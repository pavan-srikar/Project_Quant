# UI Restyle Plan — Compact-Enterprise Terminal (Direction B)

> **Status:** Plan (no code changed). Created 2026-12-23.
> **Scope:** Kill the remaining "vibecoded slop" on top of the completed Radix/shadcn migration (`ui-migration-plan.md`). The primitives already exist and are good; the feature files still hand-roll buttons, hex colours, arbitrary font sizes, and ad-hoc surfaces. This plan standardises **one strict design system** (compact density, token-only colour, named type/height/radius/shadow scale) and drives it through ~59 raw-button files without touching the chart canvas.
> **Repo law this plan obeys:** `AGENTS.md` (§3 300-line cap, §4 chart invariants — UI-only, §5 verification gate, §6 anti-slop, §7 doc sync), `docs/DESIGN_SYSTEM.md` (reuse-first, tokens-only, compact density), `docs/testing/TESTING.md` (Layer A/B, scope_check), `docs/testing/FEATURE_MAP.md` (owners + blast radius).

## 0. Verified starting facts (measured from disk, 2026-12-23)

Counts below are my own measurements. Where a grep is a lower bound (truncated), the parent's exact figure is noted in brackets — the orders of magnitude all agree.

| Fact | Measured |
| :--- | :--- |
| Files importing the shared `Button` primitive | **17** (exact) |
| Files containing raw `<button>` | **51+** [parent: 59 files / 163 elements] |
| Raw `<input>` elements | **57 across 27 files** (exact) |
| Arbitrary hex utilities `(bg\|text\|border\|ring\|from\|to\|via)-[#…]` | **249+** lines [parent: 445] |
| `neutral-*` / `gray-*` / `slate-*` utilities (second colour system) | **225 lines across 42 files** [parent: 219 neutral-*] |
| Arbitrary text sizes `text-[9px\|10px\|11px]` | **154+** lines [parent: 234] |
| `rounded-xl/2xl/3xl` one-offs | **36 across 26 files** [parent: 39] |
| `shadow-2xl/xl/[…]` custom shadows | **28 across 23 files** [parent: 23] |
| No-op `animate-in / fade-in / zoom-in / slide-in-from` | **2 files**: `SymbolAndChartTypeCapsule.tsx`, `bottom-indicators/IndicatorContextMenu.tsx` (exact) |
| `tabular-nums` usage | **2 files** only (`MarketClosedBanner.tsx`, `chart/PriceAxisCountdown.tsx`) |
| `--panel-header` and `--glow` tokens in `theme.css` | **Defined but NOT mapped** in `tailwind.config.js` (dead tokens) |
| Chart/indicator colours duplicated as hex in TS | `src/hooks/useIndicatorSettings.ts`, `src/lib/indicators/registry.ts`, `src/lib/colorUtils.ts` (default `#2962ff`), `ChartPanel.tsx` (VOL `#26a69a`/`#ef5350`), `ChartLegendHeader.tsx`, `useIndicatorChart.ts` (`#131722`/`#2a2e39`), `useChartContextMenuActions.ts`, `ChartTypeSettingsModal.tsx` |

### Confirmed test landmines (read, not assumed)

- `src/__tests__/button.test.tsx` asserts `size="sm"` renders `h-7` and `variant="destructive"` renders `"destructive"`. **Plan keeps `sm = h-7`** so this test stays green.
- `tests/e2e/smoke.spec.ts` queries bottom tabs by `role="tab"`, the sidebar Backtester by `role="button"`, timeframe buttons by `role="button"` (exact `"5m"`/`"1m"`), a `button` containing text `"BTCUSD"`, `getByTestId("tab-all")`, and `getByPlaceholder(/Search crypto symbols/)`. No class-name assertions — restyle must only preserve **roles + accessible names + testids**.
- `src/__tests__/watchlistUi.test.tsx` relies on `data-testid` (`flag-watchlist-symbol`, `remove-watchlist-item`, `symbol-active-indicator`, `symbol-change-tag`, `data-watchlist-symbol`, burger-menu ids) and placeholder `"Watchlist name..."`. Preserve all of them.
- `src/__tests__/tickRenderIsolation.test.tsx` asserts `WatchlistSymbolRow` render isolation — keep `memo` and do not add tick-subscribing context.

### Pre-existing code smells found during audit (out of scope, must not worsen)

- `src/pages/trading-page/TradingMainArea.tsx` already carries `activeIndicators: any[]` and `allCandles as any`.
- `components.css` forces **`min-height: 44px` (≤768px) and `min-height: 36px` (≤767px)** on buttons/links and **`font-size: 16px !important`** on inputs — compact density is silently overridden on mobile today.

---

## 1. Critique of the parent's 5-step outline

The parent's outline (lock tokens → strip hex/neutral/arbitrary sizes/radii/shadows → replace raw buttons/inputs with primitives + icon convention → add PanelHeader/Toolbar/Section/empty-state/skeleton shell pieces → per-screen QA) is **directionally correct but under-specified** in three places, and it misses several blind spots. The outline is kept; the specifics below are the plan.

**Where the outline is right:** token-first sequencing, a strict icon-button convention, and explicit shell primitives are all correct instincts for killing class soup.

**Where it needs correction:**

1. **"Strip hex/neutral" is incomplete without a guard.** Manual stripping across 59 files will regress the moment someone writes `bg-[#…]` again. The plan adds a `scripts/forbidden-classes.mjs` guard (wired into `scope_check.mjs`) + an eslint `no-restricted-syntax` for arbitrary value classes, so this is enforced not re-audited.
2. **The neutral-*/gray-*/slate-* system (225 lines) is a second, hard-coded colour system.** It does not respond to `.light`. "Strip hex" alone leaves a parallel palette. These must be *mapped to tokens*, not just deleted.
3. **"Replace raw buttons with primitives" is only half the slop.** The bigger visual noise is ad-hoc hover/active surfaces (`hover:bg-[#2a2e39]`, `hover:bg-[#181c28]`, `bg-[#2962ff]/20`) and inconsistent focus/disabled states. Buttons, rows, and rails need a tokenised **interaction surface** system, not just a `<Button>` swap.
4. **"Add PanelHeader/Toolbar/Section/skeleton" is over-broad.** Per `DESIGN_SYSTEM.md` §5, primitives must be justified by ≥2 real uses, not added speculatively. Skeleton and Section have no concrete repeated pattern today — skip them. Toolbar, IconButton, EmptyState, and PanelHeader **do** recur (measured) and are added. This keeps us anti-slop.
5. **Density belongs in `cva` sizes, not a density token.** A `--density`/`--control-h` CSS variable can't compose with per-control text size and padding (a 28px button needs 12px text + tighter padding; a global scalar can't express that). The plan standardises a fixed height tier (28/32/36) baked into each primitive's `cva` sizes.

## 1b. Blind spots (not in the parent's outline)

1. **Mobile tap-target rules will silently veto compact heights.** `components.css` sets `min-height: 36px`/`44px` on buttons and `font-size: 16px !important` on inputs under 768px. Restyling desktop to 28px controls will not reach mobile until these rules are reconciled (Phase 6). Compact *desktop* + touch-friendly *mobile* are two targets, not one.
2. **`global.css` base input fallback differs from the `Input` primitive.** The base rule is `px-2.5 py-1.5` (no `h-7`), the primitive is `h-7 px-2`. The 27 files still using raw `<input>` render at a *different* density than primitive inputs. Both must be normalised in the same change.
3. **Chart colours are hex in TS, not CSS tokens.** `useIndicatorSettings.ts`, `indicators/registry.ts`, `colorUtils.ts` (default `#2962ff`), `ChartPanel.tsx` VOL colours, and `ChartLegendHeader.tsx` all hard-code the same `#2962ff`/`#0ecb81`/`#f6465d`/`#2a2e39`/`#1e222d` values that the UI tokens define. These are **out of scope** (canvas subsystem) but must not drift: if the plan changes an accent value, the TS palette must be updated in the same commit or the chart desyncs. Add a doc cross-reference (Phase 0).
4. **No visual regression tests exist.** The only browser test is a boot smoke. Manual before/after screenshots (§5) are the only safety net; consider a 5-shot Playwright screenshot baseline as a follow-up (open question).
5. **The hex regex must catch more than `bg|text|border`.** `divide-[#131722]`, `border-t-[#2962ff]`, `shadow-[0_0_8px_rgba(41,98,255,0.7)]`, `fill-rose-500`, `text-rose-400` are all slop that a narrow hex grep misses.
6. **`hover:bg-accent hover:text-accent-foreground` on ghost/outline buttons turns them fully blue on hover.** That is a hover *state*, not an *accent use* — enterprise terminals use a soft tint. Needs a new `--accent-soft` token (see §2).
7. **Light theme is unverified.** Every new token needs a `.light` value, and there is no light-theme toggle test — the risk of shipping a dark-only restyle is real.
8. **Height changes cause overflow/bubble layout shifts.** The symbol capsule is a fixed `h-9`; resize handles and splitter math assume current control heights. Dropping controls from 36px→32px changes measured layout — no visual test catches a bubble/overflow.
9. **`shadow-2xl` on compact dropdowns is visually heavy for a terminal.** Enterprise terminals use hairline borders + a subtle elevation, not heavy drop shadows. The "active indicator" glow (`shadow-[0_0_8px_rgba(41,98,255,0.7)]`) needs a tokenised `--shadow-glow`.
10. **`--glow` and `--panel-header` are dead tokens** (defined in CSS, unmapped in Tailwind) — evidence the token layer itself drifted. Map or delete them.

---

## 2. Target token system (Direction B — compact enterprise)

All values mapped onto the existing HSL CSS-var scheme; **dark and light stay in sync**. New variables go into `theme.css` (`:root` + `.light`) and `tailwind.config.js`.

### 2.1 Type scale (kill arbitrary sizes)

Add `fontSize` tokens; **delete** `text-[9px]` and `text-[11px]` everywhere (consolidate up for legibility — a terminal should not render 9px text).

| Token | Size / line-height | Replaces |
| :--- | :--- | :--- |
| `text-2xs` | `10px / 1.25` | `text-[9px]` tags (PERP, category, quick-trade), `text-[10px]` badges/labels/hints |
| `text-xs` | `12px / 1.5` | `text-[11px]` numeric cells, `text-[10px]`/`text-[11px]` table headers, default body |
| `text-sm` | `13px / 1.5` | dialog titles, panel headers |
| `text-base` | `14px / 1.5` | primary reading, section titles |
| `text-lg` | `16px / 1.4` | (rare) page headers |

Net effect: the ~234 arbitrary sizes collapse to 4 named sizes. **Numeric cells add `tabular-nums`** (built-in utility) so aligned prices/PnL stop jittering.

### 2.2 Control height tier (density via `cva`, not a token)

One fixed ladder, baked into every primitive's sizes:

| Tier | Height | Use |
| :--- | :--- | :--- |
| `sm` / compact | **28px** (`h-7`) | toolbars, table rows, dense panels, icon buttons |
| `md` / default | **32px** (`h-8`) | forms, panels, secondary actions |
| `lg` | **36px** (`h-9`) | primary CTAs (Buy/Sell), dialog footer confirm |

- Button: `default` moves `h-9 → h-8`; `sm` stays `h-7` (preserves `button.test.tsx`); `lg` `h-10 → h-9`; `icon` `h-8 w-8 → h-7 w-7`.
- Select/Input: stay `h-7`. TabsList `h-8`, trigger `h-7`.

### 2.3 Radius

Set `--radius: 0.375rem` (6px). Then `rounded-lg = 6px` (panels, cards, dropdowns), `rounded-md = 4px` (buttons, inputs, selects), `rounded-sm = 2px`. **Delete** all `rounded-xl/2xl/3xl` (36 occurrences → `rounded-lg`). Active-dot / pill affordances keep `rounded-full`.

### 2.4 Shadows & glow (flat + hairline, one elevation)

Delete `shadow-2xl/xl` and every custom `shadow-[…rgba(…)]`. Add two tokenised shadows:

| Token | Value (dark) | Use |
| :--- | :--- | :--- |
| `--shadow-panel` | `0 4px 12px -2px hsl(224 28% 4% / 0.6)` | floating surfaces: dropdowns, popovers, dialogs |
| `--shadow-glow` | `0 0 8px hsl(var(--glow) / 0.55)` | active indicator bar, armed tool |

Keep `shadow-sm` for the active-tab / pressed affordance. Tailwind `boxShadow` gets `panel: "var(--shadow-panel)"`, `glow: "var(--shadow-glow)"`.

### 2.5 Surface layers (fix the flat gray stack)

Today `card = secondary = panel-header = #1e222d` and `muted = border = #2a2e39` — no distinction between app chrome and elevated surfaces. Add:

| Token | Dark HSL | Light HSL | Purpose | Tailwind class |
| :--- | :--- | :--- | :--- | :--- |
| `--panel` | `224 20% 13%` (`#181c24`) | `210 40% 98%` | app chrome: right sidebar, bottom panel, toolbar background | `bg-panel` |
| `--panel-header` (map existing) | `224 20% 15%` | `210 40% 96%` | section headers | `bg-panel-header` |
| `--surface-hover` | `224 15% 19%` (`#2a2e39`) | `214 32% 91%` | row/button hover, replaces `hover:bg-[#2a2e39]` / `hover:bg-[#181c28]` | `bg-surface-hover` |
| `--accent-soft` | `224 100% 58% / 0.14` | `168 80% 38% / 0.12` | hover tint + armed/selected tint, replaces `bg-[#2962ff]/15`, `bg-[#2962ff]/20`, `hover:bg-accent` | `bg-accent-soft` |
| `--glow` (map existing) | `224 100% 58%` | `168 80% 38%` | accent glow source | (used by shadow-glow) |

### 2.6 Borders & accent

- Keep `--border` but stop using raw `border/50`, `border/60`, `border-[#2a2e39]` opacities. Add `--border-subtle` = `224 15% 24%` (dark) / `214 32% 91%` (light) for inner dividers → `border-subtle`.
- Accent split: `--accent` = active/selected text & icons (keep `#2962ff` blue); `--accent-soft` = hover/selected backgrounds (above); `--primary` = filled primary buttons (unchanged `#2962ff`).
- Fix Button `ghost`/`outline` hover: `hover:bg-accent-soft hover:text-foreground` (NOT `hover:bg-accent hover:text-accent-foreground`).

### 2.7 What gets deleted

- Arbitrary colours: all `(bg|text|border|ring|divide|from|to|via|shadow|stroke|fill|outline|placeholder)-[#…]` and `shadow-[…rgba(…)]`.
- Second colour system: all `neutral-*`/`gray-*`/`slate-*` utilities → mapped to `foreground`/`muted-foreground`/`surface-hover`/`border`.
- All `text-[9px]`, `text-[11px]`, `text-[10px]` (→ named sizes).
- All `rounded-xl/2xl/3xl`, all `shadow-2xl/xl`, all custom shadows.
- The two no-op `animate-in/fade-in/zoom-in/slide-in-from` files (delete the classes; no `tailwindcss-animate`).
- Tailwind `rose-*` / semantic hex (e.g. `fill-rose-500` hearts) → mapped to `sell`/`destructive` where they mean "danger", or a documented semantic token.

---

## 3. Primitive changes (exact specs, 300-line impact)

All in `src/components/ui/`. None approaches 300 lines. `button.tsx` is the only one that changes public classes; `sm = h-7` is preserved for the test.

### 3.1 `button.tsx` (edit — ~90 lines after)

- `cva` base: keep, but focus ring → `focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0`; add `disabled:opacity-40` (today it's 50; 40 for a terminal) — *flag as optional*.
- `variant` changes: `ghost: "hover:bg-accent-soft hover:text-foreground"`; `outline: "border border-border bg-panel hover:bg-accent-soft hover:text-foreground"`; `secondary: "bg-secondary hover:bg-surface-hover"`.
- `size` changes: `default: "h-8 px-3 text-xs"`; `sm: "h-7 px-2.5 text-xs"` (unchanged `h-7`); `lg: "h-9 px-5 text-sm"`; `icon: "h-7 w-7"`.
- Icon sizing convention (documented, not a new prop): 28px controls use `[&_svg]:size-3.5`; 32px use `[&_svg]:size-4`. Bake `[&_svg]:size-3.5` into the base so every Button icon is uniform, override with `className` for large.
- `buy/sell/success/warning` variants: keep `text-white`, add `hover:opacity-90`.

### 3.2 New `icon-button.tsx` (add — ~45 lines)

Justified: the single biggest raw-button cluster is the square icon button with active + hover states (`p-1.5 rounded-md hover:bg-surface-hover` + `bg-accent-soft text-accent` when active), repeated across `ToolButton`, `RailButton`, watchlist rows, colour picker, chart badge actions.

```tsx
<IconButton size="sm" active={isActive} title="…"><Icon/></IconButton>
```
- `cva` base `inline-flex items-center justify-center rounded-md text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40 [&_svg]:size-3.5`.
- `size`: `sm` = `h-7 w-7`, `md` = `h-8 w-8`.
- `active` (boolean via `data-active`): `bg-accent-soft text-accent`.
- hover: `hover:bg-surface-hover hover:text-foreground`.
- `title` → rendered as `aria-label` + `title` (accessibility + existing tooltip behaviour preserved).

### 3.3 `badge.tsx` (edit — minor)

`text-[10px] → text-2xs`; `rounded → rounded-sm`. Variants already tokenised — unchanged.

### 3.4 `input.tsx` (edit — minor)

Keep `h-7 px-2 text-xs`; add `tabular-nums` only via className (numeric call sites); add `focus-visible:ring-1` already present. **Sync `global.css` base input rule** to `h-7 px-2 text-xs` so raw `<input>` fallback matches.

### 3.5 `select.tsx` (edit — minor)

Trigger `h-7` stays; `bg-secondary → bg-panel`; chevron `h-3.5` stays. Content `rounded-md` stays.

### 3.6 `table.tsx` (edit — minor)

`TableHead` `text-[11px] → text-xs tabular-nums` (keep `uppercase tracking-wider`); `TableCell` add `[&:has(.num)]` no — instead document: numeric cells pass `className="font-mono tabular-nums"`. `TableRow` `hover:bg-muted/40 → hover:bg-surface-hover/40`.

### 3.7 `tabs.tsx` (edit — minor)

`TabsList` `bg-muted` stays; `TabsTrigger` `px-2.5 py-1 text-xs → h-7 px-2.5 text-xs`; active `data-[state=active]:bg-card data-[state=active]:shadow-sm` stays.

### 3.8 `dialog.tsx` (edit — minor)

Content `sm:rounded-lg` (already) → `rounded-lg` (6px via token); overlay stays; close button becomes `<IconButton>` internally or keeps `p-0.5` — keep as-is but `h-4 w-4 → size-3.5`.

### 3.9 New `toolbar.tsx` (add — ~35 lines)

Justified: `ChartToolbar`, drawing rails, bottom-panel header, and dialog footers all repeat `flex items-center gap-1.5 px-3 py-1.5 border-b border-subtle bg-panel`.

```tsx
<Toolbar>…</Toolbar>            // the strip
<ToolbarGroup>…</ToolbarGroup>   // logical cluster
<ToolbarSeparator />             // h-4 w-px bg-border-subtle mx-1
```

### 3.10 New `panel-header.tsx` (add — ~30 lines)

Justified: `OrderPanelHeader`, watchlist header, `BottomPanel` header, indicator pane header repeat `flex items-center justify-between px-3 py-2 border-b border-subtle bg-panel-header` with a title + right actions.

```tsx
<PanelHeader title="Orders" right={<…/>} />
```

### 3.11 New `empty-state.tsx` (add — ~35 lines)

Justified: watchlist empty, orders/positions empty, backtester empty, DOM empty all repeat a centred icon + muted message block.

```tsx
<EmptyState icon={Inbox} title="No open orders" description="…" />
```

### Deliberately NOT added (anti-slop)

- `Section` — existing `Card` + spacing already covers it; no distinct recurring markup.
- `Skeleton` — loading is currently spinner/text; no shimmer pattern exists; add only if a real skeleton design is requested.

---

## 4. Ordered phases (each independently revertable)

One commit per folder. Every phase is a **shared/cross-subsystem** change (`src/components/ui/` + `src/styles/` + N feature folders), so each runs the full Layer A gate **plus** `test:e2e` **plus** Layer B fresh-context review (`node scripts/scope_check.mjs` will exit 1 — expected and declared).

### Phase 0 — Token foundation (no feature files)

**Files:** `src/styles/theme.css`, `src/styles/global.css`, `src/styles/components.css`, `tailwind.config.js`, `docs/ARCHITECTURE.md` (no), `docs/DESIGN_SYSTEM.md` §3, `docs/UI_AND_STYLING.md` §3.

**Changes:** add §2 tokens (`--panel`, `--panel-header`, `--surface-hover`, `--accent-soft`, `--border-subtle`, `--shadow-panel`, `--shadow-glow`; map `--glow`), `fontSize` 2xs, `borderRadius` 6px, `boxShadow.panel/glow`; sync `global.css` base input to `h-7 px-2 text-xs`; add a **colour cross-reference note** mapping chart TS hex → UI token (so the two never desync). Do **not** change any feature file yet.

**Acceptance:** `npm run build` green; app visually identical except radius/shadows (deliberate); no feature file edited.

**Rollback:** revert commit (pure CSS/config).

### Phase 1 — Primitive re-skin + new primitives

**Files:** `src/components/ui/{button,icon-button,badge,input,select,table,tabs,dialog,toolbar,panel-header,empty-state}.tsx`, `src/__tests__/button.test.tsx` (add `icon`/`h-7` cases only if needed), `docs/DESIGN_SYSTEM.md` §2, `docs/UI_AND_STYLING.md` §1, `docs/testing/FEATURE_MAP.md` (no owner change; note new files).

**Changes:** §3 edits + new `icon-button`, `toolbar`, `panel-header`, `empty-state`. Public `Button` classes for `default`/`lg`/`icon` change size — verify no test asserts them (only `sm h-7` is asserted).

**Acceptance:** `button.test.tsx` green; full gate + e2e + Layer B.

### Phase 2 — Top-visible surfaces (what the user sees first)

**Files (grouped by folder = one commit each):**
- Chart toolbar: `src/pages/trading/chart-toolbar/{ChartToolbar,SymbolAndChartTypeCapsule,TimeframeSelector,DrawingToolsDropdown,PluginsDropdown,RightPanelSelector,AlpacaFeedSwitch,ToolButton,IndicatorMenuRow}.tsx`
- Right panel / order: `src/pages/trading/order-panel/{OrderPanel,OrderPanelHeader,OrderSideSelector,OrderQuantityInput,OrderRiskAnalysis}.tsx`
- Watchlist: `src/pages/trading/watchlist/{WatchlistPanel,WatchlistSymbolRow,WatchlistBurgerMenu,WatchlistTabBar,WatchlistNameEditor}.tsx`
- Shell: `src/pages/trading-page/TradingMainArea.tsx` (resize handle only)

**Changes:** raw `<button>` → `Button`/`IconButton`; hex + neutral → tokens; `h-9` capsule → `h-8`; preserve `data-testid`s, the `"BTCUSD"` accessible name, and `role`. **Design judgement needed:** `SymbolAndChartTypeCapsule` (pill → `Toolbar` + `Button asChild`/`DropdownMenu`; must keep the `"BTCUSD"` button name), `WatchlistSymbolRow` (B/S quick-trade, flag, remove → `IconButton`/`Button size="sm"`), `OrderPanel` Buy/Sell CTA (`Button size="lg" variant="buy/sell"`, keep `disabled` logic).

**Acceptance:** smoke.spec.ts green (roles/names/testids/placeholder intact); watchlistUi.test.tsx green; tickRenderIsolation.test.tsx green; zero new `any`; no hex/neutral left in these files.

### Phase 3 — Bottom panel + tables + mobile

**Files:** `src/pages/trading/bottom-panel/{BottomPanel,BottomPanelTabBar,OrdersTab}.tsx`, `src/pages/trading/{PositionsTable,OrdersTable,TradeHistoryTable,DOMPanel}.tsx` (paths as measured), `src/components/mobile-trading/{MobileOrderTab,MobilePositionsTab,MobileSymbolSelector,MobileAccountBar,MobileTradingPanel}.tsx`, `src/pages/trading-page/MobileTradingSection.tsx`.

**Changes:** table numeric cells `font-mono tabular-nums`; PnL pills → `<Badge variant>`; cancel/TP-SL buttons → `Button size="sm"`; mobile tabs already `role=tab`. **Design judgement:** `PositionsTable` TP/SL inputs (keep `Input` + `tabular-nums`); `MobileOrderTab` touch sizing — do **not** shrink below the `components.css` minimums (reconcile in Phase 6).

**Acceptance:** e2e green (tabs still `role=tab`); `livePnl`/`tradingUtils` scoped tests green; no hex/neutral.

### Phase 4 — Dialogs, settings, colour picker, symbol search

**Files:** `src/components/indicator-settings/{IndicatorSettingsModal,IndicatorStyleTab,IndicatorInputsTab,IndicatorVisibilityTab,PineScriptInputsSection,PineScriptStyleSection,EmaSlotsSection,NumberStepper}.tsx`, `src/components/color-picker/{ColorPicker,RgbPickerPanel}.tsx`, `src/components/trading-dialogs/**`, `src/components/symbol-search/{SymbolSearchModal,SymbolSearchResultRow,CategoryFilterBar}.tsx`, `src/pages/trading/chart-settings/**`, `src/pages/trading/drawing-overlay/**`.

**Changes:** raw buttons/inputs → primitives; steppers → `Button size="icon"` + `Input`; colour swatches stay native but tokenised; **do not touch canvas painting** in `drawing-overlay` — only the DOM shell.

**Acceptance:** `indicators`/`pinescript`/`watchlist`/`searchResults` scoped tests green; dialogs keep Escape + scroll-lock; no hex/neutral.

### Phase 5 — Backtester + remaining chrome

**Files:** `src/pages/trading/backtester/{BacktesterView,BacktesterPanel,StrategyRunForm,MonteCarloView,PortfolioFrontierPanel,MultiAssetBridgeTab,LiveRiskOpsTab,DownloadDataDialog,DownloadProgress,CoverageBar,PythonScriptModal}.tsx`, `src/pages/trading/{FeedStatusBanner,MarketClosedBanner}.tsx`, `src/components/ConnectionIndicator.tsx`, `src/pages/trading/chart/{ChartLegendHeader,MarketStatusPill,ChartIndicatorBadges,PriceAxisCountdown}.tsx` (DOM overlay only), `src/pages/trading/ObjectTreePanel.tsx`.

**Acceptance:** `feedStatusBanner`/`tradingUtils`/`uiShell` scoped tests green; no hex/neutral.

### Phase 6 — Regression guard + final sweep + mobile reconcile

**Files:** `scripts/forbidden-classes.mjs` (new), `scripts/scope_check.mjs` (wire it in), `eslint.config.js` (add `no-restricted-syntax` for `[#…]`/`[Npx]` arbitrary classes), `src/styles/components.css` (reconcile mobile min-heights with compact density: keep 44px touch floor on `<44px` controls via a `.touch-lg` exception or accept the override), delete the two no-op `animate-in` files' classes, `docs/DESIGN_SYSTEM.md` §6 (forbidden patterns), `docs/testing/FEATURE_MAP.md` (tooling owner note).

**Changes:** guard script greps `src/` for the forbidden set (§2.7) and fails CI if non-zero (with a same-line allowlist for the chart TS palette, which is intentionally hex). Final sweep: `rg` the whole `src/` for hex/neutral/arbitrary sizes — expect only the documented chart TS palette and `colorUtils.ts` fallback remain.

**Acceptance:** `node scripts/scope_check.mjs` exit 0 for a clean tree; `npm run build` green; guard script red on a deliberately-planted `bg-[#fff]` (probe, not committed).

**Rollback:** revert commit (guard is additive; if it over-reports, relax the allowlist).

---

## 5. Visual QA checklist (before/after screenshots)

Screenshot every state **before** (baseline) and **after** each phase; store under `docs/architecture-upgrade/screenshots/<phase>/<name>.png`. Layer B reviewer re-captures the after-shots.

| # | Screen / state | What to verify (pass criteria) |
| :--- | :--- | :--- |
| 1 | Trading main area (default BTCUSD, dark) | Chart canvas intact; toolbar `h-8` capsule; no hex/neutral; no bubble/overflow; resize handle aligned |
| 2 | Bottom panel → Positions tab | `tabular-nums` aligned prices; PnL `Badge buy/sell`; TP/SL inputs `h-7` |
| 3 | Bottom panel → Orders tab | cancel buttons `Button sm`; no raw button |
| 4 | Bottom panel → Trade History tab | header `text-xs uppercase`; net PnL aligned |
| 5 | Watchlist panel | rows hover `bg-surface-hover`; active row accent bar uses `shadow-glow`; B/S hover reveal intact |
| 6 | Symbol search dialog (placeholder focus) | input `h-7 text-xs`; focus ring visible; Escape closes |
| 7 | Order panel | Buy/Sell CTA `Button lg buy/sell`; quantity/TP/SL inputs aligned; risk analysis tokens |
| 8 | Indicator settings modal + colour picker | dialog `rounded-lg` 6px; swatches + steppers primitised; focus ring |
| 9 | Chart right-click context menu | menu `shadow-panel` hairline; icons `size-3.5`; no hex |
| 10 | Backtester view | toolbar + forms tokenised; download dialog `rounded-lg` |
| 11 | Chart settings dialog (tabs) | `Tabs` `h-7` trigger; candle colour picker tokens |
| 12 | Mobile ~390px (mobile order drawer + account bar) | tap targets ≥44px; inputs 16px (no iOS zoom); no clipped compact controls |
| 13 | Light theme (if kept) | `.light` on `<html>`; contrast on `--accent-soft`/`--surface-hover`/`--panel`; no dark-only residue |

**Fail =** any raw `bg-[#…]`/neutral utility, any text below `text-2xs`, any `rounded-xl+`, any `shadow-2xl`, any misaligned numeric column, any clipped control, any focus ring missing.

---

## 6. Open questions for the user (decision-shaped)

1. **Accent colour:** keep TradingView blue `#2962ff` (current) vs muted enterprise indigo (e.g. `238 45% 55%`)? Affects `--primary`/`--accent`/`--glow` and the chart TS palette (must move together).
2. **Radius:** 6px (recommended, tight terminal) vs 8px (current)? One value for `--radius`.
3. **Control height tier:** confirm 28/32/36 (sm/md/lg) as the fixed ladder, vs the current 28/36/40.
4. **Type scale:** keep an 11px numeric tier as a named token, or consolidate to 10/12/13/14 (recommended — bumps 9→10 and 11→12)?
5. **Font family:** keep Inter + JetBrains Mono, or add Geist / IBM Plex (Sans/Mono)? New package needs explicit approval.
6. **Migration waves:** restyle all 59 files in waves (recommended, Phases 2–5) vs top-visible screens first then stop?
7. **Codemod:** is an automated codemod (AST/class-regex over the 59 files) allowed for the mechanical hex→token swaps, or strictly manual per-folder batches? (Manual recommended — semantic mapping needs human judgement; see risks.)
8. **Light theme:** still required? If yes, it needs a toggle test + `.light` QA (Phase 0 must sync every new token).
9. **Mobile density:** accept the `components.css` 44px/36px touch floor overriding compact heights on mobile, or introduce a `touch` exception that keeps compact controls at 28px with padding for hit area?

---

## 7. Risks

1. **Accessible-name breakage** — `SymbolAndChartTypeCapsule` "BTCUSD" button, timeframe buttons, and Backtester button must keep their names/roles or `smoke.spec.ts` fails.
2. **Mobile density silently vetoed** by `components.css` min-heights — desktop restyle won't reach mobile until Phase 6 reconciles it.
3. **Chart colour desync** — changing `--primary`/`--buy`/`--sell` without updating `useIndicatorSettings.ts`, `indicators/registry.ts`, `colorUtils.ts`, `ChartPanel.tsx` splits the app into two palettes.
4. **No visual regression net** — the only browser test is a boot smoke; a bubble/overflow or contrast regression ships silently without the §5 screenshots.
5. **Every phase is shared/cross-subsystem** — full gate + e2e + Layer B per phase; the work is high-ceremony by design (correct, but budget for it).
6. **Codemod mis-mapping** — mechanical hex→token swaps will wrongly map non-token colours (`#f0b90b` PERP gold, `#ff2604` flag red, `#d1d4dc`/`#5d606b` candle gray, `#787b86` axis text). Manual batches required for these.
7. **Light theme untested** — new tokens (`--accent-soft`, `--surface-hover`, `--panel`, `--shadow-*`) all need `.light` values and a manual check, or the theme regresses.
8. **300-line cap on shell files** — `OrderPanel` (223) and `TradingMainArea` (201) are safe; watch `indicator-settings` files near the cap when adding primitives.

---

## 8. Definition of done

**Per phase:** (1) Layer A gate green with exit lines; (2) `test:e2e` green; (3) `scope_check.mjs` verdict stated (exit 1 = declared shared blast radius); (4) scoped tests green; (5) Layer B done; (6) feature doc(s) updated; (7) acceptance criteria met.

**Overall (end of Phase 6):** (1) zero `bg-[#…]`/neutral utilities outside the documented chart TS palette + `colorUtils.ts`; (2) zero `text-[9px|10px|11px]`; (3) zero `rounded-xl/2xl/3xl` and `shadow-2xl/xl`; (4) all raw `<button>`/`<input>` replaced with primitives except the two deferred canvas-menu files' DOM; (5) `src/components/ui/` contains the §3 inventory incl. `icon-button`, `toolbar`, `panel-header`, `empty-state`, all `<300 lines`; (6) `scripts/forbidden-classes.mjs` wired into the gate; (7) `DESIGN_SYSTEM.md` §2/§3/§6 and `UI_AND_STYLING.md` §1/§3 in sync; (8) `FEATURE_MAP.md` updated.

---

## Appendix — files this plan touches (summary)

**New (primitives):** `src/components/ui/icon-button.tsx`, `toolbar.tsx`, `panel-header.tsx`, `empty-state.tsx`.
**New (tooling):** `scripts/forbidden-classes.mjs`.
**Edited (primitives):** `src/components/ui/{button,badge,input,select,table,tabs,dialog}.tsx`.
**Edited (config/css):** `tailwind.config.js`, `src/styles/theme.css`, `src/styles/global.css`, `src/styles/components.css`, `eslint.config.js`, `scripts/scope_check.mjs`.
**Edited (feature files):** enumerated per phase §4 (≈59 raw-button files + 27 raw-input files).
**Docs updated:** `docs/DESIGN_SYSTEM.md`, `docs/UI_AND_STYLING.md`, `docs/testing/FEATURE_MAP.md`.
**Never touched:** chart canvas painting (`src/pages/trading/chart/` series config, `src/lib/chart-plugins/`), lightweight-charts series options, auto-scale/viewport/zoom logic, cross-coin invalidation, backend.

---

## Execution log (2026-12-23)

- **Phase 0 — DONE.** `theme.css`: `--panel`, `--surface-hover`, `--accent-soft`, `--border-subtle`, `--shadow-panel`, `--shadow-glow`, `--radius: 0.375rem` (6px), dark + `.light` twins, `--glow`/`--panel-header` mapped. `tailwind.config.js`: new colour tokens, type scale (`2xs` 10 … `3xl` 26), `boxShadow.panel/glow`, Geist Variable + JetBrains Mono Variable families. `@fontsource-variable/geist` + `@fontsource-variable/jetbrains-mono` installed and imported in `main.tsx` (previous Inter/JetBrains were named but never loaded). `global.css` base input/table synced to tokens.
- **Phase 1 — DONE.** Primitives re-skinned: Button sizes h-7/h-8/h-9 (sm=h-7 kept for `button.test.tsx`), ghost/outline hover on `bg-accent-soft`, `[&_svg]:size-3.5`; Badge `text-2xs`; Select trigger `bg-panel`; Table `tabular-nums` + `text-2xs` header; Tabs trigger `h-7`; floating surfaces on `shadow-panel`; Label `text-2xs`. New primitives: `icon-button`, `toolbar`, `panel-header`, `empty-state`. Docs updated (`DESIGN_SYSTEM.md` §2/§3, `UI_AND_STYLING.md` listing).
- **Phase 2 — DONE.** chart-toolbar chrome + menus, order panel, watchlist, trading-page shell restyled to tokens/primitives (27 files).
- **Phase 3 — DONE.** bottom panel + tables, mobile trading, bottom-indicators (incl. IndicatorContextMenu → DropdownMenu pointer-anchored), chart-toolbar leftovers + TradingPage shell (19 files).
- **Phase 4 — DONE.** indicator-settings, color-picker, symbol-search, trading dialogs, chart-settings, drawing-overlay/rail, chart overlays/banners/App (≈39 files).
- **Phase 5 — DONE.** backtester (12 files) + MarketClosedBanner.
- **Phase 6 — DONE.** `scripts/forbidden-classes.mjs` (hex utilities, default Tailwind palette colours, arbitrary `text-[Npx]`, `rounded-xl+`, `shadow-xl/2xl`, `animate-in`) wired into `scripts/scope_check.mjs` + ESLint `no-restricted-syntax` on `className`; `components.css` touch rules scoped to `@media (pointer: coarse)` (narrow desktop keeps compact controls); `docs/testing/TESTING.md` documents the guard.
- **Final audit.** `npm run verify` exit 0 (36 files / 275 tests, lint 0 errors, build ok); e2e smoke passed; `forbidden-classes` clean; raw `<button>` 163 → 14 across 8 files (remaining are native widgets like switch/checkbox/colour/range inputs and `<label>`-less special controls); raw `<select>` 0; files ≥300 lines 0. Remaining hex literals in TS are functional data (chart series/script palettes/colour defaults), not styling.
- **Open follow-ups.** (a) Layer B browser review running; (b) keyboard Enter/Space on already-active bottom tab still doesn't toggle collapse (from earlier migration); (c) shell files near cap: WatchlistPanel 296, DownloadDataDialog 297, PositionModifyDialog 295, IndicatorSettingsModal 286.
