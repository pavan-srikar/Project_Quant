export type DownloadSourceId = "binance_spot" | "yahoo" | "alpaca_stocks" | "dukascopy";

export interface DownloadSourceMeta {
  label: string;
  intervals: readonly string[];
  hint: string;
}

export const DOWNLOAD_SOURCE_META: Record<DownloadSourceId, DownloadSourceMeta> = {
  binance_spot: {
    label: "Binance Vision",
    intervals: ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"],
    hint: "Spot crypto archives since 2017-08. Download 1m to auto-resample higher timeframes.",
  },
  yahoo: {
    label: "Yahoo Finance",
    intervals: ["1d", "1h", "30m", "15m", "5m", "1m"],
    hint: "Caps: 1d full history · 1h ~730d · 5m–30m ~60d · 1m ~7d. Forming bars excluded.",
  },
  alpaca_stocks: {
    label: "Alpaca Stocks",
    intervals: ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"],
    hint: "US equities/ETFs (IEX live free since 2016; requires APCA_API_KEY_ID / SECRET).",
  },
  dukascopy: {
    label: "Dukascopy FX",
    intervals: ["1m", "1h", "1d"],
    hint: "Free UTC historical FX (.bi5 over HTTP). Enter 6-letter pairs like EURUSD or USDJPY.",
  },
};

export interface SymbolSearchOption {
  key: string;
  symbol: string;
  label: string;
  venue: DownloadSourceId;
}

export function inferInitialDownloadSource(sym: string): DownloadSourceId {
  const s = sym.trim().toUpperCase();
  if (!s) return "binance_spot";
  if (s.includes(".") || s.includes("=") || s.startsWith("^") || s.length <= 5) return "yahoo";
  return "binance_spot";
}
