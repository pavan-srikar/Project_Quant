import type { UserWatchlist } from "./watchlistStorage.ts";
import {
  DEFAULT_WATCHLIST_SYMBOLS,
  clearLocalWatchlistStorage,
  loadWatchlists,
  loadActiveWatchlistId,
  loadFlaggedSymbols,
} from "./watchlistStorage.ts";

export interface WatchlistSyncPayload {
  watchlists: UserWatchlist[];
  activeWatchlistId: string;
  flaggedSymbols: string[];
}

type WatchlistSyncSink = (payload: WatchlistSyncPayload) => void;
type WatchlistHydrateTarget = (payload: {
  watchlists: UserWatchlist[];
  activeWatchlistId?: string | null;
  flaggedSymbols?: string[];
}) => void;

let _syncSink: WatchlistSyncSink | null = null;
let _hydrateTarget: WatchlistHydrateTarget | null = null;
let _snapshotGetter: (() => WatchlistSyncPayload) | null = null;

export function setWatchlistSyncSink(fn: WatchlistSyncSink | null): void {
  _syncSink = fn;
}

export function registerWatchlistStoreBindings(
  hydrate: WatchlistHydrateTarget,
  getSnapshot: () => WatchlistSyncPayload,
): void {
  _hydrateTarget = hydrate;
  _snapshotGetter = getSnapshot;
}

export function applyBackendWatchlistState(payload: {
  watchlists: UserWatchlist[];
  activeWatchlistId?: string | null;
  flaggedSymbols?: string[];
}): void {
  _hydrateTarget?.(payload);
}

export function getCurrentWatchlistSnapshot(): WatchlistSyncPayload | null {
  return _snapshotGetter ? _snapshotGetter() : null;
}

function persistMutation(
  watchlists: UserWatchlist[],
  activeWatchlistId: string,
  watchlistSymbols: string[],
  flaggedSymbols: string[],
): void {
  if (import.meta.env.MODE === "test") {
    try {
      localStorage.setItem("oc_user_watchlists", JSON.stringify(watchlists));
      localStorage.setItem("oc_active_watchlist_id", activeWatchlistId);
      localStorage.setItem("oc_user_watchlist", JSON.stringify(watchlistSymbols));
      localStorage.setItem("oc_flagged_symbols", JSON.stringify(flaggedSymbols));
    } catch {}
  }
  _syncSink?.({ watchlists, activeWatchlistId, flaggedSymbols });
}

export interface WatchlistSlice {
  watchlists: UserWatchlist[];
  activeWatchlistId: string;
  flaggedSymbols: string[];
  watchlistSymbols: string[];
  hydrateWatchlists: (payload: {
    watchlists: UserWatchlist[];
    activeWatchlistId?: string | null;
    flaggedSymbols?: string[];
  }) => void;
  createWatchlist: (name: string) => string;
  renameWatchlist: (id: string, name: string) => void;
  deleteWatchlist: (id: string) => void;
  setActiveWatchlist: (id: string) => void;
  toggleFlagSymbol: (symbolName: string) => void;
  addToWatchlist: (symbolName: string, watchlistId?: string) => void;
  removeFromWatchlist: (symbolName: string, watchlistId?: string) => void;
  reorderWatchlist: (symbols: string[], watchlistId?: string) => void;
}

