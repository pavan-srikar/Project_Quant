# 🧪 Testing Rules — What to Run After Every Code Change

> **One rule above all: test the change, not the product.**
> The cheap deterministic gate runs every time. A scoped extra check runs only for the subsystem you touched. A fresh-context reviewer runs only when the blast radius is shared or crosses subsystems.

---

## 1. The two layers

| Layer | What | Cost | When |
| :--- | :--- | :--- | :--- |
| **A — Deterministic gate** | `typecheck` + `lint` + `test` + `build` (+ `test:e2e` for UI) | cheap, seconds | **Every** code change, no exceptions |
| **B — Fresh-context review** | One `deep` subagent with no memory of your implementation, given the changed files and a fixed evidence checklist | tokens, bounded | Only when scope is shared or cross-subsystem |

Exploratory browser testing is **not** a default step. It is a Layer B tool for new features and is always scoped to one checklist — never "click everything".

---

## 2. Layer A — the deterministic gate (always)

From the repo root:

```bash
npm run typecheck   # tsc --noEmit, 0 errors
npm run lint        # eslint src/
npm test            # vitest run, jsdom, no network
npm run build       # vite build — catches import/JSX/bundle breakage
npm run test:e2e    # headless Playwright smoke (stubbed /api boundary) — required for UI changes
```

Once `backend/pyproject.toml` exists (Phase 1+), `npm run verify:all` adds the Python Layer A gate (offline unit, `hypothesis` property, golden-fixture, and causality tests):

```bash
uv run --project backend ruff check backend
uv run --project backend ruff format --check backend
uv run --project backend mypy backend/src backend/tests
uv run --project backend pytest backend/tests
```

- `npm test` and `pytest` must be **fully green** (live Binance/network checks live under `@pytest.mark.integration` and never run in the default offline gate). A red suite is a blocker; fix it before continuing.
- `typecheck` and `mypy` must have **0 errors**. `lint` and `ruff` must have **0 errors** (warnings are visible, not fatal).
- **Design-system guard:** `lint` includes `no-restricted-syntax` on JSX `className` (hex utilities like `bg-[#...]`, default Tailwind palette colours like `neutral-*`/`rose-*`, arbitrary `text-[Npx]`, `rounded-xl+`, `shadow-xl/2xl`, `animate-in`) — these are lint **errors**. `node scripts/forbidden-classes.mjs` checks the same patterns across `src/` (excluding `src/components/ui/` and tests) and is run by `scope_check.mjs`. Tokens are listed in `docs/DESIGN_SYSTEM.md` §3.
- `test:e2e` starts its own Vite server on a fixed port and runs offline. In Phase 3+, `test:e2e:api` covers API-mode integration against FastAPI + Postgres.
- One-time setup for e2e: `npx playwright install chromium`.

If Layer A fails, stop and fix it. Never "eyeball it" past a red gate.

---

## 3. Scoped tests (only for the subsystem you touched)

`npm test` is fast, so running all of it is fine. When you want just the relevant files:

| Touched subsystem | Scoped test files |
| :--- | :--- |
| Chart Engine | `chartPerformanceAndHistory`, `chartDataPipeline`, `realtimeFeed` |
| Drawings & Plugins | `drawingCrossTimeframe`, `drawingPlacement`, `rectangleAndMeasureStats`, `volumeProfileHitTest`, `positionHandles`, `heatmapGenerator`, `footprintGenerator`, `orderFlowDelta`, `favoriteDrawingTools` |
| Indicators & Pine | `indicators`, `pinescript` |
| Trading Engine | `livePnl`, `tradingUtils`, `liveClient`, `multiAssetClient` (`backend/tests/test_phase4_paper_broker.py`, `backend/tests/test_phase6_futures_risk_live.py`, `backend/tests/test_phase7_multi_asset_and_mt5.py`) |
| Data Layer | `marketDataRepository`, `symbolMapping`, `binanceMarketRouting`, `changeIndex`, `backendApiAndMigration`, `liveClient`, `multiAssetClient` |
| Shared utils / UI primitives | `utils`, `colorUtils`, `button` |
| Watchlist & Symbol Search | `watchlist`, `watchlistUi`, `searchResults` |
| UI Shell & trading helpers | `uiShell`, `tradingUtils`, `button` |
| Backend Engine, SDK, Worker & Brokers | `backend/tests/` (`test_binance_vision`, `test_cleaner_and_resampler`, `test_cli_and_properties`, `test_fill_core_golden`, `test_causality_and_oracle`, `test_phase3_api_and_worker`, `test_phase4_paper_broker`, `test_phase5_research_and_sandbox`, `test_phase6_futures_risk_live`, `test_phase7_multi_asset_and_mt5`) |

