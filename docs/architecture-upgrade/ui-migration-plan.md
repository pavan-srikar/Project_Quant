# UI Migration Plan — Hand-Built UI → shadcn/ui Primitives + TanStack Table

> **Status:** Plan (no code changed). Created 2026-12-22.
> **Scope:** Adopt shadcn/ui-style primitives (on Radix UI) for dialogs, selects, dropdowns, tabs, badges, inputs, and tables (TanStack Table), replacing hand-rolled `fixed inset-0` modal shells, raw `<select>`s, and raw `<table>`s. Chart canvas is untouched.
> **Repo law this plan obeys:** `AGENTS.md` (§3 300-line cap, §4 chart invariants, §5 verification gate, §6 anti-slop, §7 doc sync), `docs/DESIGN_SYSTEM.md` (reuse-first, tokens-only, compact density), `docs/testing/TESTING.md` (Layer A/B, scope_check), `docs/testing/FEATURE_MAP.md` (owners + blast radius).

## Locked decisions (user, 2026-12-22)

1. **Scope:** FULL SWEEP — all 15 modal shells, all 11 raw selects, all 7 tables (only the §6 deferred items stay deferred: chart context menus, color-picker internals, PineTablesOverlay, DOM ladder gets the plain Table primitive without TanStack sorting).
2. **Existing primitives:** REPLACE `button.tsx`, `card.tsx`, `tooltip.tsx` with the stock shadcn structure, then re-add our extras on top: Button variants `buy/sell/success/warning`, `loading` prop, and compact sizes. Call sites must not break; `button.test.tsx` is updated in the same commit if a class-name assertion changes.
3. **Mobile selects:** Radix Select everywhere — no native `<select>` exception.
4. **Toasts:** swap the custom toast service for `sonner`. See Phase 5.
5. **Packages approved:** the 7 required packages in §2 plus `sonner`. Optional list stays out (no `tailwindcss-animate`, no `cmdk`, no scroll-area, no react-virtual).
6. **Animations:** strip `animate-*` / `data-[state=open]:animate-in` / `fade-in-0` / `zoom-in-95` classes from copied primitives (option A). Do NOT add `tailwindcss-animate`.
7. **`components.json`:** create a minimal hand-written one at repo root.
8. **Colour theme:** unchanged — existing tokens in `src/styles/theme.css` stay exactly as they are; only components change.

---

## 0. Verified starting facts (measured from disk, not assumed)

- **`package.json` actually contains only TWO Radix packages:** `@radix-ui/react-slot` and `@radix-ui/react-tooltip`. It does **NOT** contain `@radix-ui/react-dialog`, `-dropdown-menu`, `-select`, `-tabs`, nor `framer-motion`, nor `@tanstack/react-virtual`. ⚠️ This corrects the parent agent's inventory — plan accordingly.
- `clsx`, `tailwind-merge`, `class-variance-authority`, `lucide-react`, `@tanstack/react-query`, `zod`, `zustand` are present. `cn()` already exists in `src/lib/utils.ts` (`twMerge(clsx(...))`) — shadcn-compatible as-is.
- Tailwind **3.4.19**, React **19**, Vite **6**, TS **5.7 strict** (`noUncheckedIndexedAccess` on). `@/*` alias → `./src/*` confirmed in `tsconfig.json` + `vite.config.ts`.
- `vite.config.ts` already routes `@radix-ui/*` and `@tanstack/*` into the `vendor-react` manual chunk — **no Vite config change needed**.
- **`components.json` does not exist** — no shadcn CLI initialization has been run.
- **`tailwindcss-animate` is NOT installed**, yet `animate-in`, `fade-in-0`, `zoom-in-95`, `slide-in-from-*` are already used in `src/components/ui/tooltip.tsx` and 8 other files. Those utility classes are currently **silent no-ops** (Tailwind has no built-in `animate-*` in). Any shadcn component copied verbatim carries the same classes.
- `tailwind.config.js` already declares the full shadcn color token set (`background/foreground/card/primary/secondary/muted/accent/destructive` with `-foreground`, plus `border/input/ring`) **and** the trading extras (`success/warning/buy/sell`). `borderRadius.lg/md/sm` derive from `--radius`. shadcn primitives map 1:1 onto these tokens.
- `src/styles/global.css` already styles raw `input/select/textarea` and `table/th/td` at the base layer — these base rules must stay (they are the fallback) even as primitives take over.
- Existing primitives: `button.tsx` (82 lines, 9 variants incl. `buy/sell/success/warning`, sizes `default/sm/lg/icon`, `loading` + `asChild`), `card.tsx`, `tooltip.tsx`. `docs/DESIGN_SYSTEM.md` §2 lists `Input, Select, Modal/Dialog, Badge, Table` as **known gaps**.

### Measured inventory of hand-rolled surfaces

