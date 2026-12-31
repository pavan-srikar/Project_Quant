# Project Quant — Engineering Conventions & Runbook

This document defines the official engineering standards, architecture boundaries, file naming rules, and operational runbook for Project Quant.

---

## 1. Technology Stack

| Layer | Technology | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **Framework** | React | 19.x | UI component hierarchy, concurrent features, and hooks |
| **Language** | TypeScript | 5.x (Strict) | Strict static typing across all modules |
| **Build Tool** | Vite | 6.x | Fast ESM dev server and optimized Rollup production bundler |
| **Styling** | Tailwind CSS | 3.x | Utility-first CSS with custom CSS variables for dark/light themes |
| **Charts** | Lightweight Charts | 4.2.0 | Canvas-based high-performance financial charting engine |
| **Canvas Utilities** | Fancy Canvas | 2.1.0 | Device pixel ratio scaling for custom chart primitives |
| **Client State** | Zustand | 5.x | High-frequency in-memory state (ticks, active candle) |
| **Server Cache** | TanStack Query | 5.x | Asynchronous data fetching, deduplication, and caching |
| **Icons** | Lucide React | Latest | Consistent UI iconography |
| **Validation** | Zod | 3.x | Runtime schema validation for API payloads and settings |
| **Testing** | Vitest | 2.x | Fast unit and component test runner with jsdom support |
| **E2E Smoke** | Playwright | 1.x | Headless app-boot and render check (`npm run test:e2e`) |

---

## 2. Naming Conventions

### File & Directory Naming
- **React Components**: `PascalCase.tsx` (e.g., `ChartPanel.tsx`, `OrderPanel.tsx`, `WatchlistSymbolRow.tsx`).
- **React Hooks**: `camelCase.ts` starting with `use` (e.g., `useChartLifecycle.ts`, `useTradingStore.ts`).
- **Pure Modules & Utilities**: `camelCase.ts` or `kebab-case.ts` (e.g., `indicators.ts`, `livePnl.ts`, `drag-controller.ts`, `canvas-utils.ts`).
- **Feature Directories**: `kebab-case/` (e.g., `bottom-indicators/`, `drawing-overlay/`, `order-panel/`, `market-data-bridge/`).
- **Test Files**: `*.test.ts` or `*.test.tsx` located inside `src/__tests__/`.

### Code & Symbol Naming
- **Interfaces & Types**: `PascalCase` (e.g., `DrawingLine`, `Candle`, `Order`, `DragState`).
- **Enums & Const Arrays**: `UPPER_SNAKE_CASE` or `PascalCase` (e.g., `TIMEFRAME_LIST`, `TF_INTERVAL_MS`).
- **Component Props**: `[ComponentName]Props` (e.g., `BottomPanelProps`, `ChartToolbarProps`).
- **State Selectors**: Atomic arrow functions selecting specific keys (e.g., `useTradingStore((s) => s.ticks[symbol])`).

---

## 3. Code Separation: Where Code Lives

### Where UI Code Lives
All visual JSX elements, styling classes, and user-facing dialogs belong in:
- `src/components/`: Reusable, generic UI components (modals, search bars, inputs, error boundaries).
  - Example: `src/components/symbol-search/`, `src/components/indicator-settings/`.
- `src/pages/`: Terminal layout viewports, sidebars, toolbars, and specific feature panels.
  - Example: `src/pages/trading-page/`, `src/pages/trading/chart/`, `src/pages/trading/order-panel/`.
- **Constraint**: Components must remain presentation-focused. Complex calculations or state mutations must be delegated to hooks or service modules.

### Where Business Logic Lives
- **Financial & Technical Math**: `src/lib/indicators/` (pure functions with zero DOM dependencies).
- **Position Sizing & Mark-to-Market PnL**: `src/lib/livePnl.ts` and `backend/src/brokers/paper.py`.
- **Execution Engine & Backtester**: `backend/src/quant_engine/execution/` (`fill_core.py`), `backend/src/quant_engine/research/`, and `backend/src/brokers/`.
- **Drawing Tool Geometry & Hit Testing**: `src/lib/chart-plugins/drawing-tools/` (`geometry.ts`, `hit-test/`, `snapping.ts`).
- **Data Fetching, Repository & Normalization**: `src/services/market-data/`, `src/services/api/`, and `src/services/queries/`.
- **State Mutations**: `src/services/stores/` (Zustand action setters).

