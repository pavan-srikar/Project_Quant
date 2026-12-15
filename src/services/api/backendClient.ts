import type { Symbol } from "../schemas.ts";
import { request } from "./request.ts";
import { migrateLocalStorageToBackend, type LocalMigrationPayload } from "./migrateLocalState.ts";
import type { MarketDataCandlesPayload, MarketDataTick } from "./market-data.ts";

export interface BackendInstrumentDto {
  id: string;
  display_symbol: string;
  venue: string;
  venue_symbol: string;
  asset_class: string;
  base_asset: string;
  quote_asset: string;
  tick_size: number;
  step_size: number;
  min_notional: number;
  taker_fee_bps: number;
  timezone?: string;
  is_active: boolean;
  extra_json?: Record<string, unknown>;
}

/** Map snake_case /api/instruments DTO to frontend Symbol preserving display name (e.g. BTCUSD). */
export function mapInstrumentToSymbol(dto: BackendInstrumentDto): Symbol {
  const extra = dto.extra_json ?? {};
  const market = extra.market === "futures" ? "futures" : "spot";
  const displayName =
    typeof extra.displayName === "string" ? extra.displayName : dto.display_symbol;

  return {
    id: dto.id,
    name: dto.display_symbol,
    displayName,
    category: "CRYPTO",
    market,
    contractSize: 1,
    tickSize: dto.tick_size,
    tickValue: dto.tick_size,
    stepSize: dto.step_size,
    minNotional: dto.min_notional,
    venue: dto.venue,
    instrumentId: dto.id,
    marginPercent: 100,
    maxLeverage: 1,
    commission: dto.taker_fee_bps / 10_000,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: dto.is_active,
  };
}

const API_USER = {
  id: "local-trader",
  email: "trader@localhost",
  firstName: "Local",
  lastName: "Trader",
  roles: ["trader"],
  status: "ACTIVE",
  createdAt: new Date(0).toISOString(),
};

const API_ACCOUNT = {
  id: "00000000-0000-0000-0000-000000000001",
  userId: API_USER.id,
  templateId: "spot-v1",
  label: "Spot Paper (API Mode)",
  status: "ACTIVE",
  balance: 10000,
  equity: 10000,
  margin: 0,
  freeMargin: 10000,
  phase: "SPOT",
  startDate: new Date(0).toISOString(),
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  isHftMode: false,
  template: { name: "Spot USDT", startingBalance: 10000, instrumentType: "CRYPTO" as const },
};

function tradingNotEnabledError(action: string): Promise<never> {
  return Promise.reject(
    new Error(
      `${action} is disabled in Phase 3 API mode until PaperBroker (Phase 4) is wired; demo trading fallback is disabled.`,
    ),
  );
}

function triggerLocalMigration(): void {
  if (typeof localStorage === "undefined") return;
  void migrateLocalStorageToBackend((payload: LocalMigrationPayload) =>
    request("/persistence/migrate", { method: "POST", body: JSON.stringify(payload) }),
  ).catch(() => {
    // Migration retries cleanly on next mount if backend is starting up.
  });
}

export const backendApi = {
  login: () =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  demoLogin: () =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  register: () =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  getMyProfile: () => Promise.resolve(API_USER),
  getMe: () => Promise.resolve(API_USER),

  getMyAccounts: () => Promise.resolve([API_ACCOUNT]),
  getAccount: () => Promise.resolve(API_ACCOUNT),
  getEquityHistory: () => Promise.resolve([]),
  getLedger: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 50, totalPages: 0 }),
  getAccountStats: () =>
    Promise.resolve({
      totalTrades: 0,
      winRate: 0,
      avgWin: 0,
      avgLoss: 0,
      profitFactor: 0,
      bestTrade: 0,
      worstTrade: 0,
    }),
  getAccountMetrics: () =>
    Promise.resolve({
      accountId: API_ACCOUNT.id,
      equity: API_ACCOUNT.equity,
      balance: API_ACCOUNT.balance,
      freeMargin: API_ACCOUNT.freeMargin,
      marginUsed: 0,
      floatingPnl: 0,
      dailyPnl: 0,
      status: "ACTIVE",
      phase: "SPOT",
      currency: "USDT",
    }),

  getSymbols: async (): Promise<Symbol[]> => {
    triggerLocalMigration();
    const rows = await request<BackendInstrumentDto[]>("/instruments");
    return rows.map(mapInstrumentToSymbol);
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

  getCandlesWithMeta: (
    symbol: string,
    timeframe: string,
    limit?: number,
    range?: { fromMs: number; toMs: number },
    targetTimeSec?: number,
  ): Promise<MarketDataCandlesPayload> => {
    const params = new URLSearchParams({ symbol, interval: timeframe });
    if (limit != null) params.set("limit", String(limit));
    if (range) {
      params.set("start_ms", String(range.fromMs));
      params.set("end_ms", String(range.toMs));
    }
    if (targetTimeSec != null) params.set("target_time_sec", String(targetTimeSec));
    return request<MarketDataCandlesPayload>(`/market/candles?${params.toString()}`);
  },

  getTick: (symbol: string) => request<MarketDataTick | null>(`/market-data/ticks/${symbol}`),
  getMarketDataHealth: () => request<{ status: string }>("/health"),
  getEconomicCalendar: () => Promise.resolve([]),

  // Phase 3 read-gateway enforces no silent fallback to demo trading engine.
  placeOrder: () => tradingNotEnabledError("placeOrder"),
  cancelOrder: () => tradingNotEnabledError("cancelOrder"),
  modifyOrder: () => tradingNotEnabledError("modifyOrder"),
  cancelAllOrders: () => tradingNotEnabledError("cancelAllOrders"),
  closePosition: () => tradingNotEnabledError("closePosition"),
  closeAllPositions: () => tradingNotEnabledError("closeAllPositions"),
  modifyPosition: () => tradingNotEnabledError("modifyPosition"),

  getOrders: () => Promise.resolve([]),
  getPositions: () => Promise.resolve([]),
  getOpenPositionCount: () => Promise.resolve(0),
  getFills: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 50, totalPages: 1 }),
  getClosedPositions: () =>
    Promise.resolve({ data: [], total: 0, page: 1, pageSize: 50, totalPages: 1 }),

  chartDrawings: {
    list: (symbol: string) =>
      request<Array<Record<string, unknown>>>(`/persistence/drawings/${encodeURIComponent(symbol)}`),
    save: (symbol: string, _tf: string, drawing: Record<string, unknown>) =>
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

  getFeatureFlags: () => Promise.resolve({}),
  isAiTraderEnabled: () => Promise.resolve(false),
  getAnnouncements: () => Promise.resolve([]),
  getAnnouncementsUnreadCount: () => Promise.resolve(0),
};