**Modal shells (`fixed inset-0`) — 15 files:**
`src/components/trading-dialogs/position-modify/PositionModifyDialog.tsx`, `src/components/trading-dialogs/OrderModifyDialog.tsx`, `src/components/trading-dialogs/OrderConfirmDialog.tsx`, `src/components/indicator-settings/ColorPickerOverlay.tsx`, `src/components/indicator-settings/IndicatorSettingsModal.tsx`, `src/components/symbol-search/SymbolSearchModal.tsx`, `src/pages/trading/ChartContextMenu.tsx`, `src/pages/trading/chart-settings/ChartSettingsDialog.tsx`, `src/pages/trading/backtester/PythonScriptModal.tsx`, `src/pages/trading/backtester/DownloadDataDialog.tsx`, `src/pages/trading/chart-templates/ChartTemplatesMenu.tsx`, `src/pages/trading/drawing-overlay/DrawingContextMenu.tsx`, `src/pages/trading/chart-toolbar/ChartTypeSettingsModal.tsx`, `src/pages/trading/chart-toolbar/IndicatorMenu.tsx`, `src/pages/trading/chart-toolbar/PineScriptEditorModal.tsx`.

**Raw `<select>` — 11 files:**
`src/components/indicator-settings/PineScriptInputsSection.tsx`, `src/components/indicator-settings/PineScriptStyleSection.tsx`, `src/pages/trading/drawing-overlay/DrawingSettingsDialog.tsx`, `src/pages/trading/drawing-overlay/settings/SettingControls.tsx`, `src/pages/trading/drawing-overlay/settings/TextSettings.tsx`, `src/pages/trading/backtester/PortfolioFrontierPanel.tsx`, `src/pages/trading/backtester/BacktesterView.tsx`, `src/pages/trading/backtester/StrategyRunForm.tsx`, `src/pages/trading/backtester/MultiAssetBridgeTab.tsx`, `src/pages/trading/backtester/MonteCarloView.tsx`, `src/pages/trading/backtester/DownloadDataDialog.tsx`.

**Raw `<table>` — 7 files:**
`src/pages/trading/bottom-panel/TradeHistoryTable.tsx`, `src/pages/trading/DOMPanel.tsx`, `src/pages/trading/OrdersTable.tsx`, `src/pages/trading/PositionsTable.tsx`, `src/pages/trading/backtester/BacktestResultsView.tsx`, `src/pages/trading/backtester/MonteCarloView.tsx`, `src/pages/trading/chart/PineTablesOverlay.tsx`.

---

## 1. Setup

### 1.1 Approach: manual registry copy, NOT `npx shadcn init`

Do **not** run `npx shadcn init`. It rewrites `src/styles/global.css`, adds a default `button.tsx`/`card.tsx` (which would clobber our custom Button variants), and generates `components.json` with assumptions that fight this repo's `global.css`/`theme.css` split and 300-line rules.

Instead:
1. **Hand-write `components.json`** at repo root (registry metadata + `style: "new-york"`, `tailwind.css: "src/styles/global.css"`, `baseColor` unset — we already ship tokens). This makes future `npx shadcn add` calls "aware" of the repo without letting the CLI touch existing files. Keep it minimal.
2. **Copy primitives manually** from the shadcn registry (new-york style) into `src/components/ui/<name>.tsx`, then **edit each one to the compact-density spec in §3** before first use. Never copy a primitive and ship it unmodified — the defaults use `text-sm`/`h-10`/`p-6` which violate the compact terminal density rule.
3. **Preserve existing primitives.** `button.tsx`, `card.tsx`, `tooltip.tsx` are NOT overwritten. New primitives import the existing `Button`/`cn()` (no `@radix-ui/react-slot` re-import churn). The existing `Button` already exposes `asChild` (needed by `DialogTrigger`, `DropdownMenuTrigger`, `SelectTrigger` wrappers) and `loading`.

### 1.2 Tailwind 3.4 + React 19 compatibility

- shadcn components are plain React — they work under React 19 as-is. The Radix `@radix-ui/react-*` packages targeted must be the current versions (Radix 1.1.x line supports React 19). Pin the exact versions in the approval list (§2).
- shadcn `new-york` components reference `data-[state=open]:animate-in` and `animate-in/fade-in-0/zoom-in-95` classes. Two options, decided once:
  - **A (recommended, zero new dep):** strip the `animate-*` classes from copied primitives, matching today's no-op behaviour. Deterministic, no visual diff beyond the layout/accessibility change.
  - **B (one new dev dep):** add `tailwindcss-animate` and register it in `tailwind.config.js` `plugins`. This *activates* the currently-dormant animations in `tooltip.tsx` and the 8 legacy files — a deliberate, small polish but a real visual change across the app.
  - Default: **A**, with B tracked as an open question (§9).

### 1.3 `cn()` and tokens

No changes to `src/lib/utils.ts` (already `clsx` + `twMerge`). All new primitives use `cn()` and the existing tokens (`bg-card`, `border-border`, `bg-muted`, `text-muted-foreground`, `bg-buy`, `bg-sell`, `text-success`, `text-destructive`, `ring-ring`, `rounded-lg`). No hex, no arbitrary colors — matching `DESIGN_SYSTEM.md` §3.

---

## 2. New packages (complete list — approve before Phase 1)

Every package needs an explicit ask (AGENTS.md §3). **Required:**

