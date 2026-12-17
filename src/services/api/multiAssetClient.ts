import { request } from "./request";

export interface SessionStatusDto {
  utc_now: string;
  ny_now: string;
  markets: Record<
    "equities" | "forex" | "crypto",
    { timezone: string; session: string; open: boolean; annualization_days: number }
  >;
  alpaca_feeds: Record<
    "iex" | "sip",
    {
      feed: "iex" | "sip";
      tier_required: string;
      coverage_note: string;
      auctions_included: boolean;
      permitted: boolean;
      reason: string;
    }
  >;
}

export interface AlpacaIngestResponseDto {
  instrument_id: string;
  symbol: string;
  feed: string;
  bars_written: number;
  partitions: number;
  coverage_note: string;
}

export interface Mt5ConnectResponseDto {
  credential_id: string;
  venue: string;
  health: { connected: boolean; trade_allowed: boolean; build: number };
  account: { login: number; currency: string; balance: number; equity: number; leverage: number };
}

export interface Mt5SyncSymbolResponseDto {
  instrument_id: string;
  symbol: string;
  asset_class: string;
  spread_points: number;
  swap_long: number;
  swap_short: number;
  bars_written: number;
  spread_rows: number;
  partitions: number;
}

export const multiAssetApi = {
  getSessions: () => request<SessionStatusDto>("/multi-asset/sessions"),

  checkAlpacaFeed: (feed: "iex" | "sip", hasPaidSip = false, allowDelayedSip = false) =>
    request<{
      feed: string;
      tier_required: string;
      coverage_note: string;
      auctions_included: boolean;
      permitted: boolean;
      reason: string;
      delayed_minutes?: number;
    }>(
      `/multi-asset/alpaca/feed-check?feed=${feed}&has_paid_sip=${hasPaidSip}&allow_delayed_sip=${allowDelayedSip}`,
    ),

  searchMultiAsset: (q: string) =>
    request<{
      results: Array<{
        symbol: string;
        displayName: string;
        exchange: string;
        assetClass: "equities" | "forex" | "cfd";
        venue: "alpaca_stocks" | "yahoo" | "mt5";
        tickSize: number;
      }>;
    }>(`/multi-asset/search?q=${encodeURIComponent(q)}`),

  getQuotes: (symbols: string[]) =>
    request<{
      quotes: Record<string, { bid: number; ask: number; price: number; change24h: number }>;
    }>(`/multi-asset/quotes?symbols=${encodeURIComponent(symbols.join(","))}`),

  ingestAlpaca: (body: {
    symbol: string;
    start: string;
    end: string;
    interval?: string;
    feed: "iex" | "sip";
    adjustment?: "raw" | "split" | "dividend" | "all";
    has_paid_sip?: boolean;
    allow_delayed_sip?: boolean;
  }) =>
    request<AlpacaIngestResponseDto>("/multi-asset/alpaca/ingest", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getCorporateActions: (symbol: string) =>
    request<{
      symbol: string;
      splits: Array<{ ex_date: string; numerator: number; denominator: number }>;
      dividends: Array<{ ex_date: string; amount: number }>;
    }>(`/multi-asset/corporate-actions/${encodeURIComponent(symbol)}`),

  putCorporateActions: (
    symbol: string,
    body: {
      splits: Array<{ ex_date: string; numerator: number; denominator?: number }>;
      dividends: Array<{ ex_date: string; amount: number }>;
    },
  ) =>
    request<{ symbol: string; splits: number; dividends: number }>(
      `/multi-asset/corporate-actions/${encodeURIComponent(symbol)}`,
      { method: "PUT", body: JSON.stringify(body) },
    ),

  connectMt5: (body: { label: string; base_url: string; token: string }) =>
    request<Mt5ConnectResponseDto>("/multi-asset/mt5/connect", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  syncMt5Symbol: (body: { credential_id: string; symbol: string; interval?: string; count?: number }) =>
    request<Mt5SyncSymbolResponseDto>("/multi-asset/mt5/sync-symbol", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  placeMt5Order: (body: {
    credential_id: string;
    symbol: string;
    side: "BUY" | "SELL";
    quantity: number;
  }) =>
    request<{ venue: string; symbol: string; notional_usd: number; result: Record<string, unknown> }>(
      "/multi-asset/mt5/orders",
      { method: "POST", body: JSON.stringify(body) },
    ),

  killAllMt5: (body: { credential_id?: string }) =>
    request<{ kill_switch_active: boolean; canceled_orders: number; closed_positions: number }>(
      "/multi-asset/mt5/kill-all",
      { method: "POST", body: JSON.stringify(body) },
    ),
};
