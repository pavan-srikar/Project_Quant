#!/usr/bin/env node
/**
 * scope_check.mjs — change-isolation lock + change-size / file-shape report for Project Quant.
 *
 * Exit code:
 *   0 = leaf code change, docs/tooling only, or a new file within limits (size is advisory)
 *   1 = shared file, 2+ code subsystems, or a changed src/ + backend/src/ file over
 *       MAX_FILE_LINES that is not grandfathered
 *
 * Change size (churn) never sets exit 1; it changes how the review is sliced
 * (docs/testing/TESTING.md §9). Usage (repo root): node scripts/scope_check.mjs
 */
import { execSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const MAX_FILE_LINES = 300;
const FEATURE_CHURN = 500;
const BIG_FILE_DIFF = 150;
// Files allowed to exceed MAX_FILE_LINES — a drain list: when you touch one, split it
// or add a one-line reason in the commit. Keep in sync with docs/CONVENTIONS.md §3.
const GRANDFATHERED = new Set([
  "backend/src/worker/supervisor.py",
  "backend/src/nt_engine/runner.py",
  "src/__tests__/chartPerformanceAndHistory.test.ts",
  "src/__tests__/pinescript.test.ts",
]);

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
    match: /^backend\/src\/(quant_engine|nt_engine|quant_sdk)\//,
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

const BINARY_EXT = /\.(parquet|png|jpe?g|webp|gif|ico|zip|gz|woff2?|ttf|pdf|snap|mp4)$/i;

/** "old => new" or "dir/{a => b}/file" -> the destination path. */
function parseRenamePath(raw) {
  if (!raw.includes(" => ")) return raw;
  const braced = raw.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (braced) return `${braced[1]}${braced[3]}${braced[4]}`.replace(/\/{2,}/g, "/");
  return raw.slice(raw.indexOf(" => ") + 4);
}

function lineCount(file) {
  const abs = path.join(ROOT, file);
  if (BINARY_EXT.test(file) || !existsSync(abs)) return 0;
  const text = readFileSync(abs, "utf8");
  if (!text) return 0;
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n").length;
}

/**
 * Per-file added/removed for the working tree. numstat carries nothing for untracked
 * files (i.e. every new file), so those are sized by reading the file. -M keeps a
 * rename at its real delta instead of counting a full delete + full add.
 */
function diffStats() {
  const stats = new Map();
  const tracked = execSync("git diff --numstat -M HEAD", { cwd: ROOT, encoding: "utf8" });
  for (const line of tracked.split("\n")) {
    if (!line.trim()) continue;
    const [addedRaw, removedRaw, ...rest] = line.split("\t");
    const file = parseRenamePath(rest.join("\t"));
    if (!file) continue;
    const added = addedRaw === "-" ? 0 : Number(addedRaw) || 0;
    const removed = removedRaw === "-" ? 0 : Number(removedRaw) || 0;
    const prev = stats.get(file) ?? { added: 0, removed: 0 };
    stats.set(file, { added: prev.added + added, removed: prev.removed + removed });
  }
  const untracked = execSync("git ls-files --others --exclude-standard", {
    cwd: ROOT,
    encoding: "utf8",
  });
  for (const raw of untracked.split("\n")) {
    const file = raw.trim();
    if (file) stats.set(file, { added: lineCount(file), removed: 0 });
  }
  return stats;
}

const stats = diffStats();
const files = [...stats.keys()];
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
const codeFiles = new Set();

for (const file of files) {
  let hit = false;
  for (const sub of SUBSYSTEMS) {
    if (sub.match.test(file)) {
      touched.set(sub.name, sub.code);
      if (sub.code) codeFiles.add(file);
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

let churnAdded = 0;
let churnRemoved = 0;
const perFile = [];
const migrations = [];
for (const file of files) {
  const s = stats.get(file) ?? { added: 0, removed: 0 };
  if (/^database\/migrations\//.test(file)) {
    migrations.push(file);
    continue;
  }
  if (!codeFiles.has(file)) continue; // tests, docs, tooling, lockfiles
  churnAdded += s.added;
  churnRemoved += s.removed;
  perFile.push({ file, added: s.added, removed: s.removed, churn: s.added + s.removed });
}
const churn = churnAdded + churnRemoved;
const bigDiffs = perFile
  .filter((f) => f.churn > BIG_FILE_DIFF)
  .sort((a, b) => b.churn - a.churn);

const tooLong = [];
const grandfathered = [];
for (const file of codeFiles) {
  if (!/^(src\/|backend\/src\/)/.test(file)) continue;
  if (/__tests__\//.test(file) || /\.test\.tsx?$/.test(file)) continue;
  const lines = lineCount(file);
  if (lines <= MAX_FILE_LINES) continue;
  (GRANDFATHERED.has(file) ? grandfathered : tooLong).push({ file, lines });
}

console.log("-- Change size (advisory) -------------------");
console.log(
  `Code churn: ${churn} lines (+${churnAdded}/−${churnRemoved}) across ${perFile.filter((f) => f.churn > 0).length} files  [tests/docs/lockfiles/migrations excluded]`,
);
if (churn >= FEATURE_CHURN) {
  console.log(
    `Feature-sized (>= ${FEATURE_CHURN} churn, one commit): slice the review — name the 2-3 riskiest files (docs/testing/TESTING.md §9).`,
  );
}
if (bigDiffs.length) {
  console.log(`Per-file diff > ${BIG_FILE_DIFF} lines:`);
  for (const f of bigDiffs.slice(0, 10)) {
    console.log(`  - ${f.file} (+${f.added}/−${f.removed})`);
  }
}
if (migrations.length) console.log(`Schema migrations: ${migrations.length} file(s) — not counted as churn`);
for (const f of grandfathered) {
  console.log(`Line limit: ${f.file} (${f.lines} lines) — grandfathered; split it or explain in the commit.`);
}
for (const f of tooLong) console.log(`! Over ${MAX_FILE_LINES} lines: ${f.file} (${f.lines}) — SPLIT THIS FILE.`);
console.log("---------------------------------------------");

if (tooLong.length > 0) {
  console.log(
    `\nFILE TOO LONG — split ${tooLong.length} changed file(s) over ${MAX_FILE_LINES} lines (facade barrel at the old path; AGENTS.md §3).`,
  );
  process.exit(1);
}

if (shared.size > 0 || codeSubsystems.length > 1) {
  console.log(
    "\nBLAST RADIUS > 1. Declare the scope, run the FULL suite + test:e2e, and use a fresh-context review (docs/testing/TESTING.md).",
  );
  process.exit(1);
}

if (codeSubsystems.length === 0) {
  console.log("\nDocs/tooling only -- no code tests required (keep docs in sync).");
  process.exit(0);
}

console.log("\nLeaf code change. Scoped tests only (see docs/testing/TESTING.md).");
process.exit(0);
