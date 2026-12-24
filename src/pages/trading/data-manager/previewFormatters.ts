import type { PreviewCandleDto } from "../../../services/api/dataClient.ts";

/** Merge older + existing candles, deduplicated by timestamp and sorted ascending. */
export function mergePreviewCandles(
  older: PreviewCandleDto[],
  existing: PreviewCandleDto[],
): { merged: PreviewCandleDto[]; addedCount: number; prependedCount: number } {
  const byTime = new Map<number, PreviewCandleDto>();
  for (const c of older) byTime.set(c.time, c);
  // Existing bars always win on exact timestamp collision
  for (const c of existing) byTime.set(c.time, c);
  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const prevFirst = existing[0]?.time;
  const prependedCount =
    prevFirst === undefined ? 0 : merged.filter((b) => b.time < prevFirst).length;
  return {
    merged,
    addedCount: Math.max(0, merged.length - existing.length),
    prependedCount,
  };
}

/** Infer sensible price display precision from asset class, symbol, and candle magnitude. */
export function inferPricePrecision(
  bars: PreviewCandleDto[],
  assetClass = "",
  symbol = "",
): { precision: number; minMove: number } {
  const ac = assetClass.toLowerCase();
  const sym = symbol.toUpperCase();
  if (ac === "forex" || sym.endsWith("=X")) {
    const isJpy = sym.includes("JPY");
    const precision = isJpy ? 3 : 5;
    return { precision, minMove: Math.pow(10, -precision) };
  }
  const sample = bars[bars.length - 1]?.close ?? bars[0]?.close ?? 100;
  const abs = Math.abs(sample);
  let precision = 2;
  if (abs > 0 && abs < 0.0001) precision = 8;
  else if (abs > 0 && abs < 0.01) precision = 6;
  else if (abs > 0 && abs < 1) precision = 5;
  else if (abs > 0 && abs < 10) precision = 4;
  return { precision, minMove: Math.pow(10, -precision) };
}

export function fmtPrice(v: number, precision = 2): string {
  if (!Number.isFinite(v)) return "—";
  if (Math.abs(v) >= 1000) {
    return v.toLocaleString(undefined, {
      minimumFractionDigits: Math.min(precision, 2),
      maximumFractionDigits: Math.min(precision, 2),
    });
  }
  return v.toFixed(precision);
}

export function fmtVolume(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2).replace(/\.?0+$/, "");
}

export function fmtPreviewTime(sec: number, interval: string): string {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  const iso = new Date(sec * 1000).toISOString();
  if (interval === "1d" || interval === "1w") return `${iso.slice(0, 10)} UTC`;
  return `${iso.replace("T", " ").slice(0, 16)} UTC`;
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/** Format epoch ms as "YYYY Mon D" in UTC (e.g. "2025 Jan 1"). */
export function fmtLongDateUtc(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  return `${d.getUTCFullYear()} ${MONTH_NAMES[d.getUTCMonth()] ?? ""} ${d.getUTCDate()}`;
}

/** Format epoch ms as "DD-MM-YYYY" in UTC (e.g. "01-01-2025"). */
export function fmtDateDMY(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}-${mm}-${d.getUTCFullYear()}`;
}
