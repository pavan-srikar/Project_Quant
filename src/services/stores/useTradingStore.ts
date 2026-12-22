import { create } from "zustand";
import { api } from "../api.ts";
import { wsClient } from "../ws.ts";
import type { Account, Order, Position, Symbol } from "../schemas.ts";
import {
  createWatchlistSlice,
  registerWatchlistStoreBindings,
  type WatchlistSlice,
} from "./watchlistSlice.ts";
import {
  type TickEntry,
  _pendingTicks,
  _pendingLiveTicks,
  enqueueRafTick,
} from "./useTickStore.ts";

export interface CandleBar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  timestamp: number;
}

let _tickRafId: number | null = null;
let _liveTickRafId: number | null = null;

export interface TradingState extends WatchlistSlice {
  activeAccountId: string | null;
  accounts: Account[];
  positions: Position[];
  orders: Order[];
  symbols: Symbol[];
  selectedSymbol: string;
  /** Delayed ticks — HFT lag applied; what the account "sees" */
  ticks: Record<string, TickEntry>;
  /** Live (undelayed) ticks — pushed as HftLiveTick by ws-handler for HFT clients.
   *  Empty for non-HFT users. Replaces the 500ms REST poll for gap detection. */
  liveTicks: Record<string, TickEntry>;
  /** Latest WS candle update keyed by "symbol:timeframe" */
  liveCandleUpdates: Record<string, CandleBar>;
  /** Viewport anchor to preserve exact historical position across timeframe switches */
  chartViewportAnchor: ChartViewportAnchor | null;

  setActiveAccount: (id: string) => void;
  loadAccounts: () => Promise<void>;
  updateAccountInStore: (updated: Partial<Account> & Pick<Account, "id">) => void;
  loadPositions: () => Promise<void>;
  loadOrders: () => Promise<void>;
  loadSymbols: () => Promise<void>;
  updateTick: (symbolName: string, bid: number, ask: number, timestamp: number) => void;
  updateLiveTick: (symbolName: string, bid: number, ask: number, timestamp: number) => void;
  updateCandleFromWs: (symbol: string, timeframe: string, bar: CandleBar) => void;
  setSelectedSymbol: (symbol: string) => void;
  setPositions: (positions: Position[]) => void;
  setOrders: (orders: Order[]) => void;
  setChartViewportAnchor: (anchor: ChartViewportAnchor | null) => void;
}

export interface ChartTimeScaleState {
  barSpacing: number;
  rightOffset: number;
  visibleBars: number;
  scrollPosition: number;
  lastVisibleTime?: number;
  lastVisibleEndTime?: number;
  rightMarginBars?: number;
}

export interface ChartViewportAnchor {
  symbol: string;
  fromTime: number;
  toTime: number;
  centerTime: number;
  lastVisibleTime?: number;
  lastVisibleEndTime?: number;
  rightMarginBars?: number;
  barCount?: number;
  priceRange?: { min: number; max: number } | null;
  timeScaleState?: ChartTimeScaleState | null;
}

export const useTradingStore = create<TradingState>((set, get) => ({
  ...createWatchlistSlice(set, get),

  activeAccountId: localStorage.getItem("active_account"),
  accounts: [],
  positions: [],
  orders: [],
  symbols: [],
  selectedSymbol: "BTCUSD",
  ticks: {},
  liveTicks: {},
  liveCandleUpdates: {},
  chartViewportAnchor: null,

  setChartViewportAnchor: (anchor) => set({ chartViewportAnchor: anchor }),

  setActiveAccount: (id) => {
    localStorage.setItem("active_account", id);
    set({ activeAccountId: id });
  },

  loadAccounts: async () => {
    const accounts = await api.getMyAccounts();
    set({ accounts });
    const currentId = get().activeAccountId;
    // Auto-select first account if none selected OR if current selection isn't in the list
    const currentValid = currentId && accounts.some((account) => account.id === currentId);
    if (!currentValid && accounts.length > 0) {
      const firstAccountId = accounts[0]?.id;
      if (firstAccountId) get().setActiveAccount(firstAccountId);
    }
    // Register all account IDs with the WS client so EquityUpdated events are received
    wsClient.subscribeAccounts(accounts.map((account) => account.id));
  },

  updateAccountInStore: (updated) => {
    set((state) => ({
      accounts: state.accounts.map((account) =>
        account.id === updated.id ? { ...account, ...updated } : account,
      ),
    }));
  },

  loadPositions: async () => {
    const id = get().activeAccountId;
    if (!id) return;
    const positions = await api.getPositions(id);
    set({ positions });
  },

  loadOrders: async () => {
    const id = get().activeAccountId;
    if (!id) return;
    const orders = await api.getOrders(id);
    set({ orders });
  },

  loadSymbols: async () => {
    const symbols = await api.getSymbols();
    set({ symbols });
  },

  updateTick: (symbolName, bid, ask, timestamp) => {
    enqueueRafTick(
      _pendingTicks,
      get().ticks,
      get().symbols,
      symbolName,
      bid,
      ask,
      timestamp,
      _tickRafId,
      (id) => { _tickRafId = id; },
      (updates) => set((s) => ({ ticks: { ...s.ticks, ...updates } })),
    );
  },

  updateLiveTick: (symbolName, bid, ask, timestamp) => {
    enqueueRafTick(
      _pendingLiveTicks,
      get().liveTicks,
      get().symbols,
      symbolName,
      bid,
      ask,
      timestamp,
      _liveTickRafId,
      (id) => { _liveTickRafId = id; },
      (updates) => set((s) => ({ liveTicks: { ...s.liveTicks, ...updates } })),
    );
  },

  updateCandleFromWs: (symbol, timeframe, bar) => {
    const key = `${symbol}:${timeframe}`;
    set((state) => ({
      liveCandleUpdates: { ...state.liveCandleUpdates, [key]: bar },
    }));
  },

  setSelectedSymbol: (symbol) =>
    set((state) =>
      state.selectedSymbol === symbol
        ? { selectedSymbol: symbol }
        : { selectedSymbol: symbol, liveCandleUpdates: {} },
    ),
  setPositions: (positions) => set({ positions }),
  setOrders: (orders) => set({ orders }),
}));

registerWatchlistStoreBindings(
  (payload) => useTradingStore.getState().hydrateWatchlists(payload),
  () => {
    const s = useTradingStore.getState();
    return { watchlists: s.watchlists, activeWatchlistId: s.activeWatchlistId, flaggedSymbols: s.flaggedSymbols };
  },
);

let wasWsConnected = wsClient.state === "connected";
wsClient.onStateChange((state) => {
  if (state === "connected" && !wasWsConnected) {
    const accountIds = useTradingStore.getState().accounts.map((a) => a.id);
    if (accountIds.length > 0) wsClient.subscribeAccounts(accountIds);
  }
  wasWsConnected = state === "connected";
});
