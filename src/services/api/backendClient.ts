import type { DrawingLine } from "../../pages/trading/constants.ts";
import type {
  Account,
  ClosedPosition,
  Fill,
  Order,
  PlaceOrderInput,
  Position,
  Symbol,
} from "../schemas.ts";
import type { MarketDataCandlesPayload, MarketDataTick } from "./marketDataTypes.ts";
import { useFeedStatusStore } from "../stores/feedStatusStore.ts";
import {
  mapInstrumentToSymbol,
  type BackendInstrumentDto,
} from "./instrumentMapper.ts";
import { hydrateAndBindWatchlistSync } from "./migrateLocalState.ts";
import { request } from "./request.ts";
import { createShortTtlFetcher } from "./shortTtlCache.ts";

export { mapInstrumentToSymbol, type BackendInstrumentDto };

const DEFAULT_PAPER_ACCOUNT_ID = "00000000-0000-0000-0000-000000000001";

const API_USER = {
  id: "local-trader",
  email: "trader@localhost",
  firstName: "Local",
  lastName: "Trader",
  roles: ["trader"],
  status: "ACTIVE",
  createdAt: new Date(0).toISOString(),
};

const symbolsRead = createShortTtlFetcher(3_000, async () => {
  const rows = await request<BackendInstrumentDto[]>("/instruments");
  return rows.map(mapInstrumentToSymbol);
});
const accountsRead = createShortTtlFetcher(3_000, () => request<Account[]>("/paper/accounts"));

function triggerLocalMigration(): void {
  if (import.meta.env.MODE === "test") return;
  void hydrateAndBindWatchlistSync(request);
}

export const backendApi = {
  demoLogin: () =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),

  // ── PaperBroker accounts & ledger ──
  getMyAccounts: () => accountsRead.get(),

  // ── Instruments & market data ──
  getSymbols: (): Promise<Symbol[]> => {
    triggerLocalMigration();
    return symbolsRead.get();
  },

  registerInstrument: async (input: {
    symbol: string;
    displayName?: string;
    tickSize?: number;
    market?: "spot" | "futures" | "equities" | "forex" | "cfd";
    venue?: string;
    assetClass?: string;
    timezone?: string;
  }): Promise<Symbol> => {
    symbolsRead.invalidate();
    const dto = await request<BackendInstrumentDto>("/instruments/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
    symbolsRead.invalidate();
    return mapInstrumentToSymbol(dto);
  },

  getCandles: async (
    symbol: string,
    timeframe: string,
    limit?: number,
    range?: { fromMs: number; toMs: number },
    targetTimeSec?: number,
  ) => {
    const res = await backendApi.getCandlesWithMeta(
      symbol,
      timeframe,
      limit,
      range,
      targetTimeSec,
    );
    return res.candles;
  },

  getCandlesWithMeta: async (
    symbol: string,
    timeframe: string,
    limit?: number,
    range?: { fromMs: number; toMs: number },
    targetTimeSec?: number,
  ): Promise<MarketDataCandlesPayload> => {
    const feedMode = useFeedStatusStore.getState().alpacaFeedMode;
    const params = new URLSearchParams({ symbol, interval: timeframe, alpaca_feed: feedMode });
    if (limit != null) params.set("limit", String(limit));
    if (range) {
      params.set("start_ms", String(range.fromMs));
      params.set("end_ms", String(range.toMs));
    }
    if (targetTimeSec != null) params.set("target_time_sec", String(targetTimeSec));
    const res = await request<MarketDataCandlesPayload>(`/market/candles?${params.toString()}`);
    if (res.metadata?.provider || res.metadata?.session) {
      useFeedStatusStore.getState().setSymbolFeed(symbol, {
        provider: res.metadata.provider ?? "market",
        feedLabel: res.metadata.feedLabel ?? res.metadata.provider ?? "Market Data",
        delayedMinutes: res.metadata.delayedMinutes ?? res.metadata.session?.delayedMinutes ?? 0,
        hasLiveStream: res.metadata.hasLiveStream ?? res.metadata.session?.hasLiveStream,
        depthNote: res.metadata.depthNote ?? null,
        session: res.metadata.session ?? null,
      });
    }
    return res;
  },

  getTick: (symbol: string) => request<MarketDataTick | null>(`/market-data/ticks/${symbol}`),

  // ── PaperBroker Spot v1 trading (FillCore-backed) ──
  placeOrder: (input: PlaceOrderInput) =>
    request("/paper/orders", { method: "POST", body: JSON.stringify(input) }),
  cancelOrder: (_orderId: string) =>
    Promise.reject(new Error("Spot v1 only executes MARKET orders immediately")),
  modifyOrder: (_orderId: string, _mods?: Record<string, unknown>) =>
    Promise.reject(new Error("Spot v1 only executes MARKET orders immediately")),
  getOrders: (accountId = DEFAULT_PAPER_ACCOUNT_ID, _status?: string) =>
    request<Order[]>(`/paper/orders?account_id=${encodeURIComponent(accountId)}`),
  getPositions: (accountId = DEFAULT_PAPER_ACCOUNT_ID) =>
    request<Position[]>(`/paper/positions?account_id=${encodeURIComponent(accountId)}`),
  getOpenPositionCount: async (accountId = DEFAULT_PAPER_ACCOUNT_ID) => {
    const rows = await request<Position[]>(
      `/paper/positions?account_id=${encodeURIComponent(accountId)}`,
    );
    return rows.length;
  },
  closePosition: (positionId: string, quantity?: number) =>
    request(`/paper/positions/${encodeURIComponent(positionId)}/close`, {
      method: "POST",
      body: JSON.stringify(quantity != null ? { quantity } : {}),
    }),
  closeAllPositions: (accountId = DEFAULT_PAPER_ACCOUNT_ID) =>
    request(`/paper/positions/close-all?account_id=${encodeURIComponent(accountId)}`, {
      method: "POST",
    }),
  modifyPosition: (
    positionId: string,
    mods: { takeProfit?: number | null; stopLoss?: number | null },
  ) =>
    request(`/paper/positions/${encodeURIComponent(positionId)}`, {
      method: "PATCH",
      body: JSON.stringify(mods),
    }),
  getFills: (accountId = DEFAULT_PAPER_ACCOUNT_ID, page = 1) =>
    request<{ data: Fill[]; total: number; page: number; pageSize: number; totalPages: number }>(
      `/paper/fills?account_id=${encodeURIComponent(accountId)}&page=${page}`,
    ),
  getClosedPositions: (accountId = DEFAULT_PAPER_ACCOUNT_ID, page = 1) =>
    request<{
      data: ClosedPosition[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/paper/closed-positions?account_id=${encodeURIComponent(accountId)}&page=${page}`),

  chartDrawings: {
    list: (symbol: string) =>
      request<DrawingLine[]>(`/persistence/drawings/${encodeURIComponent(symbol)}`),
    save: (symbol: string, _tf: string, drawing: DrawingLine) =>
      request<{ saved: boolean }>(`/persistence/drawings/${encodeURIComponent(symbol)}`, {
        method: "POST",
        body: JSON.stringify(drawing),
      }),
    remove: (drawingId: string) =>
      request<{ deleted: boolean }>(
        `/persistence/drawings/by-id/${encodeURIComponent(drawingId)}`,
        { method: "DELETE" },
      ),
    clear: (symbol: string) =>
      request<{ cleared: boolean }>(
        `/persistence/drawings/by-symbol/${encodeURIComponent(symbol)}`,
        { method: "DELETE" },
      ),
  },
};
