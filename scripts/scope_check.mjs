#!/usr/bin/env node
/**
 * scope_check.mjs — change-isolation lock for Project Quant.
 *
 * Prints which subsystems the current git diff (tracked + untracked) touches,
 * and flags shared or cross-subsystem changes.
 *
 * Exit code:
 *   0 = leaf code change, or docs/tooling only -> scoped tests only
 *   1 = shared file or 2+ code subsystems -> full suite + fresh-context review
 *
 * Usage (from repo root): node scripts/scope_check.mjs
 */
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Ownership map — keep in sync with docs/testing/FEATURE_MAP.md.
// Order matters: the first matching subsystem wins. Specific subsystems come
// before the UI Shell catch-all for the rest of src/pages/trading.
const SUBSYSTEMS = [
  {
    name: "Chart Engine",
    code: true,
    match:
      /^src\/pages\/trading\/(chart\/|chart-toolbar\/|chart-settings\/|chart-templates\/|ChartPanel\.tsx|ChartToolbar\.tsx|ChartContextMenu\.tsx|ChartSettingsDialog\.tsx|ChartTemplatesMenu\.tsx)/,
  },
  {
    name: "Drawings & Plugins",
    code: true,
    match:
      /^src\/(lib\/chart-plugins\/|pages\/trading\/(drawing-overlay\/|drawing-rail\/|DrawingToolRail\.tsx|DrawingToolsOverlay\.tsx|drawingStyles\.ts|drawingToolMeta\.ts|ObjectTreePanel\.tsx))/,
  },
  {
    name: "Indicators & Pine Script",
    code: true,
    match:
      /^src\/(lib\/(indicators|pinescript)\/|pages\/trading\/(bottom-indicators\/|BottomIndicatorsPanel\.tsx|useIndicators\.ts|useIndicatorsBuiltins\.ts|useIndicatorsPineApply\.ts)|components\/(indicator-settings\/|IndicatorSettingsModal\.tsx))/,
  },
  {
    name: "Trading Engine",
    code: true,
    match:
      /^src\/(lib\/livePnl\.ts|pages\/trading\/(order-panel\/|backtester\/|OrderPanel\.tsx|OrdersTable\.tsx|PositionsTable\.tsx|bottom-panel\/|BottomPanel\.tsx|useSlTpDrag\.ts)|components\/(trading-dialogs\/|TradingDialogs\.tsx))/,
  },
  {
    name: "Data Layer",
    code: true,
    match:
      /^src\/(lib\/dataCoverage\.ts|services\/(market-data\/|api\/|api\.ts|ws\.ts|queries\/)|components\/(market-data-bridge\/|MarketDataBridge\.tsx|ConnectionIndicator\.tsx))/,
  },
  {
    name: "Watchlist & Symbol Search",
    code: true,
    match:
      /^src\/(pages\/trading\/(watchlist\/|WatchlistPanel\.tsx)|components\/(symbol-search\/|SymbolSearchModal\.tsx))/,
  },
  {
    name: "UI Shell & Layout",
    code: true,
    match:
      /^src\/(pages\/(trading-page\/|TradingPage\.tsx|AiTraderPage\.tsx)|pages\/trading\/|components\/(mobile-trading\/|MobileTradingPanel\.tsx|color-picker\/|ErrorBoundary\.tsx))/,
  },
  {
    name: "Backend Engine & SDK",
    code: true,
    match: /^backend\/src\/(quant_engine|quant_sdk)\//,
  },
  {
    name: "Backend API, Worker & Brokers",
    code: true,
    match: /^(backend\/src\/(api|worker|brokers)\/|mt5_bridge\/)/,
  },
  {
    name: "Database",
    code: true,
    match: /^database\//,
  },
  {
    name: "Tests & tooling",
    code: false,
    match:
      /^(src\/__tests__\/|tests\/|backend\/tests\/|backend\/(pyproject\.toml|uv\.lock)|scripts\/|playwright(\.[a-z0-9_-]+)?\.config\.|vitest\.config\.|vite\.config\.|tsconfig\.json|eslint\.config\.|package(-lock)?\.json|index\.html|postcss\.config\.|tailwind\.config\.)/,
  },
  {
    name: "Docs",
    code: false,
    match: /^(docs\/|AGENTS\.md|GEMINI\.md|\.agents\/|README\.md|REFACTOR_PLAN\.md|LICENSE|\.gitignore)/,
  },
];