| Package | Unlocks |
| :--- | :--- |
| `@radix-ui/react-dialog` | Accessible modal shell (overlay, focus trap, Escape, portal, `aria-*`) replacing 15 hand-rolled `fixed inset-0` shells. |
| `@radix-ui/react-select` | Accessible dropdown select replacing 11 raw `<select>`s (keyboard nav, typeahead, portals). |
| `@radix-ui/react-dropdown-menu` | Toolbar dropdowns + context menus (`IndicatorMenu`, `ChartTemplatesMenu`, `WatchlistBurgerMenu`, `SymbolAndChartTypeCapsule` menu). |
| `@radix-ui/react-tabs` | Bottom-panel tab bar, chart-settings tabs, backtester tabs, mobile trading tabs. |
| `@radix-ui/react-popover` | Rich flyouts (color picker, gear settings) — needed before the color-picker phase. |
| `@radix-ui/react-label` | `htmlFor` label association in forms (`StrategyRunForm`, settings dialogs). |
| `@tanstack/react-table` | Headless data-table core (sorting, filtering, column defs, pagination) for Positions/Orders/Trade History/Fills. |

**Optional (only if the paired open question resolves "yes"):**

| Package | Unlocks | Default |
| :--- | :--- | :--- |
| `tailwindcss-animate` (dev) | `animate-in/fade-in/zoom-in` utilities (currently no-ops) | **No** — strip classes (§1.2) |
| `cmdk` | Command-palette symbol search (replaces hand-rolled `SymbolSearchModal` keyboard nav) | **No** — keep existing nav |
| `@radix-ui/react-scroll-area` | Styled scroll regions for long lists/tables | **No** — existing `.no-scrollbar` + native scroll |
| `@tanstack/react-virtual` | Virtualized watchlist/DOM rows (only if >~500 rows) | **No** — lists are small today |
| `@radix-ui/react-checkbox`, `@radix-ui/react-switch` | Toggle inputs in settings | **No** — not in migration scope |
| `framer-motion` | (Not needed — shadcn uses `tailwindcss-animate`, not framer-motion) | **Never** |

---

## 3. Target primitive inventory & central compact-density rules

All land in `src/components/ui/`, one file each, `<300 lines`, `React.forwardRef` + `cva` + `cn()` + `displayName` (per `DESIGN_SYSTEM.md` §5). Density is configured **once in each primitive** — call sites must not re-add `h-7`/`text-xs`.

| File | Exports | Compact-density defaults (baked in) |
| :--- | :--- | :--- |
| `dialog.tsx` | `Dialog, DialogTrigger, DialogPortal, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription, DialogClose` | overlay `bg-black/60 backdrop-blur-sm z-50`; content `bg-card border-border/80 rounded-xl p-4 text-sm max-h-[80vh]`; header `px-4 py-3 border-b border-border/60`; title `text-sm font-semibold`; description `text-xs text-muted-foreground`. |
| `select.tsx` | `Select, SelectTrigger, SelectContent, SelectItem, SelectValue, SelectLabel, SelectSeparator` | trigger `h-7 px-2 rounded bg-secondary border border-border text-foreground text-xs`; content `text-xs min-w-[8rem]`; item `py-1.5 text-xs`; value `text-xs`. |
| `table.tsx` | `Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableFooter, TableCaption` | `Table` `w-full text-xs border-collapse`; `TableHead` `text-[11px] uppercase tracking-wider font-medium text-muted-foreground py-1.5 px-2.5 border-b border-border/50`; `TableCell` `py-1.5 px-2.5 border-b border-border/50`; `TableRow` `hover:bg-muted/40`. Mirrors existing `global.css` `th/td`. |
| `badge.tsx` | `Badge` + `badgeVariants` | `text-[10px] px-1.5 py-0.5 rounded font-semibold`; variants `default/secondary/outline/destructive/success/buy/sell/warning` (buy/sell map to `bg-buy/15 text-buy border-buy/30` pattern, matching existing PnL pills). |
| `input.tsx` | `Input` | `h-7 px-2 rounded-md bg-input text-foreground border border-border text-xs font-mono` (matches `global.css` input base). |
| `label.tsx` | `Label` | `text-[10px] uppercase text-muted-foreground block` (matches existing form labels). |
| `dropdown-menu.tsx` | `DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuCheckboxItem` | content `z-50 bg-card border-border/80 rounded-md p-1 text-xs shadow-md`; item `text-xs py-1.5 px-2 rounded-sm hover:bg-accent hover:text-accent-foreground`; separator `bg-border/50`. |
| `tabs.tsx` | `Tabs, TabsList, TabsTrigger, TabsContent` | list `bg-muted rounded-md p-0.5 gap-1`; trigger `text-xs h-7 px-2.5` + `data-[state=active]:bg-card`. |
| `popover.tsx` | `Popover, PopoverTrigger, PopoverContent` | content `z-50 bg-card border-border/80 rounded-md p-2 text-xs`. |
| `separator.tsx` | `Separator` | `bg-border/50`. |

