import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTick,
  buildTickBar,
  intervalSecOf,
  isSeriesAtLiveEdge,
} from "../pages/trading/chart/realtimeFeed.ts";
import { getCandleBucketTime } from "../pages/trading/utils.ts";
import type { Timeframe } from "../pages/trading/constants.ts";

function makeCtx(overrides: Record<string, unknown> = {}) {
  return {
    series: { update: vi.fn() },
    volume: { update: vi.fn() },
    lastCandle: { current: null },
    lastLoadKey: { current: "BTCUSD:1m" },
    liveCandleTs: { current: 0 },
    legendVol: { current: 0 },
    gapAt: { current: Date.now() },
    bidLine: { current: null },
    askLine: { current: null },
    midLine: { current: null },
    colors: { volumeUp: "#26a69a", volumeDown: "#ef5350" },
    timeframe: "1m" as Timeframe,
    symbol: "BTCUSD",
    qc: { invalidateQueries: vi.fn() },
    setLegend: vi.fn(),
    ...overrides,
  } as any;
}

const NOW_ISO = "2026-01-01T12:00:00Z";

describe("realtime feed guards", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_ISO));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("maps timeframes to seconds and recognises the live edge", () => {
    expect(intervalSecOf("1m")).toBe(60);
    expect(intervalSecOf("1h")).toBe(3600);
    expect(intervalSecOf("1w")).toBe(604800);

    const nowSec = Math.floor(Date.now() / 1000);
    expect(isSeriesAtLiveEdge(nowSec - 60, "1m")).toBe(true);
    expect(isSeriesAtLiveEdge(nowSec - 86400 * 60, "1m")).toBe(false);
    expect(isSeriesAtLiveEdge(0, "1m")).toBe(false);
  });

  it("applies a live tick to a fresh live-edge bar", () => {
    const nowMs = Date.now();
    const bucket = getCandleBucketTime(nowMs, "1m");
    const prev = { time: bucket, open: 100, high: 101, low: 99, close: 100 };
    const ctx = makeCtx({ lastCandle: { current: prev } });

    applyTick({ bid: 100.9, ask: 101.1, timestamp: nowMs }, ctx);

    expect(ctx.series.update).toHaveBeenCalledTimes(1);
    const bar = ctx.series.update.mock.calls[0][0];
    expect(bar.time).toBe(bucket);
    expect(bar.open).toBe(100);
    expect(bar.close).toBe(101);
    expect(ctx.lastCandle.current).toBe(bar);
  });

  it("refuses to update a historical chart with a live tick", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const ctx = makeCtx({
      lastCandle: {
        current: { time: nowSec - 86400 * 60, open: 100, high: 101, low: 99, close: 100 },
      },
    });

    applyTick({ bid: 100.9, ask: 101.1, timestamp: Date.now() }, ctx);

    expect(ctx.series.update).not.toHaveBeenCalled();
  });

  it("blocks the long-ass-candle corruption (mid more than 1.5x the last close)", () => {
    const nowMs = Date.now();
    const bucket = getCandleBucketTime(nowMs, "1m");
    const prev = { time: bucket, open: 100, high: 101, low: 99, close: 100 };
    const ctx = makeCtx({ lastCandle: { current: prev } });

    applyTick({ bid: 199, ask: 201, timestamp: nowMs }, ctx); // mid 200 > 150
    expect(ctx.series.update).not.toHaveBeenCalled();

    applyTick({ bid: 63, ask: 65, timestamp: nowMs }, ctx); // mid 64 < 65
    expect(ctx.series.update).not.toHaveBeenCalled();
    expect(ctx.lastCandle.current).toBe(prev);
  });

  it("ignores ticks with missing, zero, or non-finite prices", () => {
    const ctx = makeCtx({
      lastCandle: { current: { time: 1, open: 1, high: 1, low: 1, close: 1 } },
    });

    applyTick({ bid: 0, ask: 1, timestamp: Date.now() }, ctx);
    applyTick({ bid: 1, ask: NaN, timestamp: Date.now() }, ctx);
    applyTick({ bid: 1, ask: 2, timestamp: 0 }, ctx);

    expect(ctx.series.update).not.toHaveBeenCalled();
  });

  it("builds a continuation bar that preserves open and expands the range", () => {
    const ctx = makeCtx();
    const prev = { time: 1000, open: 10, high: 12, low: 9, close: 11 } as any;

    expect(buildTickBar(prev, true, 1000 as any, 13, ctx)).toEqual({
      time: 1000,
      open: 10,
      high: 13,
      low: 9,
      close: 13,
    });
    expect(buildTickBar(prev, true, 1000 as any, 8, ctx)).toEqual({
      time: 1000,
      open: 10,
      high: 12,
      low: 8,
      close: 8,
    });
  });

  it("seeds a new bucket bar at the previous close and rejects non-advancing buckets", () => {
    const ctx = makeCtx();
    const prev = { time: 1000, open: 10, high: 12, low: 9, close: 11 } as any;

    expect(buildTickBar(prev, false, 1060 as any, 11.5, ctx)).toEqual({
      time: 1060,
      open: 11,
      high: 11.5,
      low: 11,
      close: 11.5,
    });
    expect(buildTickBar(prev, false, 1000 as any, 11.5, ctx)).toBeNull();
    expect(buildTickBar(prev, false, 900 as any, 11.5, ctx)).toBeNull();
  });
});
