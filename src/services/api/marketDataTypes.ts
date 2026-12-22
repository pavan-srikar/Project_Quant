export interface MarketDataCandle {
  time: number;
  timestamp: number | string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketSessionMetadata {
  exchange: "nse" | "nyse" | "forex" | "crypto";
  exchangeLabel: string;
  timezone: string;
  openTime: string;
  closeTime: string;
  marketOpen: boolean;
  realMarketOpen: boolean;
  delayedMinutes: number;
  hasLiveStream: boolean;
}

export interface MarketDataCandleMetadata {
  historicalCoverageStart: number | null;
  isPartial: boolean;
  backfillQueued: boolean;
  provider?: string;
  feedLabel?: string;
  delayedMinutes?: number;
  hasLiveStream?: boolean;
  depthNote?: string | null;
  session?: MarketSessionMetadata | null;
}

export interface MarketDataCandlesPayload {
  candles: MarketDataCandle[];
  metadata: MarketDataCandleMetadata;
}

export interface MarketDataTick {
  symbol: string;
  bid: number;
  ask: number;
  timestamp?: number | string;
}