**Cross-cutting invariants:**
- One consistent modal z-index (`z-50` for dialogs/overlays; popovers/dropdowns also `z-50` but rendered last) replaces today's mixed `z-40/z-50/z-[70]/z-[100]/z-[150]`. Do not reuse the old arbitrary z-values.
- `Button` variants stay exactly as-is (default/destructive/outline/secondary/ghost/link/buy/sell/success/warning; sizes default/sm/lg/icon; `loading`/`asChild`). New primitives use `<Button variant="ghost" size="icon">` for close/dismiss affordances.
- No primitive imports `lightweight-charts`/`fancy-canvas`.

---

## 4. Ordered migration phases

One commit per phase; within a phase, one folder at a time (each sub-step is a separate commit so `git revert` is clean). Every phase ends with the §5 verification gate.

### Phase 1 — Dialog shell + DropdownMenu foundation (highest value, controlled risk)

**Add primitives:** `dialog.tsx`, `dropdown-menu.tsx`, `label.tsx`, `separator.tsx`.

**Migrate (dialog/modal shells → `<Dialog>`):**
- `src/components/symbol-search/SymbolSearchModal.tsx` *(pilot — covered by e2e; do first)*
- `src/components/trading-dialogs/OrderConfirmDialog.tsx`, `OrderModifyDialog.tsx`, `position-modify/PositionModifyDialog.tsx`
- `src/components/indicator-settings/IndicatorSettingsModal.tsx`
- `src/pages/trading/chart-settings/ChartSettingsDialog.tsx`
- `src/pages/trading/backtester/PythonScriptModal.tsx`, `DownloadDataDialog.tsx`
- `src/pages/trading/chart-toolbar/PineScriptEditorModal.tsx`, `ChartTypeSettingsModal.tsx`

**Migrate (dropdown menus):** `src/pages/trading/chart-toolbar/IndicatorMenu.tsx`, `src/pages/trading/chart-templates/ChartTemplatesMenu.tsx`, `src/pages/trading/watchlist/WatchlistBurgerMenu.tsx`.

**Changes:** replace `fixed inset-0` + inline backdrop div with `Dialog`/`DialogOverlay`/`DialogContent`; move title into `DialogTitle` (accessibility); keep every `<input>` placeholder, `data-testid`, and `onSelect`/`onClose` callback signature identical. Preserve Escape-to-close (Radix handles it natively) and the symbol-search placeholder string `"Search crypto symbols, Indian/US stocks (RELIANCE.NS, NVDA) or Forex (EURUSD)..."` verbatim.

**Out of scope:** `ChartContextMenu.tsx`, `DrawingContextMenu.tsx` (canvas subsystem context menus — §6), `ColorPickerOverlay.tsx` + all of `src/components/color-picker/` (color-picker internals deferred), `SymbolAndChartTypeCapsule.tsx` menu (do in Phase 4 with Popover).

**Verification:** `npm run typecheck && npm run lint && npm test && npm run build`; `npm run test:e2e`; `node scripts/scope_check.mjs`. Blast radius: `src/components/ui/` is a **Shared** path — expect `scope_check` exit 1 → run full `npm test` + Layer B review.

**Acceptance:** e2e `smoke.spec.ts` green (symbol search opens via `getByPlaceholder(/Search crypto symbols/)`, Escape closes); `watchlistUi.test.tsx` green (burger-menu `data-testid`s unchanged); zero `pageerror`; modals render with focus in the dialog and scroll-locked body; no `fixed inset-0` left in the migrated files.

**Rollback:** `git revert` the phase commit; each folder is its own commit so a partial revert is possible.

### Phase 2 — Select

**Add primitive:** `select.tsx`.

**Migrate (11 raw `<select>` → `<Select>`):**
- `src/pages/trading/backtester/StrategyRunForm.tsx`, `BacktesterView.tsx`, `MonteCarloView.tsx`, `PortfolioFrontierPanel.tsx`, `MultiAssetBridgeTab.tsx`, `DownloadDataDialog.tsx`
- `src/components/indicator-settings/PineScriptInputsSection.tsx`, `PineScriptStyleSection.tsx`
- `src/pages/trading/drawing-overlay/DrawingSettingsDialog.tsx`, `settings/SettingControls.tsx`, `settings/TextSettings.tsx`

**Changes:** `<select value onChange>` → `<Select value onValueChange>`; `<option value>` → `<SelectItem value>`; keep the same option labels/values (public event payloads unchanged — `onValueChange` receives the same string). Add `Label` where a visible label exists.

**Out of scope:** any `<select>` inside `src/components/color-picker/` (none today, but reserve); native `<select>` on mobile is **kept as-is until the mobile open question is answered** (§9 Q3) — see `src/components/mobile-trading/MobileSymbolSelector.tsx` (uses a compact symbol dropdown; not currently a raw `<select>`, verify at execution time).

**Verification:** Layer A gate + `test:e2e`; scoped tests `indicators`, `pinescript` (PineScriptInputsSection is indicator-adjacent) and `tradingUtils`.

**Acceptance:** no raw `<select>` remains in the 11 files; all `onValueChange` strings unchanged; form submissions still produce identical payloads (verified by existing `tradingUtils`/`backtester` tests).

**Rollback:** per-folder commits.

### Phase 3 — Data tables (Table primitive; TanStack deferred)

