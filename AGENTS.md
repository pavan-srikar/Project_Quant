# Instructions for AI Coding Agents — Project Quant

This file is the law. `GEMINI.md` and `.agents/rules/` are pointers to it. Read this file from disk at the start of every session; do not trust a stale copy in your context.

## 1. Read order (mandatory)

1. `docs/ARCHITECTURE.md` → Section 1 routing index. Identify the subsystem.
2. `docs/testing/FEATURE_MAP.md` → the owner directories and covering tests for that subsystem.
3. The one feature doc in `docs/` for that subsystem.
4. For **any UI/component work**, read `docs/DESIGN_SYSTEM.md` before writing JSX: reuse `src/components/ui/` primitives (Button, Card, Tooltip), use theme tokens, and never rebuild a card/button/tooltip.
5. Open **only** the 1–2 source files the task needs.

Never scan the repo: no `find`, no whole-tree `grep`, no listing parent folders. Stop reading as soon as you can act.

## 2. Change isolation

- Every subsystem has exactly one owner directory (see `docs/testing/FEATURE_MAP.md`).
- Shared paths affect every subsystem: `src/lib/utils.ts`, `src/services/schemas.ts`, `src/services/stores/`, `src/pages/trading/constants.ts`, `src/components/ui/`, `src/styles/`, `src/hooks/`, `src/vendor/`.
- Editing shared code or a second subsystem is a blast radius: say so in your reply, run the full suite, and use the Layer B review in `docs/testing/TESTING.md` (§5.1 finding rules, §5.2 review budget).
- Run `node scripts/scope_check.mjs` before you finish. It reads the git diff and tells you what you actually touched. Its size lines (`Code churn`, `Feature-sized`, `Per-file diff`) are advisory and never exit 1 — what to do with a feature-sized report is `docs/testing/TESTING.md` §9.

## 3. Hard constraints

- Every file in `src/` stays **under 300 lines**. Split into focused modules and leave a facade barrel at the old path. Keep Python modules in `backend/src/` small and single-purpose as well. `src/__tests__/` and `*.test.ts(x)` are exempt; `GRANDFATHERED` in `scripts/scope_check.mjs` is a drain list, and `node scripts/scope_check.mjs` exits 1 when a changed file breaks the limit.
- TypeScript stays strict (`npm run typecheck`); Python stays strict (`ruff`, `mypy`). No **new** `any`, `@ts-ignore`, `# type: ignore`, or lint-disable without a one-line reason on the same line.
- Public exports, localStorage keys, query keys, event-bus payloads, and schemas stay stable unless the task asks to change them.
- Refactors are behaviour-neutral: zero behaviour change, zero new features, zero breaking of public APIs or storage schemas.
- No new dependency, package, or service without an explicit ask.
- Presentation stays in components; math, state, and parsing stay in hooks/services/lib.

## 4. Chart invariants (never overwrite)

- **Auto-scale off by default** (`chartPrefs.autoScale = false`). Never leave `priceScale("right").applyOptions({ autoScale: true })` enabled on indicator add/hide/remove/prune, `isNewChart`, or symbol switches. Momentary framing must restore `autoScale: false` when `!chartPrefs.autoScale`.
- **No candle jump on indicator hide/show**: never change `autoScale`, `timeScale.rightOffset`, `setVisibleLogicalRange`, or recreate `ChartPanel` `colors` for that.
- **Preserve zoom ratio, visible price range & right X-axis edge** across coin and timeframe switches (`barSpacing`, `visibleBars`, `rightOffset`; `{ min, max }` price lock via `setChartPriceRange`; rightmost-candle anchoring `lastVisibleEndTime - newTfSec` expanding leftwards without clamping `from` to `0` on `>=100`-bar datasets, and never clearing `historicalTargetTime` from stale previous-timeframe `allCandles` or dropping left-side bars on forward live-edge transitions).
- **Cross-coin invalidation**: `SeriesState`, `timePriceMap`, and overlay `setOrAdd` must fingerprint `firstBarTime`, `firstBarClose`, and parameter keys so coin/parameter changes run a full `setData(...)`, not a live-tick `update(...)`.

## 5. Verification gate

Follow `docs/testing/TESTING.md`. The default gate after every code change:

```bash
npm run typecheck && npm run lint && npm test && npm run build
node scripts/scope_check.mjs
```

Once `backend/pyproject.toml` exists (Phase 1+), run the unified TS + Python gate (`npm run verify:all`):

```bash
uv run --project backend ruff check backend
uv run --project backend ruff format --check backend
uv run --project backend mypy backend/src backend/tests
uv run --project backend pytest backend/tests
```

UI-touching changes also run `npm run test:e2e` (and `npm run test:e2e:api` once Phase 3+ API mode exists). Do not report "green" without the real exit lines. A failing suite is a blocker, not an opinion.

## 6. Anti-slop rules

