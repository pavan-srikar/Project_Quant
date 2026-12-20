import { describe, expect, it } from "vitest";
import {
  avwapStart,
  computeAnchoredVWAP,
  type AvwapBar,
} from "../lib/chart-plugins/drawing-tools/avwap-math.ts";
import { resolveAnchoredVwap } from "../lib/chart-plugins/drawing-tools/resolve-avwap.ts";
import type { ResolveCtx } from "../lib/chart-plugins/drawing-tools/coords.ts";
import type { DrawingLine } from "../pages/trading/constants.ts";

const bars: AvwapBar[] = [
  { time: 100, high: 11, low: 9, close: 10, volume: 100 }, // tp = 10
  { time: 200, high: 13, low: 11, close: 12, volume: 300 }, // tp = 12
  { time: 300, high: 17, low: 13, close: 15, volume: 100 }, // tp = 15
];

describe("avwapMath", () => {
  it("finds the first bar at or after the anchor time", () => {
    expect(avwapStart(bars, 50)).toEqual({ idx: 0, price: 10 });
    expect(avwapStart(bars, 150)).toEqual({ idx: 1, price: 12 });
    expect(avwapStart(bars, 301)).toEqual({ idx: -1, price: 0 });
  });

  it("computes volume-weighted VWAP and Welford std dev from the anchor", () => {
    const res = computeAnchoredVWAP(bars, 100);
    expect(res.anchorIdx).toBe(0);
    expect(res.points).toHaveLength(3);
    // Bar 0: vwap = tp0 = 10
    expect(res.points[0]!.vwap).toBeCloseTo(10, 6);
    expect(res.points[0]!.stdev).toBeCloseTo(0, 6);
    // Bar 1: mean = (100*10 + 300*12) / 400 = 11.5
    expect(res.points[1]!.vwap).toBeCloseTo(11.5, 6);
    expect(res.points[1]!.stdev).toBeGreaterThan(0);
    // Bar 2: mean = (100*10 + 300*12 + 100*15) / 500 = 12.2
    expect(res.points[2]!.vwap).toBeCloseTo(12.2, 6);
  });

  it("anchors mid-series and only emits points from the anchor onward", () => {
    const res = computeAnchoredVWAP(bars, 200);
    expect(res.anchorIdx).toBe(1);
    expect(res.points[0]!.idx).toBe(1);
    expect(res.points[0]!.vwap).toBeCloseTo(12, 6);
    expect(res.points[1]!.vwap).toBeCloseTo((300 * 12 + 100 * 15) / 400, 6);
  });

  it("falls back to equal-weight TWAP when no bar has positive volume", () => {
    const noVol: AvwapBar[] = bars.map((b) => ({ ...b, volume: 0 }));
    const res = computeAnchoredVWAP(noVol, 100);
    expect(res.points[0]!.vwap).toBeCloseTo(10, 6);
    expect(res.points[1]!.vwap).toBeCloseTo(11, 6);
    expect(res.points[2]!.vwap).toBeCloseTo(37 / 3, 6);
  });

  it("carries the previous VWAP forward across a zero-volume bar once volume exists", () => {
    const mixed: AvwapBar[] = [
      bars[0]!,
      { ...bars[1]!, volume: 0 },
      bars[2]!,
    ];
    const res = computeAnchoredVWAP(mixed, 100);
    expect(res.points[1]!.vwap).toBeCloseTo(10, 6);
    expect(res.points[1]!.stdev).toBeCloseTo(0, 6);
    expect(res.points[2]!.vwap).toBeCloseTo((100 * 10 + 100 * 15) / 200, 6);
  });

  it("returns no points when the anchor is past the last bar", () => {
    const res = computeAnchoredVWAP(bars, 500);
    expect(res.anchorIdx).toBe(-1);
    expect(res.points).toEqual([]);
  });
});

describe("resolveAnchoredVwap", () => {
  function makeCtx(candles: any[]): ResolveCtx {
    const chart: any = {
      timeScale: () => ({
        timeToCoordinate: (t: number) => t - 100,
        coordinateToTime: (x: number) => x + 100,
        coordinateToLogical: (x: number) => x,
        logicalToCoordinate: (x: number) => x,
      }),
    };
    const series: any = {
      priceToCoordinate: (p: number) => 1000 - p * 10,
    };
    return { chart, series, intervalSec: 100, data: candles, candles };
  }

  const drawing: DrawingLine = {
    id: "av1",
    type: "anchored-vwap",
    color: "#42a5f5",
    time: 100,
    price: 10,
    bandMult: 2,
  };

  it("resolves curve points, ±σ bands, and anchor coordinates", () => {
    const ctx = makeCtx(
      bars.map((b) => ({
        ...b,
        open: b.close,
      })),
    );
    const av = resolveAnchoredVwap(drawing, ctx);
    expect(av).toBeDefined();
    expect(av!.points).toHaveLength(3);
    expect(av!.anchorX).toBe(0);
    expect(av!.anchorY).toBe(1000 - 10 * 10);
    expect(av!.bandMult).toBe(2);
    expect(av!.bandColor).toBe("#42a5f5");
    // middle point has stdev > 0, so bands bracket the VWAP line
    const mid = av!.points[1]!;
    expect(mid.yUpper!).toBeLessThan(mid.y!);
    expect(mid.yLower!).toBeGreaterThan(mid.y!);
    expect(mid.x).toBe(100);
  });

  it("hides bands when bandMult is 0 and returns undefined for empty candles", () => {
    const ctx = makeCtx(bars.map((b) => ({ ...b, open: b.close })));
    const noBands = resolveAnchoredVwap({ ...drawing, bandMult: 0 }, ctx);
    expect(noBands!.bandMult).toBe(0);
    expect(noBands!.points[0]!.yUpper).toBeNull();
    expect(noBands!.points[0]!.yLower).toBeNull();
    expect(resolveAnchoredVwap(drawing, makeCtx([]))).toBeUndefined();
  });

  it("returns undefined when the anchor is past the last candle", () => {
    const ctx = makeCtx(bars.map((b) => ({ ...b, open: b.close })));
    expect(resolveAnchoredVwap({ ...drawing, time: 999 }, ctx)).toBeUndefined();
  });
});