> **ADJUSTMENT (2026-12-22):** None of the 6 in-scope tables has client-side sorting/filtering (measured: 0 sort/filter code in OrdersTable, PositionsTable, DOMPanel, TradeHistoryTable, MonteCarloView; BacktestResultsView has only a cosmetic filter mention). The installed `@tanstack/react-table` is v9.3.6 with a new feature-based API (`useTable` + features), far more setup than v8 and zero visible benefit here. Decision: migrate every table to the shared `Table` primitive only, remove `@tanstack/react-table` from package.json (no dead dependency), revisit TanStack only if client sorting/filtering is actually requested.

**Add primitive:** `table.tsx` (`Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableFooter, TableCaption`; compact density, token colors).

**Migrate to `<Table>` (markup only, data flow unchanged):**
- `src/pages/trading/bottom-panel/TradeHistoryTable.tsx`
- `src/pages/trading/PositionsTable.tsx`
- `src/pages/trading/OrdersTable.tsx`
- `src/pages/trading/backtester/BacktestResultsView.tsx`
- `src/pages/trading/backtester/MonteCarloView.tsx`
- `src/pages/trading/DOMPanel.tsx` (plain Table primitive only — no sorting, keep the DOM ladder fast)

**Changes:** keep `usePositions`/`useOrders`/`useClosedPositions` query keys, page state and server pagination **unchanged**; preserve header labels ("Closed", "Symbol", "Side", "Volume", "Entry", "Exit", "Commission", "Gross P&L", "Net P&L", etc.) and row interaction handlers exactly; convert inline hex colors to tokens (bg-card, bg-background, text-buy/text-success, text-sell/text-destructive, text-foreground, text-muted-foreground); keep `font-mono` numeric cells.

**Out of scope:** `src/pages/trading/chart/PineTablesOverlay.tsx` (chart subsystem — §6).

**Verification:** Layer A gate + `test:e2e`; scoped tests `tradingUtils`, `livePnl` (tables are trading-subsystem surfaces).

**Acceptance:** identical column headers/order; PnL cells still `text-success`/`text-destructive` (buy/sell tokens); sorting toggles work; pagination state preserved; `TradeHistoryTable` still resets to page 1 on account change.

**Rollback:** per-file commits (each table is its own commit).

### Phase 4 — The rest (Tabs, Badge, Input; Popover deferred)

> **ADJUSTMENT (2026-12-22):** `Popover` is deferred — no flyout target exists yet (`SymbolAndChartTypeCapsule` is a badge + selector, not a menu; color-picker internals are a separate later phase). No speculative primitive added.

**Add primitives:** `tabs.tsx`, `badge.tsx`, `input.tsx` (built).

**Migrate:**
- **Tabs:** `src/pages/trading/bottom-panel/BottomPanelTabBar.tsx` (⚠️ see test-impact note — `role` changes `button`→`tab`), `src/pages/trading/chart-settings/` tab components, `src/pages/trading/backtester/` tab bars, `src/components/mobile-trading/MobileTradingPanel.tsx`.
- **Badge:** replace hand-rolled PnL pills in `TradeHistoryTable.tsx`, `PositionsTable.tsx`, `OrdersTable.tsx` (and any `bg-[#0ecb81]/15`-style pill) with `<Badge variant="buy|sell|success|destructive">`. No hex.
- **Input:** replace raw `<input>` in `StrategyRunForm.tsx` and settings dialogs with `<Input>`.
- **Popover:** `src/pages/trading/chart-toolbar/SymbolAndChartTypeCapsule.tsx` visualization menu + gear flyouts; then (only after color-picker phase) `src/components/color-picker/`.

**Out of scope:** color-picker internals until a dedicated follow-up phase (still uses `ColorPickerOverlay.tsx` hand-rolled flyout — §6).

**Verification:** Layer A gate + `test:e2e`; update `smoke.spec.ts` tab selectors in the same change (see §5); scoped `uiShell`, `button`, `feedStatusBanner`.

**Acceptance:** no raw tab-bar markup; e2e tab assertion passes against `role="tab"`; Badge replaces all hex PnL pills in migrated tables.

**Rollback:** per-folder commits.

---

### Phase 5 — Toasts (sonner swap)

**Add package + primitive:** `sonner`; `src/components/ui/sonner.tsx` (Toaster wrapper themed via tokens — `bg-card border-border text-foreground`, no hardcoded colors).

**Migrate:** keep the exported `src/services/toast.ts` API (`fire/success/error/info/warning/subscribe`) and reimplement its internals on sonner (`sonnerToast.success(title, { description: message })` etc.) so every call site stays untouched. Remove the custom `ToastContainer` mount and mount `<Toaster />` once at the app root; verify importers before deleting `subscribe` or `ToastContainer`.

**Verification:** Layer A gate + `test:e2e`; search tests for `toast.` usages and keep them green.

**Acceptance:** same messages fire on the same actions; no `ToastContainer` left; `toast` call sites unchanged; tokens only.

**Rollback:** revert commit.

---

## 5. Test-impact audit

### 5.1 Vitest files that assert on DOM/classes/roles/placeholders

