#!/usr/bin/env node
/**
 * forbidden-classes.mjs — UI design-system regression guard for Project Quant.
 *
 * Fails if any source file still uses the old "vibecoded" styling escapes
 * instead of the shared tokens / primitives (see docs/DESIGN_SYSTEM.md §3):
 *   - raw hex utility classes (bg-[#...], text-[#...], border-[#...], ...)
 *   - arbitrary rgba shadows (shadow-[...rgba(...)])
 *   - default Tailwind palette colours (neutral/gray/slate/zinc/stone/rose/red/...)
 *   - arbitrary pixel text sizes (text-[10px] etc)
 *   - one-off radii (rounded-xl/2xl/3xl) and heavy shadows (shadow-xl/2xl)
 *   - no-op animate-in / fade-in-0 / zoom-in-95 / slide-in-* classes
 *
 * Primitives in src/components/ui/ and tests are excluded.
 * Usage (from repo root): node scripts/forbidden-classes.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.join(ROOT, "src");
const EXCLUDED_DIRS = [path.join(SRC, "components", "ui"), path.join(SRC, "__tests__")];

const FORBIDDEN = [
  { name: "hex utility class", re: /\[#[0-9a-fA-F]{3,8}\]/ },
  { name: "arbitrary rgba shadow", re: /shadow-\[[^\]]*rgba?\(/ },
  {
    name: "default Tailwind palette colour",
    re: /\b(?:bg|text|border|divide|ring|fill|stroke|from|via|to)-(?:neutral|gray|slate|zinc|stone|rose|red|green|emerald|amber|yellow|blue|purple|violet|indigo|pink|cyan|teal|lime|orange|sky|fuchsia)-\d{2,3}\b/,
  },
  { name: "arbitrary text size", re: /\btext-\[\d+px\]/ },
  { name: "one-off radius", re: /\brounded-(?:xl|2xl|3xl)\b/ },
  { name: "heavy shadow", re: /\bshadow-(?:2xl|xl)\b/ },
  { name: "no-op animation class", re: /\b(?:animate-in|fade-in-0|zoom-in-95|slide-in-from-[a-z]+)\b/ },
];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (EXCLUDED_DIRS.some((ex) => full === ex || full.startsWith(ex + path.sep))) continue;
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (/\.(tsx|ts)$/.test(entry) && !entry.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const offenders = [];
for (const file of walk(SRC)) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    for (const rule of FORBIDDEN) {
      const m = line.match(rule.re);
      if (m) {
        offenders.push(
          `${path.relative(ROOT, file)}:${idx + 1} [${rule.name}] ${m[0]}`,
        );
      }
    }
  });
}

if (offenders.length === 0) {
  console.log("forbidden-classes: clean — no vibecoded styling escapes in src/.");
  process.exit(0);
}

console.log(`forbidden-classes: ${offenders.length} offending line(s):`);
for (const o of offenders) console.log(`  ${o}`);
process.exit(1);
