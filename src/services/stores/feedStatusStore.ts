import { create } from "zustand";
import type { MarketSessionMetadata } from "../api/marketDataTypes.ts";

export type AlpacaFeedMode = "iex" | "sip";

export interface SymbolFeedInfo {
  provider: string;
  feedLabel: string;
  delayedMinutes: number;
  hasLiveStream?: boolean;
  depthNote?: string | null;
  session?: MarketSessionMetadata | null;
}

export interface RateLimitBannerState {
  provider: string;
  retryAfterSec: number;
  resetAtMs: number;
  message: string;
}

const FEED_STORAGE_KEY = "pq_alpaca_feed_mode";

function loadInitialFeedMode(): AlpacaFeedMode {
  try {
    return localStorage.getItem(FEED_STORAGE_KEY) === "sip" ? "sip" : "iex";
  } catch {
    return "iex";
  }
}

interface FeedStatusStore {
  alpacaFeedMode: AlpacaFeedMode;
  symbolFeeds: Record<string, SymbolFeedInfo>;
  rateLimit: RateLimitBannerState | null;
  setAlpacaFeedMode: (mode: AlpacaFeedMode) => void;
  setSymbolFeed: (symbol: string, info: SymbolFeedInfo) => void;
  setRateLimit: (rl: RateLimitBannerState | null) => void;
}

export const useFeedStatusStore = create<FeedStatusStore>((set) => ({
  alpacaFeedMode: loadInitialFeedMode(),
  symbolFeeds: {},
  rateLimit: null,
  setAlpacaFeedMode: (mode) => {
    try {
      localStorage.setItem(FEED_STORAGE_KEY, mode);
    } catch {
      /* ignore storage errors */
    }
    set({ alpacaFeedMode: mode });
  },
  setSymbolFeed: (symbol, info) =>
    set((s) => ({
      symbolFeeds: { ...s.symbolFeeds, [symbol.toUpperCase()]: info },
    })),
  setRateLimit: (rl) => set({ rateLimit: rl }),
}));
