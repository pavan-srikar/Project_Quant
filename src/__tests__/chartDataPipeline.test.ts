import { describe, expect, it } from "vitest";
import {
  candleTimeSec,
  dedupeByTime,
  secOrMsToMs,
  toCandleRow,
  type CandleRow,
} from "../pages/trading/chart/useChartDataPipeline.ts";
import type { Candle } from "../services/schemas.ts";

function candle(overrides: Partial<Candle>): Candle {
  return {
    time: 1700000000,
    open: 100,
    high: 110,
    low: 90,
    close: 105,
    ...overrides,
  } as Candle;
}

describe("candleTimeSec (white-screen crash guard)", () => {
  it("normalises seconds, milliseconds, and ISO timestamps to unix seconds", () => {
    expect(candleTimeSec(candle({ time: 1700000000 }))).toBe(1700000000);
    expect(candleTimeSec(candle({ time: 1700000000000 }))).toBe(1700000000);
    expect(candleTimeSec(candle({ time: undefined, timestamp: "2023-11-14T22:13:20Z" } as unknown as Candle))).toBe(
      1700000000,
    );
  });

  it("returns NaN for missing or garbage timestamps instead of a bogus bar", () => {
    expect(Number.isNaN(candleTimeSec(candle({ time: undefined } as unknown as Candle)))).toBe(true);
    expect(
      Number.isNaN(candleTimeSec(candle({ time: undefined, timestamp: "garbage" } as unknown as Candle))),
    ).toBe(true);
  });

  it("treats values below 1e12 as seconds and at/above as milliseconds", () => {
    expect(secOrMsToMs(1700000000)).toBe(1700000000000);
    expect(secOrMsToMs(1700000000000)).toBe(1700000000000);
  });
});

describe("toCandleRow", () => {
  it("derives delta from takerBuyVolume (2 * buy - total)", () => {
    const row = toCandleRow({ ...candle({}), volume: 1000, takerBuyVolume: 600 } as Candle);
    expect(row.volume).toBe(1000);
    expect(row.delta).toBe(200);
  });

  it("keeps an explicit delta and coerces numeric strings", () => {
    const row = toCandleRow({
      ...candle({}),
      open: "10" as unknown as number,
      close: "12" as unknown as number,
      volume: "500" as unknown as number,
      delta: -50,
    } as Candle);
    expect(row.open).toBe(10);
    expect(row.close).toBe(12);
    expect(row.volume).toBe(500);
    expect(row.delta).toBe(-50);
  });
});

describe("dedupeByTime", () => {
  it("keeps the last row for a duplicated timestamp and preserves order", () => {
    const rows = [
      { time: 1, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 1, open: 2, high: 2, low: 2, close: 2, volume: 2 },
      { time: 2, open: 3, high: 3, low: 3, close: 3, volume: 3 },
    ] as CandleRow[];

    const out = dedupeByTime(rows);
    expect(out).toHaveLength(2);
    expect(out[0]!.time).toBe(1);
    expect(out[0]!.close).toBe(2);
    expect(out[1]!.time).toBe(2);
  });

  it("returns an empty array for empty input", () => {
    expect(dedupeByTime([])).toEqual([]);
  });
});