### The 300-Line Rule
- **Every single source file in `src/` and `backend/src/` must remain strictly under 300 lines.**
- If adding code causes a file to approach 300 lines, extract single-responsibility helpers, hooks, or subcomponents into a dedicated subdirectory.
- Always provide a facade barrel file if moving or splitting public components to guarantee backward compatibility.
- Exempt: `src/__tests__/` and `*.test.ts(x)`. Files listed in `GRANDFATHERED` in `scripts/scope_check.mjs` are grandfathered until touched — it is a drain list (split the file or add a one-line reason in the commit). `node scripts/scope_check.mjs` enforces the limit on changed files and exits 1 on a new violation.

### Documentation Synchronization (Strict Invariant)
- **Feature Docs**: Whenever you make changes in code (logic, types, UI, parameters, or new features), ALWAYS update the corresponding feature doc in `docs/` (e.g. `docs/CHART_ENGINE.md`, `docs/TRADING_ENGINE.md`, etc.) to keep documentation strictly in sync with the codebase.
- **Architecture Doc**: If any file structure changes or a subsystem is decomposed, update `docs/ARCHITECTURE.md`.
- **Cross-reference map**: `AGENTS.md` §7 maps each kind of change to every doc that may describe it; check all listed docs, not just the owning feature doc, in the same commit.
- **Grep gate**: before finishing, `grep -rn docs/` (plus `AGENTS.md` and `README.md`) for the old label, number, path, or filename you changed and fix every stale hit. Docs that merely *reference* the feature go stale too.

---

## 4. How to Run, Test, and Build Each Part

### Prerequisites
- Node.js: `>= 18.0.0` + `npm`
- Python `3.12` + `uv` (backend under `backend/`)
- Docker (`database/docker-compose.yml` Postgres 16 on `127.0.0.1:5433`)

### Commands Runbook

#### 1. Full Stack Launcher (Recommended)
Starts Postgres, runs Alembic migrations, launches the fenced worker + FastAPI (`127.0.0.1:8000`) + Vite (`http://localhost:5173`):
```bash
./run_project_Quant.sh
```

#### 2. Unit Tests & Full Verification Gate
Executes TypeScript, ESLint, Vitest, Vite build, Python `ruff`, strict `mypy`, and `pytest`:
```bash
npm test            # Vitest once
npm run verify      # typecheck -> lint -> vitest -> build
npm run verify:all  # verify + ruff + mypy + pytest
```

#### 2b. End-to-End Smoke & Scope Check

Every UI change runs Playwright E2E and checks subsystem blast radius:

```bash
npm run test:e2e      # Playwright UI smoke
npm run test:e2e:api  # Full-stack Playwright vs Postgres + Worker + FastAPI + Vite
node scripts/scope_check.mjs
```

Exit codes and the advisory size report (code churn, feature-sized note, 300-line check): `docs/testing/TESTING.md` §4 and §9.

Scoped test choices, blast-radius rules, and the definition of done live in [`docs/testing/TESTING.md`](./testing/TESTING.md). The ownership map lives in [`docs/testing/FEATURE_MAP.md`](./testing/FEATURE_MAP.md).

#### 3. TypeScript Type Checking
Validates static types across all source files without emitting files:
```bash
npm run typecheck
```
- Must complete with **0 errors**. Always run before committing code.

#### 4. Linting
Runs ESLint with React and TypeScript rules:
```bash
npm run lint
```
- Verifies code style, unused variables, and hooks dependencies.

#### 5. Production Build & Preview
Bundles and minifies the application into the `dist/` directory:
```bash
# Compile production build
npm run build

# Preview production build locally
npm run preview
```
- Verifies that tree-shaking, code-splitting, and asset bundling succeed cleanly.
