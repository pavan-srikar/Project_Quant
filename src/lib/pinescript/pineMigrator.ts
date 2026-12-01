/**
 * Universal Pine Script v1-v4 -> v5 Transpiler & Sanitizer
 * Combines comment/string-masked conversion rules (adapted from open-source-tradingview)
 * with series history index hoisting for PineTS AST execution.
 */
import {
  DOW,
  HLINE_STYLES,
  INPUT_TYPES,
  LEGACY_VARS,
  MATH_FN,
  PINE_COLORS,
  PLOT_STYLES,
  REQ_FN,
  RESERVED_V5,
  STR_FN,
  TA_FN,
  TA_VAR,
  TICKER_FN,
  collectDeclaredNames,
  maskPineSource,
  namedArg,
  rewriteCalls,
  unmaskPineSource,
  type DeclaredNames,
} from "./pineMigratorTables";
import { hoistNestedSeriesIndices } from "./pineMigratorHoist";

export interface PineMigrationResult {
  source: string;
  from: number;
  changed: boolean;
  warnings: string[];
}

const bare = (name: string) => new RegExp(`(?<![.\\w#])${name}(?![\\w])`, "g");

function splitSelfRefs(code: string, warnings: string[]): string {
  const lines = code.split("\n");
  const out: string[] = [];
  const depth = (s: string) =>
    (s.match(/[([]/g) || []).length - (s.match(/[)\]]/g) || []).length;

  for (let i = 0; i < lines.length; i++) {
    let stmt = lines[i]!;
    let j = i;
    while (depth(stmt) > 0 && j + 1 < lines.length) {
      stmt += "\n" + lines[++j];
    }
    const m = stmt.match(/^([ \t]*)([A-Za-z_]\w*)\s*=(?!=)([\s\S]*)$/);
    if (m && m[2] && new RegExp(`(?<![.\\w])${m[2]}\\s*\\[`).test(m[3] ?? "")) {
      warnings.push(`Self-referencing "${m[2]}" split into declaration and :=`);
      out.push(`${m[1]}float ${m[2]} = na`, `${m[1]}${m[2]} :=${m[3]}`);
      i = j;
      continue;
    }
    out.push(lines[i]!);
  }
  return out.join("\n");
}

