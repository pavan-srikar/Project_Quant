import type { CandlestickData, Time } from "lightweight-charts";
import type { CandleData } from "../../lib/indicators.ts";
import { KNOWN_CURRENCIES } from "./constants.ts";
import type { Timeframe } from "./constants.ts";

/** Derive pip (decimal) precision from symbolInfo.tickSize or symbol name */
export function getPipDigits(
  symbolInfo?: { tickSize?: number | string; category?: string },
  symbolName?: string,
): number {
  const symbolDecimals = _symbolNameDecimals(symbolName, symbolInfo?.category);
  if (symbolInfo?.tickSize) {
    const s = String(symbolInfo.tickSize);
    const tickDecimals = s.includes(".")
      ? s.split(".")[1]!.replace(/0+$/, "").length || s.split(".")[1]!.length
      : 0;
    // Forex pairs (tickSize=0.0001) use 5 decimals; stocks/CFD keep tick precision (min 2).
    return Math.max(tickDecimals, symbolDecimals, 2);
  }
  return symbolDecimals;
}

function _symbolNameDecimals(symbolName?: string, category?: string): number {
  if (category && ["EQUITIES", "CFD", "CRYPTO"].includes(category.toUpperCase())) {
    const n = (symbolName ?? "").toUpperCase();
    if (n.includes("JPY") || n.includes("XAU") || n.includes("GOLD")) return 3;
    return 2;
  }
  if (!symbolName) return 5;
  const n = symbolName.toUpperCase();
  if (n.includes("JPY") || n.includes("XAU") || n.includes("GOLD")) return 3;
  if (n.includes("BTC") || n.includes("ETH")) return 2;
  if (n.includes("US30") || n.includes("SPX") || n.includes("NAS") || n.includes("DAX")) return 2;
  if (n.endsWith(".NS") || n.endsWith(".BO") || n.endsWith("=F") || n.startsWith("^")) return 2;
  return 5;
}

/** Get the minMove for lightweight-charts priceFormat from pip digits */
export function getMinMove(pipDigits: number): number {
  return Number((1 / Math.pow(10, pipDigits)).toFixed(pipDigits + 1));
}

/** Parse timestamp to unix seconds */
export function toUnixSeconds(ts: number | string | Date): number {
  if (typeof ts === "number") return ts > 1e12 ? Math.floor(ts / 1000) : ts;
  return Math.floor(new Date(ts).getTime() / 1000);
}

/** Normalise a numeric timestamp to unix milliseconds (accepts seconds or ms) */
export function toUnixMs(ts: number): number {
  return ts > 1e12 ? ts : ts * 1000;
}

const candleDataCache = new WeakMap<object, CandleData[]>();

/** Convert candles for indicator lib with zero-leak WeakMap cache */
export function toIndicatorCandles(
  candles: (CandlestickData<Time> | { time?: number | string; timestamp?: number | string; open: number; high: number; low: number; close: number; volume?: number })[],
): CandleData[] {
  if (!candles || candles.length === 0) return [];

  const cached = candleDataCache.get(candles as any);
  if (cached) return cached;

  const len = candles.length;
  const out: CandleData[] = new Array(len);
  let writeIdx = 0;

  for (let i = 0; i < len; i++) {
    const c = candles[i]!;
    const rawTime = (c as any).time ?? (c as any).timestamp;
    if (rawTime == null) continue;
    const sec = toUnixSeconds(rawTime);
    if (Number.isNaN(sec) || sec <= 0) continue;
    out[writeIdx++] = {
      time: sec,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: Number((c as any).volume) || 0,
    };
  }

  const result = writeIdx === len ? out : out.slice(0, writeIdx);
  if (result.length > 1 && result[0]!.time > result[result.length - 1]!.time) {
    result.sort((a, b) => a.time - b.time);
  }

  candleDataCache.set(candles as any, result);
  return result;
}

/** Format seconds remaining as M:SS or H:MM:SS */
export function formatCountdown(totalSec: number): string {
  if (totalSec <= 0) return "0:00";
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Extract currency codes from a symbol name */
export function extractCurrencies(symbol: string): string[] {
  const upper = symbol.toUpperCase().replace(/[^A-Z]/g, "");
  const found: string[] = [];
  for (const c of KNOWN_CURRENCIES) {
    if (upper.includes(c)) found.push(c);
  }
  if (found.length === 0 && upper.length >= 6) {
    found.push(upper.slice(0, 3), upper.slice(3, 6));
  }
  return [...new Set(found)];
}

/** Return the candle-bucket start (unix seconds) for a given timestamp */
export function getCandleBucketTime(timestampMs: number, tf: Timeframe): number {
  const SEC = 1000;
  const intervals: Record<Timeframe, number> = {
    "1m": 60 * SEC,
    "5m": 5 * 60 * SEC,
    "15m": 15 * 60 * SEC,
    "30m": 30 * 60 * SEC,
    "1h": 60 * 60 * SEC,
    "4h": 4 * 60 * 60 * SEC,
    "1d": 24 * 60 * 60 * SEC,
    "1w": 7 * 24 * 60 * 60 * SEC,
  };
  const ms = intervals[tf];
  return Math.floor((Math.floor(timestampMs / ms) * ms) / 1000);
}