```bash
npx vitest run src/__tests__/livePnl.test.ts
```

Tests that need a browser surface belong in the e2e smoke, not in jsdom.

---

## 4. Change scope & blast radius

Before you finish:

```bash
node scripts/scope_check.mjs
```

- **Exit 0, one code subsystem** → leaf change. Layer A plus that subsystem's scoped check. Done.
- **Exit 0, docs/tooling only** → no code tests required; keep docs in sync.
- **Exit 1 (shared file or 2+ code subsystems)** → declare the blast radius, run the **full** `npm test` plus `test:e2e`, and do Layer B.
- **Exit 1 with `FORBIDDEN UI CLASSES FOUND`** → fix the listed `src/` files before finishing (design-system guard, `docs/DESIGN_SYSTEM.md` §3).
- **Exit 1 with `FILE TOO LONG`** → a changed `src/` or `backend/src/` file is over 300 lines and not grandfathered (`AGENTS.md` §3). Split it and leave a facade barrel at the old path. `src/__tests__/` and `*.test.ts(x)` are exempt. `GRANDFATHERED` in `scripts/scope_check.mjs` is a **drain list**: when you touch one of those files, split it or add a one-line reason in the commit.
- **Size lines are advisory** (`Code churn`, `Feature-sized`, `Per-file diff …`, `Schema migrations`): they never change the exit code. What to do with them is §9.

Shared = anything under `src/lib/utils.ts`, `src/services/schemas.ts`, `src/services/stores/`, `src/pages/trading/constants.ts`, `src/components/ui/`, `src/styles/`, `src/hooks/`, `src/vendor/`. Touching these affects every subsystem that imports them — the only case where "test everything" is justified.

---

## 5. Layer B — fresh-context reviewer (wide scope only)

Spawn **one** subagent with a clean context. Give it **only** three inputs — never your reasoning, your commit message, or your mental model of the change:

- The diff itself (`git diff`, plus `git diff --name-only`).
- The affected subsystems from `docs/testing/FEATURE_MAP.md` and the acceptance criteria.
- The invariants the change must not break: `AGENTS.md` §4 (chart invariants), plus any invariant the touched feature doc names.

Require concrete evidence, not prose:

1. Exact pages/states exercised (URL + action).
2. Console error count: **0**, or each error listed.
3. Screenshot paths for each exercised state (absolute paths).
4. Exact terminal tail of `npm test` / `npm run build`.
5. Pass / fail / blocker per acceptance criterion.

The reviewer checks only the changed subsystem and its direct neighbours. A child's "done" is a claim; re-run the gate yourself before reporting green.

### 5.1 What a finding must look like

- **Max 3 findings per review**, ranked by severity.
- Each finding carries three things: **file:line**, **what actually breaks**, and a **repro** — a command, an input, or a quoted fact from the diff or `git show` of the parent commit. A finding with no repro is dropped.
- The review ends with a **"verified correct" list**: what it checked and found clean. Mandatory — it drains the make-work bias.
- **No performance finding without a measurement**: a benchmark number, or a stated complexity plus the data size it applies to. "Could be faster" is banned.
- **Style, lint, formatting, docs-drift, and design-token findings are banned** from the reviewer. Those belong to scripts, not judgement: `npm run lint`, `node scripts/forbidden-classes.mjs`, `node scripts/scope_check.mjs`, and the `AGENTS.md` §7 grep gate on `docs/`.

### 5.2 Review budget

| Trigger | Reviewers |
| :--- | :--- |
| Docs-only, rename, formatting, or a leaf change inside one subsystem with the deterministic gate green | **0** |
| Cross-subsystem or shared-file change (`node scripts/scope_check.mjs` exits 1), money math, process control, cross-platform code | **1** |
| Feature-sized single-subsystem change (advisory churn ≥ 500 — §9) | **1**, scoped to the 2–3 riskiest files the summary names — not the whole diff |

- **Hard cap: 2 fix rounds** after the first review. If findings survive that, the human decides.
- **Every ACCEPTED finding** becomes one regression test plus one line in `docs/GOTCHAS_AND_LESSONS.md`.
- **Every REJECTED finding** gets one written line saying why — so the brief improves instead of growing.

---

## 6. Anti-over-testing guardrails

- Default is Layer A only.
- One subsystem = one scoped check. Not the whole app.
- Layer B is bounded: one subagent, one checklist, one subsystem.
- Never re-test what you did not touch.
- If Layer A is green and scope is leaf, stop. "Let me just open the browser to be sure" is the token-burning behaviour this policy kills.

---

## 7. Known quirks & regression watchlist

