import { describe, expect, it } from "vitest";
import {
  extractCurrencies,
  formatCountdown,
  getCandleBucketTime,
  getMinMove,
  getPipDigits,
  toIndicatorCandles,
  toUnixMs,
  toUnixSeconds,
} from "../pages/trading/utils.ts";

describe("trading utils", () => {
  it("derives pip digits from tick size and symbol name, never below 2", () => {
    expect(getPipDigits({ tickSize: 0.0001 }, "EURUSD")).toBe(5);
    expect(getPipDigits({ tickSize: 0.01 }, "BTCUSD")).toBe(2);
    expect(getPipDigits({ tickSize: 1 }, "US30")).toBe(2);
    expect(getPipDigits({ tickSize: 0.01, category: "EQUITIES" }, "AAPL")).toBe(2);
    expect(getPipDigits(undefined, "TATACOMM.NS")).toBe(2);
    expect(getPipDigits(undefined, "USDJPY")).toBe(3);
    // No info at all falls back to the generic 5 decimals.
    expect(getPipDigits()).toBe(5);
  });

  it("maps pip digits to the lightweight-charts minMove", () => {
    expect(getMinMove(2)).toBe(0.01);
    expect(getMinMove(5)).toBe(0.00001);
    expect(getMinMove(0)).toBe(1);
  });

  it("normalises unix seconds and milliseconds", () => {
    expect(toUnixSeconds(1700000000000)).toBe(1700000000);
    expect(toUnixSeconds(1700000000)).toBe(1700000000);
    expect(toUnixSeconds("2023-11-14T22:13:20Z")).toBe(1700000000);
    expect(toUnixMs(1700000000)).toBe(1700000000000);
    expect(toUnixMs(1700000000000)).toBe(1700000000000);
  });

  it("buckets a timestamp to the start of its candle in unix seconds", () => {
    const ts = Date.parse("2023-11-14T22:13:20Z"); // 1700000000000
    expect(getCandleBucketTime(ts, "1m")).toBe(1699999980);
    expect(getCandleBucketTime(ts, "5m")).toBe(1699999800);
    expect(getCandleBucketTime(ts, "1h")).toBe(1699999200);
    expect(getCandleBucketTime(ts, "1d")).toBe(1699920000);
  });

  it("formats countdowns and extracts currency codes", () => {
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(65)).toBe("1:05");
    expect(formatCountdown(3725)).toBe("1:02:05");
    expect(extractCurrencies("BTCUSD")).toEqual(["USD"]);
    expect(extractCurrencies("eur/usd")).toEqual(["EUR", "USD"]);
    expect(extractCurrencies("FOOBAR")).toEqual(["FOO", "BAR"]);
  });

  it("converts candles for indicators, drops invalid rows, and sorts descending input", () => {
    const out = toIndicatorCandles([
      { time: 300, open: 3, high: 4, low: 2, close: 3, volume: 30 },
      { time: 100, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
      { time: 0, open: 0, high: 0, low: 0, close: 0 },
      { time: 200, open: 2, high: 3, low: 1, close: 2, volume: 20 },
    ]);

    expect(out.map((c) => c.time)).toEqual([100, 200, 300]);
    expect(out[0]).toEqual({ time: 100, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 });
  });

  it("caches indicator conversion by array identity", () => {
    const input = [{ time: 100, open: 1, high: 2, low: 1, close: 2, volume: 1 }];
    const first = toIndicatorCandles(input);
    const second = toIndicatorCandles(input);

    expect(second).toBe(first);
  });
});
