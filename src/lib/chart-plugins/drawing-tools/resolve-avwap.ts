import type { DrawingLine } from "../../../pages/trading/constants.ts";
import type { ResolveCtx } from "./coords.ts";
import { timeToX } from "./coords.ts";
import { computeAnchoredVWAP, type AvwapBar } from "./avwap-math.ts";
import type { ResolvedAvwap, ResolvedAvwapPoint } from "./types.ts";

/** Resolves an Anchored VWAP drawing's curve and ±σ bands into pixel space. */
export function resolveAnchoredVwap(
  d: DrawingLine,
  ctx: ResolveCtx,
): ResolvedAvwap | undefined {
  if (d.time == null) return undefined;
  const raw: readonly any[] =
    ctx.candles && ctx.candles.length > 0 ? ctx.candles : ctx.data;
  if (!raw || raw.length === 0) return undefined;

  const bars: AvwapBar[] = [];
  for (const b of raw) {
    const t = typeof b.time === "number" ? b.time : Number(b.time);
    if (!Number.isFinite(t)) continue;
    const close = typeof b.close === "number" ? b.close : Number(b.close);
    const high = typeof b.high === "number" ? b.high : close;
    const low = typeof b.low === "number" ? b.low : close;
    if (!Number.isFinite(close)) continue;
    bars.push({
      time: t,
      high: Number.isFinite(high) ? high : close,
      low: Number.isFinite(low) ? low : close,
      close,
      volume: typeof b.volume === "number" ? b.volume : undefined,
    });
  }
  if (bars.length === 0) return undefined;
  bars.sort((a, b) => a.time - b.time);

  const { anchorIdx, points } = computeAnchoredVWAP(bars, d.time);
  if (anchorIdx < 0 || points.length === 0) return undefined;

  const bandMult =
    typeof d.bandMult === "number" && Number.isFinite(d.bandMult) && d.bandMult >= 0
      ? d.bandMult
      : 2;
  const series = ctx.series;
  const pts: ResolvedAvwapPoint[] = points.map((p) => {
    const bar = bars[p.idx]!;
    const y = series.priceToCoordinate(p.vwap);
    const yUpper =
      bandMult > 0 ? series.priceToCoordinate(p.vwap + bandMult * p.stdev) : null;
    const yLower =
      bandMult > 0 ? series.priceToCoordinate(p.vwap - bandMult * p.stdev) : null;
    return {
      time: bar.time,
      x: timeToX(ctx, bar.time),
      y,
      yUpper,
      yLower,
      vwap: p.vwap,
      stdev: p.stdev,
    };
  });

  const first = pts[0]!;
  return {
    points: pts,
    anchorX: first.x ?? timeToX(ctx, bars[anchorIdx]!.time),
    anchorY: first.y,
    bandMult,
    bandColor: d.bandColor ?? d.color,
  };
}