export function createWatchlistSlice(
  set: (fn: (state: any) => any) => void,
  get: () => any,
): WatchlistSlice {
  const initialWatchlists = loadWatchlists();
  const initialActiveWatchlistId = loadActiveWatchlistId(initialWatchlists);
  const initialActiveList =
    initialWatchlists.find((w) => w.id === initialActiveWatchlistId) || initialWatchlists[0];

  return {
    watchlists: initialWatchlists,
    activeWatchlistId: initialActiveWatchlistId,
    flaggedSymbols: loadFlaggedSymbols(),
    watchlistSymbols: initialActiveList?.symbols || DEFAULT_WATCHLIST_SYMBOLS,

    hydrateWatchlists: (payload) => {
      if (!Array.isArray(payload.watchlists) || payload.watchlists.length === 0) return;
      const lists = payload.watchlists.map((w, idx) => ({
        id: String(w.id || `wl_${idx}`),
        name: String(w.name || `Watchlist ${idx + 1}`),
        symbols: Array.isArray(w.symbols) ? w.symbols.filter((s) => typeof s === "string") : [],
      }));
      const preferredId = payload.activeWatchlistId;
      const activeId =
        preferredId && lists.some((w) => w.id === preferredId) ? preferredId : lists[0]!.id;
      const activeList = lists.find((w) => w.id === activeId) ?? lists[0]!;
      const flagged = Array.isArray(payload.flaggedSymbols)
        ? payload.flaggedSymbols.filter((s) => typeof s === "string")
        : [];
      if (import.meta.env.MODE !== "test") {
        clearLocalWatchlistStorage();
      }
      set(() => ({
        watchlists: lists,
        activeWatchlistId: activeId,
        watchlistSymbols: activeList.symbols,
        flaggedSymbols: flagged,
      }));
    },

    createWatchlist: (name: string) => {
      const trimmed = name.trim() || `Watchlist ${get().watchlists.length + 1}`;
      const id = `wl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const newList: UserWatchlist = { id, name: trimmed, symbols: [] };
      set((state) => {
        const nextLists = [...state.watchlists, newList];
        persistMutation(nextLists, id, [], state.flaggedSymbols);
        return { watchlists: nextLists, activeWatchlistId: id, watchlistSymbols: [] };
      });
      return id;
    },

    renameWatchlist: (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      set((state) => {
        const nextLists = state.watchlists.map((w: UserWatchlist) =>
          w.id === id ? { ...w, name: trimmed } : w,
        );
        persistMutation(nextLists, state.activeWatchlistId, state.watchlistSymbols, state.flaggedSymbols);
        return { watchlists: nextLists };
      });
    },

    deleteWatchlist: (id: string) => {
      set((state) => {
        if (state.watchlists.length <= 1) return state;
        const nextLists = state.watchlists.filter((w: UserWatchlist) => w.id !== id);
        let nextActiveId = state.activeWatchlistId;
        if (nextActiveId === id) nextActiveId = nextLists[0]?.id || "main";
        const activeList = nextLists.find((w: UserWatchlist) => w.id === nextActiveId) || nextLists[0];
        const activeSymbols = activeList?.symbols || [];
        persistMutation(nextLists, nextActiveId, activeSymbols, state.flaggedSymbols);
        return { watchlists: nextLists, activeWatchlistId: nextActiveId, watchlistSymbols: activeSymbols };
      });
    },

    setActiveWatchlist: (id: string) => {
      set((state) => {
        const target = state.watchlists.find((w: UserWatchlist) => w.id === id);
        if (!target) return state;
        persistMutation(state.watchlists, id, target.symbols, state.flaggedSymbols);
        return { activeWatchlistId: id, watchlistSymbols: target.symbols };
      });
    },

    toggleFlagSymbol: (symbolName: string) => {
      set((state) => {
        const exists = state.flaggedSymbols.includes(symbolName);
        const next = exists
          ? state.flaggedSymbols.filter((s: string) => s !== symbolName)
          : [...state.flaggedSymbols, symbolName];
        persistMutation(state.watchlists, state.activeWatchlistId, state.watchlistSymbols, next);
        return { flaggedSymbols: next };
      });
    },

    addToWatchlist: (symbolName: string, targetWatchlistId?: string) => {
      set((state) => {
        const targetId = targetWatchlistId || state.activeWatchlistId;
        const nextLists = state.watchlists.map((w: UserWatchlist) => {
          if (w.id !== targetId || w.symbols.includes(symbolName)) return w;
          return { ...w, symbols: [...w.symbols, symbolName] };
        });
        const currentActive = nextLists.find((w: UserWatchlist) => w.id === state.activeWatchlistId);
        const activeSymbols = currentActive ? currentActive.symbols : state.watchlistSymbols;
        persistMutation(nextLists, state.activeWatchlistId, activeSymbols, state.flaggedSymbols);
        return { watchlists: nextLists, watchlistSymbols: activeSymbols };
      });
    },

    removeFromWatchlist: (symbolName: string, targetWatchlistId?: string) => {
      set((state) => {
        const targetId = targetWatchlistId || state.activeWatchlistId;
        const nextLists = state.watchlists.map((w: UserWatchlist) =>
          w.id !== targetId ? w : { ...w, symbols: w.symbols.filter((s: string) => s !== symbolName) },
        );
        const currentActive = nextLists.find((w: UserWatchlist) => w.id === state.activeWatchlistId);
        const activeSymbols = currentActive ? currentActive.symbols : state.watchlistSymbols;
        persistMutation(nextLists, state.activeWatchlistId, activeSymbols, state.flaggedSymbols);
        return { watchlists: nextLists, watchlistSymbols: activeSymbols };
      });
    },

    reorderWatchlist: (newOrder: string[], targetWatchlistId?: string) => {
      set((state) => {
        const targetId = targetWatchlistId || state.activeWatchlistId;
        const nextLists = state.watchlists.map((w: UserWatchlist) =>
          w.id !== targetId ? w : { ...w, symbols: newOrder },
        );
        const currentActive = nextLists.find((w: UserWatchlist) => w.id === state.activeWatchlistId);
        const activeSymbols = currentActive ? currentActive.symbols : state.watchlistSymbols;
        persistMutation(nextLists, state.activeWatchlistId, activeSymbols, state.flaggedSymbols);
        return { watchlists: nextLists, watchlistSymbols: activeSymbols };
      });
    },
  };
}