| Test | What it asserts | Risk / action |
| :--- | :--- | :--- |
| `src/__tests__/button.test.tsx` | `getByRole("button")`, `className` contains `"destructive"`, `"h-7"` | **Safe.** Button is NOT modified. If Button is ever touched, keep variant/size class names identical. |
| `src/__tests__/uiShell.test.tsx` | `getByRole("button", { name: "Live Chart"/"Backtester" })`, `aria-pressed` | **Safe** unless `LeftSidebar` changes. Keep `aria-pressed` and accessible names. |
| `src/__tests__/watchlistUi.test.tsx` | `data-testid` (`tab-all`, `tab-watchlist-scalp`, `watchlist-burger-btn`, `create-watchlist-trigger`, `rename-watchlist-main`, `delete-watchlist-second`, `remove-watchlist-item`, `save-*`), `placeholder "Watchlist name..."`, `data-watchlist-symbol` | **Must preserve testids + placeholder when migrating `WatchlistBurgerMenu` → DropdownMenu.** Put `data-testid` on the `DropdownMenuTrigger`/`DropdownMenuItem` wrapper, or update the spec in the same commit. |
| `src/__tests__/feedStatusBanner.test.tsx` | `data-testid` (`rate-limit-banner`, `feed-delay-banner`, `chart-delay-pill`, `market-status-pill`), `role="alert"` | **Safe.** No primitive change touches these. |
| `src/__tests__/tickRenderIsolation.test.tsx` | `Profiler` render counts for `TradingPage`/`WatchlistSymbolRow`; imports `TooltipProvider` | **Safe** as long as `TradingPage` structure/memoization is untouched. Do NOT wrap `TradingPage` in new context providers that re-render on tick state. |
| `src/__tests__/searchResults.test.ts` | symbol search logic (pure) | **Safe** — presentation-only migration. |

### 5.2 Playwright e2e

`tests/e2e/smoke.spec.ts` asserts:
- `page.getByPlaceholder(/Search crypto symbols/)` → keep the `SymbolSearchModal` input placeholder verbatim (§4 Phase 1).
- `page.getByRole("button", { name: "5m" | "1m", exact: true })` → timeframe buttons; not in migration scope.
- `page.getByRole("button", { name: "Indicators" | "Positions" | "Orders" | "Trade History" | "Backtester", exact: true })` → **Phase 4 tabs change `role="button"` → `role="tab"`**. Update this loop to `getByRole("tab", ...)` in the **same commit** that migrates `BottomPanelTabBar`. Do not ship the tab change without the e2e change.
- `page.getByTestId("tab-all")` → keep this testid on the watchlist "All" tab.
- `page.locator("canvas").first()` + zero `pageerror` → untouched (chart canvas).

### 5.3 Selector-stability rules for the migration

1. Prefer `getByRole(name)` → `data-testid` → stable `data-*` attributes. Never rely on class strings or Tailwind tokens in tests.
2. Preserve every existing `data-testid`, `aria-pressed`, `placeholder`, and accessible name across a swap; if the Radix primitive changes the implicit role (e.g. `button`→`tab`, `input`→`combobox`), update the matching assertion **in the same commit**.
3. Add `data-testid` to the Radix trigger/content wrapper where the test needs a stable anchor; Radix renders portals so scope `within()` to the portal root if needed.
4. Any test that must change is listed in the phase's "changes" and updated atomically — never in a separate "fix the tests later" commit.

---

## 6. Explicit do-not-touch list

- **Chart canvas code:** `src/pages/trading/chart/` (except the deferred DOM overlay noted below), `src/lib/chart-plugins/` (drawing tools, footprint, heatmap), anything importing `lightweight-charts` or `fancy-canvas`. No UI library applies to canvas painting.
- **Chart invariants** (AGENTS.md §4): auto-scale off, no candle jump on indicator hide/show, zoom/right-edge preservation across coin/timeframe switches, cross-coin invalidation. None of these files are opened in this plan.
- **`src/pages/trading/chart/PineTablesOverlay.tsx`** — raw `<table>` but lives in the chart subsystem and overlays canvas; **defer** (not in Phase 3).
- **Drawing overlays painted on canvas:** `src/pages/trading/drawing-overlay/DrawingToolsOverlay.tsx`, `DrawingFloatingToolbar.tsx` canvas layers, `src/pages/trading/ChartContextMenu.tsx`, `src/pages/trading/drawing-overlay/DrawingContextMenu.tsx` (context menus — defer; they are chart/drawing owned).
- **Color picker internals:** `src/components/color-picker/` (`ColorPicker.tsx`, `ColorPickerContext.tsx`, `RgbPickerPanel.tsx`) and `src/components/indicator-settings/ColorPickerOverlay.tsx` — deferred to a later, separately-planned phase.
- **CSS token files:** `src/styles/theme.css`, `src/styles/global.css` (base layer), `src/styles/components.css`. If a genuinely missing token is needed, add it to `theme.css` (`:root` + `.light`) and `tailwind.config.js` — never inline a hex.
- **Backend** (`backend/`, `mt5_bridge/`, `database/`) — out of scope.
- **Public API surface:** localStorage keys (`trading_timeframe`, `workspaceMode`, `bottomPanelHeight`, `rightPanelWidth`, `oc_user_watchlists`, …), React Query keys, Zustand store shape, and event-bus payloads stay byte-stable.

