/**
 * Anchored VWAP math, ported from OpenBar's avwap.go.
 * Cumulative volume-weighted average price (VWAP) and volume-weighted Welford
 * standard deviation from the first bar with time >= anchorTime to the end of
 * the bars. When no bar from the anchor onward has positive volume (e.g.
 * Forex), each bar falls back to equal weight 1 (anchored TWAP). When some
 * bars have volume and a bar has non-positive volume, the previous VWAP and
 * standard deviation carry forward.
 */

export interface AvwapBar {
  time: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface AvwapPointData {
  idx: number;
  vwap: number;
  stdev: number;
}

export interface AvwapResult {
  anchorIdx: number;
  points: AvwapPointData[];
}

function lowerBoundTime(bars: readonly AvwapBar[], t: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First bar at or after anchorTime, plus its typical price (H+L+C)/3. */
export function avwapStart(
  bars: readonly AvwapBar[],
  anchorTime: number,
): { idx: number; price: number } {
  const idx = lowerBoundTime(bars, anchorTime);
  if (idx >= bars.length) return { idx: -1, price: 0 };
  const b = bars[idx]!;
  return { idx, price: (b.high + b.low + b.close) / 3 };
}

export function computeAnchoredVWAP(
  bars: readonly AvwapBar[],
  anchorTime: number,
): AvwapResult {
  if (bars.length === 0) return { anchorIdx: -1, points: [] };
  const anchorIdx = lowerBoundTime(bars, anchorTime);
  if (anchorIdx >= bars.length) return { anchorIdx: -1, points: [] };

  let hasVol = false;
  for (let i = anchorIdx; i < bars.length; i++) {
    const v = bars[i]!.volume;
    if (typeof v === "number" && v > 0 && Number.isFinite(v)) {
      hasVol = true;
      break;
    }
  }

  const points: AvwapPointData[] = [];
  let sumV = 0;
  let mean = 0;
  let m2 = 0;
  let stdev = 0;
  let have = false;

  for (let i = anchorIdx; i < bars.length; i++) {
    const b = bars[i]!;
    const tp = (b.high + b.low + b.close) / 3;
    let w = 1;
    if (hasVol) {
      const v = b.volume;
      w = typeof v === "number" && v > 0 && Number.isFinite(v) ? v : 0;
    }
    if (w > 0) {
      if (sumV === 0) {
        sumV = w;
        mean = tp;
        m2 = 0;
        stdev = 0;
      } else {
        sumV += w;
        const delta = tp - mean;
        mean += (w / sumV) * delta;
        m2 += w * delta * (tp - mean);
        stdev = Math.sqrt(Math.max(m2 / sumV, 0));
      }
      have = true;
      points.push({ idx: i, vwap: mean, stdev });
    } else if (have) {
      points.push({ idx: i, vwap: mean, stdev });
    } else {
      // Leading zero-volume bar before the first volume bar: anchor at its
      // typical price without polluting sumV.
      points.push({ idx: i, vwap: tp, stdev: 0 });
    }
  }
  return { anchorIdx, points };
}
