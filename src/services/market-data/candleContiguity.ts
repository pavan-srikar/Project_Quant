import type { Candle } from "../schemas.ts";
import { TF_SECONDS } from "./binanceClient.ts";

/**
 * Validates that two candle chunks connect or overlap without a multi-interval gap.
 * Allows up to 4 bar intervals or 4 calendar days (for weekend forex/traditional gaps).
 */
export function areCandlesConnecting(a: Candle[], b: Candle[], timeframe: string): boolean {
  if (a.length === 0 || b.length === 0) return true;
  const intervalSec = TF_SECONDS[timeframe] ?? 3600;
  const maxGapSec = Math.max(intervalSec * 4, 4 * 86400);
  const aFirst = a[0]!.time;
  const aLast = a[a.length - 1]!.time;
  const bFirst = b[0]!.time;
  const bLast = b[b.length - 1]!.time;

  if (bLast < aFirst) return (aFirst - bLast) <= maxGapSec;
  if (aLast < bFirst) return (bFirst - aLast) <= maxGapSec;
  return true;
}

/**
 * Checks for any internal multi-interval discontinuity within a candle series.
 */
export function hasDiscontinuity(bars: Candle[], timeframe: string): boolean {
  if (bars.length < 2) return false;
  const intervalSec = TF_SECONDS[timeframe] ?? 3600;
  const maxGapSec = Math.max(intervalSec * 4, 4 * 86400);
  for (let i = 1; i < bars.length; i++) {
    if (bars[i]!.time - bars[i - 1]!.time > maxGapSec) return true;
  }
  return false;
}

export function mergeCandleArrays(a: Candle[], b: Candle[]): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of a) map.set(c.time, c);
  for (const c of b) map.set(c.time, c);
  return Array.from(map.values()).sort((x, y) => x.time - y.time);
}