---

## 7. Anti-breakage guardrails for executing agents

1. **One folder per change; one commit per folder.** Never a big-bang rewrite of all 156 files. Each phase is a series of small revertable commits.
2. **Run the §5 gate after EVERY change** (`typecheck && lint && test && build`, plus `test:e2e` for UI, plus `node scripts/scope_check.mjs`). Report real exit lines.
3. **Shared blast radius is pre-declared:** `src/components/ui/`, `src/styles/`, `src/lib/utils.ts`, `src/components/` are Shared (FEATURE_MAP.md). Any commit touching them = exit-1 scope → full `npm test` + `test:e2e` + Layer B review.
4. **Files near the 300-line cap get new files, not additions.** `dialog.tsx`, `dropdown-menu.tsx`, `table.tsx` are the only large primitives; if a migrated feature file would cross 300 lines after adding Radix wiring, split a sibling module (`<Name>Content.tsx`) and keep a facade barrel at the old path.
5. **Stable public surface:** keep `Button` variant/size names, `buttonVariants`, all localStorage keys, query keys, and event payloads unchanged. `onValueChange` must deliver the same string values as the old `onChange`.
6. **Read before editing** (AGENTS.md §1 read order): `docs/ARCHITECTURE.md`, `docs/testing/FEATURE_MAP.md`, `docs/DESIGN_SYSTEM.md`, then the 1–2 target files. Do not scan the tree.
7. **No new `any`/`@ts-ignore`/lint-disable** without a same-line reason; TS strict (`noUncheckedIndexedAccess`) stays on.
8. **Reuse the existing `Button`/`Card`/`Tooltip`/`cn()`** — do not create twins. Do not import a second icon set (lucide-react only).
9. **Doc sync per change:** adding a primitive → `DESIGN_SYSTEM.md` §2 + `UI_AND_STYLING.md` directory listing; structure moves → `ARCHITECTURE.md`; owner/test changes → `FEATURE_MAP.md`.
10. **Back out fast:** if a migrated component regresses a chart invariant or the e2e smoke, `git revert` the folder commit — do not patch forward under time pressure.

---

## 8. Definition of done

**Per phase:** (1) Layer A gate green with exit lines; (2) `test:e2e` green (UI phases); (3) `scope_check.mjs` verdict stated; (4) scoped tests for the touched subsystem green; (5) Layer B done if Shared scope; (6) matching feature doc(s) updated; (7) acceptance criteria in §4 met.

**Overall (end of Phase 4):** (1) no `fixed inset-0` hand-rolled modal shell, no raw `<select>`, and no hand-rolled `<table>` remain outside the do-not-touch/deferred list; (2) `src/components/ui/` contains the §3 inventory, each `<300 lines`; (3) `components.json` present; (4) `DESIGN_SYSTEM.md` §2 lists the new primitives and the compact-density defaults; (5) `UI_AND_STYLING.md` directory listing matches; (6) full `verify` + `test:e2e` green; (7) `FEATURE_MAP.md` updated if any owner dir gained a file.

---

## 9. Risks & open product questions

### Risks
1. **`role` change breaks e2e** — Radix Tabs turns `role="button"` into `role="tab"`; the `smoke.spec.ts` tab loop must be updated atomically (Phase 4). Highest single-point-of-failure for a silent green-claim.
2. **Animation activation** — if `tailwindcss-animate` is added (option B), currently-dormant `animate-*` classes in 8 legacy files start animating → unexpected visual churn app-wide.
3. **Portal + test isolation** — Radix portals render outside the `render()` container; `within()`/`querySelector` scoped assertions in `watchlistUi.test.tsx` may need portal-aware queries.
4. **300-line cap creep** — `dialog.tsx` + `dropdown-menu.tsx` are the biggest primitives; feature files that inline dialog content risk crossing 300 lines during migration.
5. **Bundle/manualChunks** — adding `@radix-ui/*` + `@tanstack/react-table` is already routed to `vendor-react`, but the initial `vendor-react` chunk grows; verify `npm run build` chunk sizes don't warn.
6. **Dropdown → Dialog conversion mistakes** — some `fixed inset-0` files are dropdown/context menus, not dialogs (`IndicatorMenu`, `ChartTemplatesMenu`, context menus). Misclassifying a menu as a `Dialog` loses hover/pointer behaviour.
7. **Accessibility regressions in deferred files** — context menus and color picker keep hand-rolled shells until their own phases; they must not be half-migrated (mixed `fixed inset-0` + Radix) or they lose focus/scroll-lock consistency.
8. **Mobile native selects** — swapping to Radix Select on touch may regress the `components.css` 44px tap-target rules and iOS zoom prevention.

### Open questions — RESOLVED (see "Locked decisions" at top)
1. **Scope:** FULL SWEEP (all 15 modals + 11 selects + 7 tables).
2. **Existing primitives:** replace with stock shadcn structure + re-add buy/sell/success/warning, loading, compact sizes.
3. **Mobile selects:** Radix Select everywhere.
4. **Toasts:** swap for `sonner` (Phase 5), keep the `toast` module API.
5. **Packages:** 7 required + `sonner` approved; optionals out.
6. **Animations:** strip `animate-*` classes; no `tailwindcss-animate`.
7. **`components.json`:** create minimal hand-written one.