function v3to4(code: string, own: DeclaredNames): string {
  code = code.replace(
    /(^|\n)([ \t]*)([A-Za-z_]\w*)\s*=\s*na\b(?!\s*\()/g,
    (_, nl, ind, n) => `${nl}${ind}float ${n} = na`,
  );
  for (const c of PINE_COLORS) {
    if (!own.vars.has(c)) {
      code = code.replace(
        new RegExp(`(?<![.\\w#])${c}(?![\\w(])(?!\\s*=(?!=))`, "g"),
        `color.${c}`,
      );
    }
  }
  code = rewriteCalls(code, "color", (a) => `color.new(${a.join(",")})`);
  code = code.replace(
    /\btype\s*=\s*(integer|float|bool|string|symbol|resolution|session|source)\b/g,
    "type=input.$1",
  );
  code = code.replace(
    new RegExp(`\\bstyle\\s*=\\s*(${PLOT_STYLES.join("|")})\\b`, "g"),
    "style=plot.style_$1",
  );
  code = code.replace(
    new RegExp(`\\blinestyle\\s*=\\s*(${HLINE_STYLES.join("|")})\\b`, "g"),
    "linestyle=hline.style_$1",
  );
  for (const d of DOW) {
    if (!own.vars.has(d)) code = code.replace(bare(d), `dayofweek.${d}`);
  }
  for (const [k, v] of Object.entries(LEGACY_VARS)) {
    if (!own.vars.has(k)) {
      code = code.replace(
        new RegExp(`(?<![.\\w])${k}(?![\\w(])(?!\\s*=(?!=))`, "g"),
        v,
      );
    }
  }
  return code;
}

function v4to5(code: string, warnings: string[], own: DeclaredNames): string {
  code = rewriteCalls(code, "study", (a) => `indicator(${a.join(",")})`);
  code = code
    .replace(/\bresolution_gaps\s*=/g, "timeframe_gaps=")
    .replace(/\bresolution\s*=(?!=)/g, "timeframe=");

  const aliases: Array<[string, string]> = [];
  code = code.replace(
    /(^|\n)[ \t]*([A-Za-z_]\w*)\s*=\s*input\.(integer|float|bool|string|symbol|resolution|session|source|color|time)[ \t]*(?=\n|$)/g,
    (_, nl, alias, t) => {
      warnings.push(`Type alias ${alias} replaced by input.${t}`);
      aliases.push([alias, t]);
      return nl;
    },
  );
  for (const [alias, t] of aliases) {
    code = code.replace(new RegExp(`\\btype\\s*=\\s*${alias}\\b`, "g"), `type=input.${t}`);
  }

  code = rewriteCalls(code, "input", (a) => {
    const idx = a.findIndex((x) => /^\s*type\s*=\s*input\.\w+/.test(x));
    if (idx < 0) return null;
    const t = a[idx]!.match(/input\.(\w+)/)?.[1] ?? "int";
    const rest = a.filter((_, j) => j !== idx);
    return `input.${INPUT_TYPES[t] || t}(${rest.join(",")})`;
  });

  code = rewriteCalls(code, "input", (a) => {
    const di = a.findIndex((x) => namedArg(x)?.k === "defval");
    const d = di >= 0 ? namedArg(a[di]!)!.v : (a[0] && !namedArg(a[0]) ? a[0].trim() : "");
    let t: string | null = null;
    if (/^-?\d+$/.test(d)) t = "int";
    else if (/^-?(\d+\.\d*|\.\d+|\d+e-?\d+)$/i.test(d)) t = "float";
    else if (/^(true|false)$/.test(d)) t = "bool";
    else if (/^(open|high|low|close|volume|hl2|hlc3|ohlc4|hlcc4)$/.test(d)) t = "source";
    else if (/^(color\.\w+|#[0-9a-fA-F]{6,8})$/.test(d)) t = "color";
    else if (new RegExp(`^${String.fromCharCode(1)}(\\d+)${String.fromCharCode(2)}$`).test(d)) t = "string";
    if (!t) return null;

    if (
      t === "int" &&
      a.some((x) => {
        const n = namedArg(x);
        return n && /^(minval|maxval|step)$/.test(n.k) && /\.\d*[1-9]/.test(n.v);
      })
    ) {
      t = "float";
    }
    const args =
      t === "int"
        ? a.map((x) => {
            const n = namedArg(x);
            return n && /^(minval|maxval|step)$/.test(n.k) && /^-?\d+\.0*$/.test(n.v)
              ? ` ${n.k}=${parseInt(n.v, 10)}`
              : x;
          })
        : a;
    return `input.${t}(${args.join(",")})`;
  });

  code = code.replace(/(?<![.\w])input\.(integer|resolution)(?![\w(])/g, (_, t) => `input.${INPUT_TYPES[t]}`);

  const oneLine = (s: string) => s.trim().replace(/\s*\n\s*/g, " ");
  const hadIff = /(?<![.\w])iff\s*\(/.test(code);
  for (let k = 0; k < 20 && /(?<![.\w])iff\s*\(/.test(code); k++) {
    code = rewriteCalls(code, "iff", (a) =>
      a.length === 3 ? `(${oneLine(a[0]!)} ? ${oneLine(a[1]!)} : ${oneLine(a[2]!)})` : null,
    );
  }
  if (hadIff) warnings.push("iff() converted to ternary (?:)");

  code = rewriteCalls(code, "offset", (a) =>
    a.length === 2 ? `(${a[0]!.trim()})[${a[1]!.trim()}]` : null,
  );
  code = code
    .replace(/\blookahead\s*=\s*true\b/g, "lookahead=barmerge.lookahead_on")
    .replace(/\blookahead\s*=\s*false\b/g, "lookahead=barmerge.lookahead_off");

  const transpPos: Record<string, number> = {
    plot: 2, bgcolor: 0, fill: 2, plotshape: 4, plotchar: 5, plotarrow: -1, barcolor: 0, hline: 2,
  };
  for (const fn of Object.keys(transpPos)) {
    code = rewriteCalls(code, fn, (a) => {
      const ti = a.findIndex((x) => namedArg(x)?.k === "transp");
      const t = ti >= 0 ? namedArg(a[ti]!)!.v : fn === "bgcolor" || fn === "fill" ? "90" : null;
      if (t == null) return null;
      const args = a.filter((_, j) => j !== ti);
      const ci = args.findIndex((x) => namedArg(x)?.k === "color");
      const posIdx = transpPos[fn]!;
      if (ci < 0 && posIdx >= 0 && posIdx < args.length && !namedArg(args[posIdx]!)) {
        const val = args[posIdx]!.trim();
        if (ti < 0 && !/^(color\.\w+|#[0-9a-fA-F]{6})$/.test(val)) return null;
        args[posIdx] = ` color.new(${val}, ${t})`;
      } else if (ci >= 0) {
        const val = namedArg(args[ci]!)!.v;
        if (ti < 0 && !/^(color\.\w+|#[0-9a-fA-F]{6})$/.test(val)) return null;
        args[ci] = ` color=color.new(${val}, ${t})`;
      } else if (ti >= 0) {
        args.push(` color=color.new(color.blue, ${t})`);
        warnings.push(`${fn}: transp without color defaulted to blue`);
      } else {
        return null;
      }
      return `${fn}(${args.join(",").replace(/^\s+/, "")})`;
    });
  }

  const prefixNs = (list: string[], ns: string) => {
    for (const f of list) {
      if (!own.fns.has(f)) {
        code = code.replace(new RegExp(`(?<![.\\w])${f}(?=\\s*\\()`, "g"), `${ns}.${f}`);
      }
    }
  };
  prefixNs(TA_FN, "ta");
  prefixNs(MATH_FN, "math");
  prefixNs(REQ_FN, "request");

  for (const [k, v] of Object.entries(TICKER_FN)) {
    if (!own.fns.has(k)) code = code.replace(new RegExp(`(?<![.\\w])${k}(?=\\s*\\()`, "g"), v);
  }
  for (const [k, v] of Object.entries(STR_FN)) {
    if (!own.fns.has(k)) code = code.replace(new RegExp(`(?<![.\\w])${k}(?=\\s*\\()`, "g"), v);
  }
  for (const f of TA_VAR) {
    if (!own.vars.has(f)) {
      code = code.replace(new RegExp(`(?<![.\\w])${f}(?![\\w(])(?!\\s*=(?!=))`, "g"), `ta.${f}`);
    }
  }
  for (const r of RESERVED_V5) {
    if (!own.vars.has(r)) continue;
    code = code.replace(new RegExp(`(?<![.\\w])${r}(?![\\w])`, "g"), (m, off: number, s: string) => {
      const after = s.slice(off + r.length);
      const before = s.slice(Math.max(0, off - 200), off);
      return /^\s*=(?!=)/.test(after) && /[(,]\s*$/.test(before) ? m : `${r}_`;
    });
    warnings.push(`"${r}" is reserved in v5, renamed to ${r}_`);
  }
  return code;
}

function rewriteEmptySecurityTimeframe(code: string, store: string[], warnings: string[]): string {
  return rewriteCalls(code, "request.security", (a) => {
    const idx = a.findIndex((x, j) => namedArg(x)?.k === "timeframe" || (j === 1 && !namedArg(x)));
    if (idx < 0) return null;
    const n = namedArg(a[idx]!);
    const v = (n ? n.v : a[idx]!).trim();
    const m = v.match(new RegExp(`^${String.fromCharCode(1)}(\\d+)${String.fromCharCode(2)}$`));
    if (!m || !/^(""|'')$/.test(store[Number(m[1])] ?? "")) return null;
    const args = a.slice();
    args[idx] = n ? " timeframe=timeframe.period" : " timeframe.period";
    warnings.push('security timeframe "" converted to timeframe.period');
    return `request.security(${args.join(",")})`;
  });
}

export function migratePineSourceDetailed(pine: string): PineMigrationResult {
  const raw = String(pine ?? "").replace(/\r\n/g, "\n");
  const vm = raw.match(/\/\/\s*@version\s*=\s*(\d+)/);
  const from = vm ? Number(vm[1]) : 1;
  const warnings: string[] = [];

  if (from >= 5) {
    const masked = maskPineSource(raw);
    const compatCode = rewriteEmptySecurityTimeframe(masked.code, masked.store, warnings);
    const unmasked = compatCode === masked.code ? raw : unmaskPineSource(compatCode, masked.store);
    const hoisted = hoistNestedSeriesIndices(unmasked);
    return {
      source: hoisted,
      from,
      changed: hoisted !== raw,
      warnings: [...new Set(warnings)],
    };
  }

  const { code: initialCode, store } = maskPineSource(raw);
  let code = initialCode;
  const own = collectDeclaredNames(code);
  if (from <= 2) code = splitSelfRefs(code, warnings);
  if (from <= 3) code = v3to4(code, own);
  code = v4to5(code, warnings, own);
  code = rewriteEmptySecurityTimeframe(code, store, warnings);

  let out = unmaskPineSource(code, store);
  out = vm ? out.replace(/\/\/\s*@version\s*=\s*\d+/, "//@version=5") : `//@version=5\n${out}`;
  if (from <= 2) warnings.push(`Converted from Pine v${from} (missing @version defaults to v1)`);
  out = hoistNestedSeriesIndices(out);

  return { source: out, from, changed: true, warnings: [...new Set(warnings)] };
}

export function migratePineSource(pine: string): string {
  return migratePineSourceDetailed(pine).source;
}