| Area | Watchpoint |
| :--- | :--- |
| Chart | Auto-scale stays off by default; no candle jump or zoom reset on indicator hide/show or coin/timeframe switch. |
| Chart | Integer-second, deduplicated, sorted timestamps before any `setData`/`update`. |
| Chart | No `requestUpdate()` inside `dataUpdated()` — infinite RAF loop. |
| Indicators | Cross-coin/parameter change = full `setData`; sub-chart price-scale width aligned. |
| Trading | Margin checks, PnL rounding, order-status transitions, and public engine exports stay stable. |
| Data | Unit tests (Vitest and pytest) never hit the real network. Mock/fixture transport at the boundary; keep live calls in `@pytest.mark.integration`. |
| UI | Atomic Zustand selectors for tick data; no whole-store subscriptions in hot components. |
| Tests | Node 26 global `localStorage` shadows jsdom. Fix lives in `src/__tests__/setup.ts`; no per-test guards. |
| E2E | Console allowlist only covers offline noise (`Failed to load resource`, `net::ERR_`, `ERR_CONNECTION_REFUSED`). Never allowlist a real config error. |
| Windows | Backend runs on Windows with reduced sandbox: `RLIMIT_CPU`/`RLIMIT_AS` are POSIX-only, so `worker.sandbox.make_rlimit_preexec()` returns `None` there (the parent's `run_timeout` loop still kills the job, but there is **no memory cap**). Manifest lock uses `msvcrt` polling (60 s wait then `OSError`), not an indefinite `flock`. Live nodes are killed via `taskkill /T /F` — Windows has no process groups — and `os.kill(pid, 0)` must never be used as a liveness probe there (signal 0 is `CTRL_C_EVENT`). |
| Windows | `read_capped_streams()` drains stdout/stderr on threads and closes the pipes once capped: Windows pipe buffers are 4 KB, so a child printing more than that blocks in `write()` and sequential reads deadlock. |
| Scope gate | `scripts/scope_check.mjs`: size lines are advisory and never exit 1. Exit 1 only for a shared file, 2+ code subsystems, forbidden UI classes, or a changed `src/`/`backend/src/` file over 300 lines that is not in `GRANDFATHERED`. That list is a drain list — split the file or add a one-line reason when you touch one. |

---

## 8. Definition of done

A change is done only when all are true:

1. `npm run typecheck && npm run lint && npm test && npm run build` are green (exit lines in the summary).
2. `npm run test:e2e` passed if UI changed (or was explicitly skipped with a reason).
3. `node scripts/scope_check.mjs` was run and its verdict is stated.
4. The scoped tests for the touched subsystem passed.
5. Layer B review completed **if** scope was shared/cross-subsystem.
6. The matching feature doc and `docs/testing/FEATURE_MAP.md` are updated, the `AGENTS.md` §7 cross-reference map was checked, and the grep gate on `docs/` found no stale hits.
7. The summary names: what changed, what was verified, what is left.
8. Every bug fixed leaves one regression test and one line in `docs/GOTCHAS_AND_LESSONS.md`; a rejected review finding gets a one-line reason.

---

## 9. What to do with the scope_check size report

The size block is a routing signal, not a verdict. `Code churn` counts changed code lines only (tests, docs, lockfiles, migrations excluded). `Feature-sized` fires at churn ≥ 500 in one commit. `Per-file diff > 150` names files that were rewritten rather than edited.

| Script says | Human does | Coding agent does next | Review budget |
| :--- | :--- | :--- | :--- |
| Leaf, churn < 150 | nothing | Layer A + scoped tests; done | 0 |
| Leaf, churn ≥ 150 | nothing | re-read own diff once; name the riskiest file in the summary | 0 |
| **Feature-sized (≥ 500), still one subsystem** | read the summary's "riskiest files" line, skim those 2–3 files | **slice the review**: send ONLY the 2–3 riskiest files' hunks to Layer B (biggest churn, or money/state/parsing math); summary lists what changed, the 2–3 riskiest files + why, and what was NOT touched | **1**, scoped to those files (§5.2) |
| Blast radius (exit 1) | as today | full suite + Layer B on the whole diff | 1 |
| Changed file over 300 lines, not grandfathered | block the merge | split it now (facade barrel at the old path) | fix, not a review |
| Touched a grandfathered file | nothing | leave it; split it or add a one-line reason in the commit | 0 |
| Docs-only / tests-only huge diff | nothing | keep docs in sync | 0 |

- **Feature-sized is not blast radius.** A 2,500-line feature inside one subsystem is big but narrow — review the 2–3 riskiest files, not all 30. A 200-line change across two subsystems is small but wide — full suite.
- Commit message carries the routing: `feat(x): <summary> [scope: leaf|feature|blast] [churn: +N/-M]`.