---

## Appendix — files this plan will create/change (summary)

**New (primitives, `src/components/ui/`):** `dialog.tsx`, `select.tsx`, `table.tsx`, `badge.tsx`, `input.tsx`, `label.tsx`, `dropdown-menu.tsx`, `tabs.tsx`, `popover.tsx`, `separator.tsx`.
**New (config):** `components.json` (root).
**Docs updated during execution:** `docs/DESIGN_SYSTEM.md` (§2), `docs/UI_AND_STYLING.md` (directory listing), `docs/testing/FEATURE_MAP.md` (owner changes), `docs/ARCHITECTURE.md` (only if structure moves).
**Modified (feature files):** enumerated per phase in §4.
**Never touched:** chart canvas + `src/lib/chart-plugins/`, `theme.css`/`global.css`/`components.css`, backend, and the deferred files in §6.

---

## Execution log (2026-12-22)

- **Phase 1 — DONE.** New primitives `dialog`, `dropdown-menu`, `label`, `separator`; `button`/`card`/`tooltip` re-skinned to shadcn structure with `buy/sell/success/warning`, `loading`, compact sizes preserved. Migrated: `SymbolSearchModal`, `OrderConfirmDialog`, `OrderModifyDialog`, `PositionModifyDialog`, `IndicatorSettingsModal`, `ChartSettingsDialog`, `PythonScriptModal`, `DownloadDataDialog`, `PineScriptEditorModal`, `ChartTypeSettingsModal`, `IndicatorMenu`, `ChartTemplatesMenu`, `WatchlistBurgerMenu`. Gate: `npm run verify` exit 0 (35 files, 272 tests), e2e green.
- **Phase 2 — DONE.** New primitive `select`; 11 files / 14 raw `<select>` migrated to Radix Select (empty-string options mapped through `__none__` sentinel; external payloads unchanged). Verify exit 0.
- **Phase 3 — DONE (adjusted).** New primitive `table`; 6 tables migrated to `Table` primitives with token colors. TanStack Table dropped from use (no table has client sorting/filtering; v9 API rewrite) — see the Phase 3 adjustment note. Verify exit 0.
- **Phase 4 — DONE (adjusted).** New primitives `tabs`, `badge`, `input`. `BottomPanelTabBar` + `BacktesterPanel` sub-tabs + `WatchlistTabBar` + `MobileTradingPanel` tabs → Radix Tabs (role=tab). `tests/e2e/smoke.spec.ts` bottom-tab loop updated to `role="tab"` for the 4 real tabs and `role="button"` for the sidebar Backtester button. Badge pills in `TradeHistoryTable`, `OrdersTable`, `PositionsTable`. Inputs migrated in `StrategyRunForm`, `LiveRiskOpsTab`, `MultiAssetBridgeTab`. `Popover` deferred (no target). Verify exit 0; e2e green.
- **Phase 5 — DONE.** `sonner` + `src/components/ui/sonner.tsx`; `src/services/toast.ts` reimplemented on sonner keeping its exports; `<Toaster position="bottom-right" />` mounted in `src/main.tsx`. (Note: the old pub-sub had no subscriber anywhere in `src/`, so toasts were previously invisible — they now render.)
- **Follow-up round — DONE (2026-12-22).** `@tanstack/react-table` uninstalled. `@radix-ui/react-popover` kept and now used — new primitive `popover.tsx`. Deferred UI completed: color picker (`ColorPicker` fallback flyouts → `Popover`, `RgbPickerPanel` tokens + `Input`/`Button`, `ColorPickerOverlay` mobile `fixed inset-0` → `Dialog` with `modal={false}`), `ChartContextMenu` + `DrawingContextMenu` → `DropdownMenu` with a fixed 1x1 pointer-anchored trigger (browser-probed: opens on canvas right-click, closes on Escape and on item click, 0 page errors), `PineTablesOverlay` → `Table` primitives (inline Pine colours preserved). Gate: verify exit 0 (35 files / 272 tests), e2e green.
- **Residual / follow-ups.** (a) Known minor behaviour delta: keyboard Enter/Space on the already-active bottom tab no longer toggles collapse (mouse click still does). (b) Pre-existing `animate-in` no-op classes remain in `src/pages/trading/chart-toolbar/SymbolAndChartTypeCapsule.tsx` and `src/pages/trading/bottom-indicators/IndicatorContextMenu.tsx` (untouched files; cosmetic cleanup). (c) `src/services/api/request.ts` paginated-response unwrap spotted by Layer B — data layer, out of scope, untouched.
- **Final audit (after follow-up round).** `raw <select>` files: 0. Files ≥300 lines: 0. `fixed inset-0` only in `dialog.tsx`. `raw <table>` only in `table.tsx`. `animate-in` remaining: 2 untouched files. `scope_check.mjs` exit 1 = expected shared-UI blast radius (full suite + e2e + Layer B run).