- Delete before you add. No speculative abstraction, generic factory, wrapper, or config layer for a single caller.
- Touch only what the task needs. No drive-by rename, reformat, or "while I was there" cleanup.
- No silent behaviour changes. If you spot an adjacent bug, report it; do not widen scope to fix it.
- Fix the root cause, not the symptom, and fix the sibling call path if it shares the flaw.
- No dead code, placeholders, or TODO comments left behind.
- Match the existing style. Reuse existing components, hooks, and utilities instead of writing twins. See `docs/DESIGN_SYSTEM.md` for the UI reuse rules and primitive inventory.
- Design tokens + primitives only. `npm run lint` and `node scripts/forbidden-classes.mjs` (run by `scope_check.mjs`) fail on raw hex utilities, default Tailwind palette colours, arbitrary `text-[Npx]`, `rounded-xl+`, `shadow-xl/2xl`, and `animate-in`/`fade-in-0`/`zoom-in-95`/`slide-in-*`; use the tokens and `src/components/ui/` primitives in `docs/DESIGN_SYSTEM.md` §2–3.
- Stop when the acceptance criteria pass. Extra polish is a separate task.

## 7. Documentation sync

- Code change → update the matching feature doc in `docs/` and, if structure moved, `docs/ARCHITECTURE.md`.
- Add, rename, or remove a primitive in `src/components/ui/` → update `docs/DESIGN_SYSTEM.md` §2 and the directory listing in `docs/UI_AND_STYLING.md`.
- Button, workflow, or owner change → update `docs/testing/FEATURE_MAP.md`.
- Test or gate change → update `docs/testing/TESTING.md`.
- If a rule here changes, update this file first; pointers follow it.

**Cross-reference map — a change is not done until every doc that *describes the old behaviour* is fixed (MANDATORY, in the same commit):**

| If you changed… | You must also check/update… |
| --- | --- |
| Chart canvas, framing, scaling, `chartPrefs`, price-scale lock, crosshair | `docs/CHART_ENGINE.md`, `docs/GOTCHAS_AND_LESSONS.md`, `AGENTS.md` §4 if an invariant moved, `docs/testing/FEATURE_MAP.md` |
| Drawing tools, chart plugins, footprint, heatmap | `docs/DRAWINGS_AND_PLUGINS.md`, `docs/testing/FEATURE_MAP.md` |
| Indicator math, params, defaults, Pine parser/apply, bottom indicator panel | `docs/INDICATORS.md`, `docs/testing/FEATURE_MAP.md` |
| Orders, fill engine, positions, PnL, risk guard, brokers, backtester, trade dialogs | `docs/TRADING_ENGINE.md`, `docs/testing/FEATURE_MAP.md` |
| Market data, feeds/WebSocket, repository, Binance klines, Parquet lake, CSV / Download Data, API client, query keys | `docs/DATA_LAYER.md`, `docs/testing/FEATURE_MAP.md` |
| UI layout, panels/docks, toolbar, sidebar, mobile drawer, theme tokens, CSS classes | `docs/UI_AND_STYLING.md`, `docs/DESIGN_SYSTEM.md` |
| Design tokens, Tailwind config, `src/components/ui/` primitives, `components.json`, `scripts/forbidden-classes.mjs` | `docs/DESIGN_SYSTEM.md` (§2 inventory), `docs/UI_AND_STYLING.md`, `docs/testing/TESTING.md` |
| Watchlist, symbol search/picker, persistence keys | `docs/WATCHLIST_AND_SEARCH.md`, `docs/testing/FEATURE_MAP.md` |
| Any file created, renamed, or moved; new subsystem, route, or module | `docs/ARCHITECTURE.md` §1 routing index + subsystem table, `docs/testing/FEATURE_MAP.md`, `docs/CONVENTIONS.md` if code-location rules moved |
| Build/test scripts, `package.json` scripts, `scripts/*.mjs`, pytest/ruff/mypy config | `docs/testing/TESTING.md`, `docs/CONVENTIONS.md` §4 |
| Shared store schema, localStorage key, query key, event-bus payload, API schema | `docs/DATA_LAYER.md`, `docs/ARCHITECTURE.md`, `docs/testing/FEATURE_MAP.md` |
| Dependency added, removed, or upgraded | `docs/CONVENTIONS.md` §1, `docs/DESIGN_SYSTEM.md` if it is a UI/Radix dep |

- **Grep gate before finishing (MANDATORY):** before you claim a change is complete, `grep -rn` `docs/` (plus `AGENTS.md` and `README.md`) for the old behaviour / old number / old label / old path / old filename you just changed, and fix every hit that is now wrong. This grep is scoped to docs and is not the forbidden whole-tree scan. Last-commit-only reasoning is not enough: docs that merely *reference* the feature go stale too.

## 8. Definition of done

1. The commands in §5 ran and their exit lines are in your summary.
2. `scope_check.mjs` was run; its verdict is stated.
3. The scoped tests for the touched subsystem passed.
4. Docs and feature map are in sync, and the §7 grep gate ran on `docs/` with every stale hit fixed.
5. Your summary says what changed, what was verified, and what is left.
6. Every bug fixed leaves one regression test and one line in `docs/GOTCHAS_AND_LESSONS.md`; a rejected review finding gets a one-line reason.

Project Quant is a single-app terminal. There is no version-bump protocol and no CI pipeline — do not invent one.
