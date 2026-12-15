import type { DrawingLine } from "../../pages/trading/constants.ts";
import type {
  Account,
  ClosedPosition,
  EquityPoint,
  Fill,
  LedgerEntry,
  Order,
  PlaceOrderInput,
  Position,
  Symbol,
} from "../schemas.ts";
import type { MarketDataCandlesPayload, MarketDataTick } from "./market-data.ts";
import { hydrateAndBindWatchlistSync } from "./migrateLocalState.ts";
import { request } from "./request.ts";
import { createShortTtlFetcher } from "./shortTtlCache.ts";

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

const DEFAULT_PAPER_ACCOUNT_ID = "00000000-0000-0000-0000-000000000001";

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
  login: (_email?: string, _password?: string) =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  demoLogin: () =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  register: (_data?: unknown) =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  completeMfaLogin: (_mfaToken?: string, _code?: string) =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api", user: API_USER }),
  logout: (_rt?: string) => Promise.resolve({ success: true }),
  refreshToken: (_rt?: string) =>
    Promise.resolve({ accessToken: "local-api", refreshToken: "local-api" }),
  getMyProfile: () => Promise.resolve(API_USER),
  getMe: () => Promise.resolve(API_USER),

  // ── PaperBroker accounts & ledger ──
  getMyAccounts: () => accountsRead.get(),
  getAccount: (id = DEFAULT_PAPER_ACCOUNT_ID) =>
    request<Account>(`/paper/account?account_id=${encodeURIComponent(id)}`),
  getEquityHistory: (_id?: string) => Promise.resolve<EquityPoint[]>([]),
  getLedger: (id = DEFAULT_PAPER_ACCOUNT_ID, page = 1) =>
    request<{ data: LedgerEntry[]; total: number; page: number; pageSize: number; totalPages: number }>(
      `/paper/ledger?account_id=${encodeURIComponent(id)}&page=${page}`,
    ),
  getAccountStats: (_id?: string) =>
    Promise.resolve({
      totalTrades: 0,
      winRate: 0,
      avgWin: 0,
      avgLoss: 0,
      profitFactor: 0,
      bestTrade: 0,
      worstTrade: 0,
    }),
  getAccountMetrics: async (id = DEFAULT_PAPER_ACCOUNT_ID) => {
    const acct = await request<Account>(`/paper/account?account_id=${encodeURIComponent(id)}`);
    return {
      accountId: acct.id,
      equity: acct.equity,
      balance: acct.balance,
      freeMargin: acct.freeMargin,
      marginUsed: 0,
      floatingPnl: acct.equity - acct.balance,
      dailyPnl: 0,
      startingBalance: acct.template?.startingBalance ?? acct.balance,
      ddDailyMax: null as number | null,
      ddTotalMax: null as number | null,
      ddTrailingMax: null as number | null,
      trailingDrawdownFloor: null as number | null,
      profitTargetPercent: null as number | null,
      minTradingDays: null as number | null,
      status: acct.status,
      phase: "SPOT",
      currency: "USDT",
    };
  },

  // ── Instruments & market data ──
  getSymbols: (): Promise<Symbol[]> => {
    triggerLocalMigration();
    return symbolsRead.get();
  },

  registerInstrument: async (input: {
    symbol: string;
    displayName?: string;
    tickSize?: number;
    market?: "spot" | "futures";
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
  getEconomicCalendar: (_currencies?: unknown, _from?: unknown, _to?: unknown) =>
    Promise.resolve([]),

  // ── PaperBroker Spot v1 trading (FillCore-backed) ──
  placeOrder: (input: PlaceOrderInput) =>
    request("/paper/orders", { method: "POST", body: JSON.stringify(input) }),
  cancelOrder: (_orderId: string) =>
    Promise.reject(new Error("Spot v1 only executes MARKET orders immediately")),
  modifyOrder: (_orderId: string, _mods?: Record<string, unknown>) =>
    Promise.reject(new Error("Spot v1 only executes MARKET orders immediately")),
  cancelAllOrders: () => Promise.resolve({ success: true }),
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
  getClosedPositionsSummary: (_accountId?: string, _from?: string, _to?: string) =>
    Promise.resolve({
      realizedPnl: 0, trades: 0, wins: 0, losses: 0, pnl: 0, commission: 0, swap: 0, tradeCount: 0,
    }),
  getFillQuality: (_accountId?: string) =>
    Promise.resolve({ avgScore: null as number | null, count: 0, entries: [] }),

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

  getPreferences: () => Promise.resolve<Record<string, string>>({}),
  savePreferences: (_prefs?: unknown) => Promise.resolve({ success: true }),
  getFeatureFlags: () => Promise.resolve({}),
  isAiTraderEnabled: () => Promise.resolve(false),
  getAnnouncements: (_page?: number) => Promise.resolve([]),
  getAnnouncementsUnreadCount: () => Promise.resolve(0),
};
