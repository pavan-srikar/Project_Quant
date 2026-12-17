import type { SymbolFeedInfo } from "../../services/stores/feedStatusStore.ts";
import { TF_INTERVAL_MS, type Timeframe } from "./constants.ts";

export type ExchangeProfile = "nse" | "nyse" | "forex" | "crypto";

export interface MarketSessionState {
  profile: ExchangeProfile;
  exchangeLabel: string;
  timezone: string;
  sessionHours: string;
  marketOpen: boolean;
  delayedMinutes: number;
  hasLiveStream: boolean;
  effectiveMs: number;
}

const FX_PAIR_RE = /^(?:EUR|USD|GBP|JPY|CHF|AUD|NZD|CAD|INR|SGD|CNH){2}$/;

export function inferExchangeProfile(
  symbol: string,
  feedInfo?: SymbolFeedInfo,
  symbolInfo?: { category?: string; venue?: string },
): ExchangeProfile {
  if (feedInfo?.session?.exchange) return feedInfo.session.exchange;
  const s = symbol.trim().toUpperCase();
  const venue = (symbolInfo?.venue ?? feedInfo?.provider ?? "").toLowerCase();
  const cat = (symbolInfo?.category ?? "").toUpperCase();
  if (s.endsWith(".NS") || s.endsWith(".BO")) return "nse";
  const baseFx = s.endsWith("=X") ? s.slice(0, -2) : s;
  if (cat === "FOREX" || venue === "mt5" || s.endsWith("=X") || FX_PAIR_RE.test(baseFx)) {
    return "forex";
  }
  if (
    cat === "EQUITIES" ||
    cat === "CFD" ||
    venue === "alpaca_stocks" ||
    venue === "yahoo" ||
    s.endsWith("=F") ||
    s.startsWith("^") ||
    (/^[A-Z]{1,5}$/.test(s) && !s.endsWith("USD"))
  ) {
    return "nyse";
  }
  return "crypto";
}

interface LocalClock {
  weekday: number; // Mon=0 .. Sun=6
  secOfDay: number;
}

const _fmtCache = new Map<string, Intl.DateTimeFormat>();

function getLocalClock(epochMs: number, timeZone: string): LocalClock {
  let fmt = _fmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    _fmtCache.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(new Date(epochMs));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const wdMap: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const h = Number(map.hour ?? 0) % 24;
  const m = Number(map.minute ?? 0);
  const s = Number(map.second ?? 0);
  return {
    weekday: wdMap[map.weekday ?? "Mon"] ?? 0,
    secOfDay: h * 3600 + m * 60 + s,
  };
}

export function isSessionOpenAt(profile: ExchangeProfile, epochMs: number): boolean {
  if (profile === "crypto") return true;
  if (profile === "nse") {
    const { weekday, secOfDay } = getLocalClock(epochMs, "Asia/Kolkata");
    return weekday < 5 && secOfDay >= 9 * 3600 + 15 * 60 && secOfDay < 15 * 3600 + 30 * 60;
  }
  const { weekday, secOfDay } = getLocalClock(epochMs, "America/New_York");
  if (profile === "nyse") {
    return weekday < 5 && secOfDay >= 9 * 3600 + 30 * 60 && secOfDay < 16 * 3600;
  }
  if (weekday === 5) return false;
  if (weekday === 6) return secOfDay >= 17 * 3600;
  if (weekday === 4) return secOfDay < 17 * 3600;
  return true;
}

export function getMarketSessionState(
  symbol: string,
  feedInfo?: SymbolFeedInfo,
  symbolInfo?: { category?: string; venue?: string },
  nowMs: number = Date.now(),
): MarketSessionState {
  const profile = inferExchangeProfile(symbol, feedInfo, symbolInfo);
  const delayedMinutes = Math.max(
    0,
    feedInfo?.delayedMinutes ?? (profile === "nse" ? 15 : 0),
  );
  const hasLiveStream = feedInfo?.hasLiveStream ?? (profile === "crypto");
  const effectiveMs = nowMs - delayedMinutes * 60_000;
  const meta: Record<ExchangeProfile, [string, string, string]> = {
    nse: [symbol.toUpperCase().endsWith(".BO") ? "BSE" : "NSE", "Asia/Kolkata", "09:15–15:30 IST"],
    nyse: ["US Equities", "America/New_York", "09:30–16:00 ET"],
    forex: ["Forex", "America/New_York", "Sun 17:00–Fri 17:00 ET"],
    crypto: ["Crypto", "UTC", "24/7 Continuous"],
  };
  const [exchangeLabel, timezone, sessionHours] = meta[profile];
  return {
    profile,
    exchangeLabel: feedInfo?.session?.exchangeLabel ?? exchangeLabel,
    timezone: feedInfo?.session?.timezone ?? timezone,
    sessionHours:
      feedInfo?.session?.openTime && feedInfo?.session?.closeTime && profile !== "crypto"
        ? `${feedInfo.session.openTime}–${feedInfo.session.closeTime}`
        : sessionHours,
    marketOpen: isSessionOpenAt(profile, effectiveMs),
    delayedMinutes,
    hasLiveStream,
    effectiveMs,
  };
}

export function getRemainingCandleSeconds(
  symbol: string,
  timeframe: Timeframe,
  feedInfo?: SymbolFeedInfo,
  symbolInfo?: { category?: string; venue?: string },
  nowMs: number = Date.now(),
): number | null {
  const intervalMs = TF_INTERVAL_MS[timeframe];
  if (!intervalMs || intervalMs >= 86_400_000) return null;
  const state = getMarketSessionState(symbol, feedInfo, symbolInfo, nowMs);
  if (!state.marketOpen) return null;

  const tfSec = intervalMs / 1000;
  if (state.profile === "crypto") {
    const bucketStart = Math.floor(state.effectiveMs / intervalMs) * intervalMs;
    return Math.max(0, Math.ceil((bucketStart + intervalMs - state.effectiveMs) / 1000));
  }
  if (state.profile === "nse" || state.profile === "nyse") {
    const tz = state.profile === "nse" ? "Asia/Kolkata" : "America/New_York";
    const openSec = state.profile === "nse" ? 9 * 3600 + 15 * 60 : 9 * 3600 + 30 * 60;
    const closeSec = state.profile === "nse" ? 15 * 3600 + 30 * 60 : 16 * 3600;
    const { secOfDay } = getLocalClock(state.effectiveMs, tz);
    const elapsed = Math.max(0, secOfDay - openSec);
    const nextEnd = Math.min(closeSec, openSec + (Math.floor(elapsed / tfSec) + 1) * tfSec);
    return Math.max(0, nextEnd - secOfDay);
  }
  const { weekday, secOfDay } = getLocalClock(state.effectiveMs, "America/New_York");
  const rollover = 17 * 3600;
  const elapsed = (secOfDay - rollover + 86_400) % 86_400;
  let rem = (Math.floor(elapsed / tfSec) + 1) * tfSec - elapsed;
  if (weekday === 4 && secOfDay < rollover) {
    rem = Math.min(rem, rollover - secOfDay);
  }
  return Math.max(0, rem);
}
