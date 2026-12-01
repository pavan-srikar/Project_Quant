/**
 * Pine Script v1-v4 -> v5 Migration Tables & String/Comment Masking Helpers
 * Adapted from open-source-tradingview (TradeX) pine_convert.js.
 */

export const TA_FN = (
  "alma atr bb bbw cci cmo cog dmi ema hma kc kcw linreg macd mfi mom rma roc rsi sar " +
  "sma stoch supertrend swma tsi vwma wma wpr barssince change correlation cross crossover " +
  "crossunder cum dev falling highest highestbars lowest lowestbars median mode " +
  "percentile_linear_interpolation percentile_nearest_rank percentrank pivothigh pivotlow " +
  "range rising stdev valuewhen variance"
).split(" ");

export const TA_VAR = "accdist iii nvi obv pvi pvt tr vwap wad wvad".split(" ");

export const MATH_FN = (
  "abs acos asin atan avg ceil cos exp floor log log10 max min pow random round " +
  "round_to_mintick sign sin sqrt sum tan todegrees toradians"
).split(" ");

export const REQ_FN = "financial quandl security splits dividends earnings".split(" ");

export const TICKER_FN: Record<string, string> = {
  heikinashi: "ticker.heikinashi",
  kagi: "ticker.kagi",
  linebreak: "ticker.linebreak",
  pointfigure: "ticker.pointfigure",
  renko: "ticker.renko",
  tickerid: "ticker.new",
};

export const STR_FN: Record<string, string> = {
  tostring: "str.tostring",
  tonumber: "str.tonumber",
};

export const PINE_COLORS =
  "aqua black blue fuchsia gray green lime maroon navy olive orange purple red silver teal white yellow".split(" ");

export const PLOT_STYLES =
  "line stepline histogram cross area columns circles linebr areabr".split(" ");

export const HLINE_STYLES = "solid dotted dashed".split(" ");

export const INPUT_TYPES: Record<string, string> = {
  integer: "int",
  float: "float",
  bool: "bool",
  string: "string",
  symbol: "symbol",
  resolution: "timeframe",
  session: "session",
  source: "source",
  color: "color",
  time: "time",
};

export const RESERVED_V5 =
  "catch class do ellipse in is polygon range return struct text throw try".split(" ");

export const DOW =
  "sunday monday tuesday wednesday thursday friday saturday".split(" ");

export const LEGACY_VARS: Record<string, string> = {
  period: "timeframe.period",
  isintraday: "timeframe.isintraday",
  isdaily: "timeframe.isdaily",
  isweekly: "timeframe.isweekly",
  ismonthly: "timeframe.ismonthly",
  isdwm: "timeframe.isdwm",
  interval: "timeframe.multiplier",
  tickerid: "syminfo.tickerid",
  ticker: "syminfo.ticker",
  n: "bar_index",
};

export interface MaskedSource {
  code: string;
  store: string[];
}

/** Replaces comments and string literals with placeholders so regex rewrites never corrupt them. */
export function maskPineSource(src: string): MaskedSource {
  const store: string[] = [];
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      let j = src.indexOf("\n", i);
      if (j < 0) j = src.length;
      store.push(src.slice(i, j));
      out += `\u0001${store.length - 1}\u0002`;
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== "\n") {
        if (src[j] === "\\") j++;
        j++;
      }
      j = Math.min(j + 1, src.length);
      store.push(src.slice(i, j));
      out += `\u0001${store.length - 1}\u0002`;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return { code: out, store };
}

export function unmaskPineSource(code: string, store: string[]): string {
  const phRe = new RegExp(`${String.fromCharCode(1)}(\\d+)${String.fromCharCode(2)}`, "g");
  return code.replace(phRe, (_, idx) => store[Number(idx)] ?? "");
}

function matchParen(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitCallArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur.trim() !== "" || out.length > 0) out.push(cur);
  return out;
}

export function namedArg(a: string): { k: string; v: string } | null {
  const m = a.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]*)$/);
  return m && m[1] ? { k: m[1], v: (m[2] ?? "").trim() } : null;
}

/** Rewrites bare calls to `name(...)` (never method/field accesses) via callback. */
export function rewriteCalls(
  code: string,
  name: string,
  fn: (args: string[], full: string) => string | null,
): string {
  const re = new RegExp(`(?<![.\\w])${name.replace(".", "\\.")}\\s*\\(`, "g");
  let m: RegExpExecArray | null;
  let out = "";
  let last = 0;
  while ((m = re.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchParen(code, open);
    if (close < 0) break;
    const rep = fn(splitCallArgs(code.slice(open + 1, close)), code.slice(m.index, close + 1));
    if (rep == null) continue;
    out += code.slice(last, m.index) + rep;
    last = close + 1;
    re.lastIndex = close + 1;
  }
  return out + code.slice(last);
}

export interface DeclaredNames {
  vars: Set<string>;
  fns: Set<string>;
}

/** Collects script-declared variable, parameter, and function names to prevent clobbering them. */
export function collectDeclaredNames(code: string): DeclaredNames {
  const vars = new Set<string>();
  const fns = new Set<string>();
  let m: RegExpExecArray | null;

  const fd = /(?:^|\n)[ \t]*([A-Za-z_]\w*)\s*\([^()\n]*\)\s*=>/g;
  while ((m = fd.exec(code))) if (m[1]) fns.add(m[1]);

  const vr =
    /(?:^|\n)[ \t]*(?:var\s+|varip\s+)?(?:(?:float|int|bool|string|color|line|label|box|table)\s+)?([A-Za-z_]\w*)\s*(?:=(?!=)|\([^()\n]*\)\s*=>)/g;
  while ((m = vr.exec(code))) if (m[1]) vars.add(m[1]);

  const tup = /\[\s*([\w\s,]+)\]\s*=(?!=)/g;
  while ((m = tup.exec(code))) {
    if (m[1]) m[1].split(",").forEach((x) => vars.add(x.trim()));
  }

  const fr = /\bfor\s+([A-Za-z_]\w*)\s*=/g;
  while ((m = fr.exec(code))) if (m[1]) vars.add(m[1]);

  const fp = /([A-Za-z_]\w*)\s*\(([^()\n]*)\)\s*=>/g;
  while ((m = fp.exec(code))) {
    if (!m[2]) continue;
    m[2].split(",").forEach((x) => {
      const n = x.trim().split(/\s+/).pop();
      if (n) vars.add(n.replace(/=.*/, ""));
    });
  }

  return { vars, fns };
}