// Cross-cutting paths: touching one affects every subsystem that imports it.
const SHARED = [
  { name: "shared utils", match: /^src\/lib\/(utils|colorUtils)\.ts$/ },
  { name: "shared schemas", match: /^src\/services\/schemas\.ts$/ },
  { name: "shared stores", match: /^src\/services\/(stores\/|store\.tsx|toast\.ts)/ },
  { name: "shared constants", match: /^src\/pages\/trading\/constants\.ts$/ },
  { name: "shared UI primitives", match: /^src\/components\/ui\// },
  { name: "shared hooks", match: /^src\/hooks\// },
  { name: "styles", match: /^src\/styles\// },
  { name: "vendor shims", match: /^src\/vendor\// },
];

function gitFiles() {
  const tracked = execSync("git diff --name-only HEAD", { cwd: ROOT, encoding: "utf8" });
  const untracked = execSync("git ls-files --others --exclude-standard", {
    cwd: ROOT,
    encoding: "utf8",
  });
  return [...tracked.split("\n"), ...untracked.split("\n")]
    .map((f) => f.trim())
    .filter(Boolean);
}

const files = gitFiles();
if (files.length === 0) {
  console.log("No changes in working tree. Nothing to scope.");
  process.exit(0);
}

// Design-system regression guard: banned vibecoded classes anywhere in src/.
const forbidden = spawnSync(
  process.execPath,
  [path.join(ROOT, "scripts", "forbidden-classes.mjs")],
  { cwd: ROOT, encoding: "utf8" },
);
if (forbidden.stdout) console.log(forbidden.stdout.trimEnd());
if (forbidden.status !== 0) {
  console.error(
    "\nFORBIDDEN UI CLASSES FOUND — replace with tokens/primitives (docs/DESIGN_SYSTEM.md §3).",
  );
  process.exit(1);
}

const touched = new Map();
const shared = new Set();
const unclassified = [];

for (const file of files) {
  let hit = false;
  for (const sub of SUBSYSTEMS) {
    if (sub.match.test(file)) {
      touched.set(sub.name, sub.code);
      hit = true;
      break;
    }
  }
  for (const s of SHARED) {
    if (s.match.test(file)) shared.add(`${file} -> ${s.name}`);
  }
  if (!hit) unclassified.push(file);
}

const codeSubsystems = [...touched.entries()]
  .filter(([, code]) => code)
  .map(([name]) => name);

console.log("-- Change scope ------------------------------");
console.log(`Files changed: ${files.length}`);
console.log(`Subsystems touched (${touched.size}):`);
for (const [name] of touched) console.log(`  - ${name}`);
if (shared.size) {
  console.log("\n! Shared / cross-subsystem files:");
  for (const s of shared) console.log(`  - ${s}`);
}
if (unclassified.length) {
  console.log("\n? Unclassified (no owner -- confirm before finishing):");
  for (const f of unclassified) console.log(`  - ${f}`);
}
console.log("---------------------------------------------");

if (shared.size > 0 || codeSubsystems.length > 1) {
  console.log(
    "\nBLAST RADIUS > 1. Declare the scope, run the FULL suite + test:e2e, and use a fresh-context review (docs/testing/TESTING.md)."
  );
  process.exit(1);
}

if (codeSubsystems.length === 0) {
  console.log("\nDocs/tooling only -- no code tests required (keep docs in sync).");
  process.exit(0);
}

console.log("\nLeaf code change. Scoped tests only (see docs/testing/TESTING.md).");
process.exit(0);
