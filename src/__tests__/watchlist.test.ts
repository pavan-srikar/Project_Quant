import { beforeEach, describe, expect, it } from "vitest";
import {
  loadWatchlists,
  loadActiveWatchlistId,
  loadFlaggedSymbols,
  DEFAULT_WATCHLIST_SYMBOLS,
  type UserWatchlist,
} from "../services/stores/watchlistStorage.ts";
import { createWatchlistSlice } from "../services/stores/watchlistSlice.ts";

/** Minimal Zustand-shaped harness so slice actions can be exercised in Node. */
function makeStore() {
  let state: Record<string, any> = {
    watchlists: [] as UserWatchlist[],
    activeWatchlistId: "",
    flaggedSymbols: [] as string[],
    watchlistSymbols: [] as string[],
  };
  const get = () => state;
  const set = (fn: (s: Record<string, any>) => Record<string, any>) => {
    state = { ...state, ...fn(state) };
  };
  const slice = createWatchlistSlice(set, get);
  state = { ...state, ...slice };
  return {
    get: () => state,
    slice,
  };
}

describe("Watchlist persistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("seeds a default Main list and persists it when storage is empty", () => {
    const lists = loadWatchlists();

    expect(lists).toHaveLength(1);
    expect(lists[0]).toMatchObject({ id: "main", name: "Main" });
    expect(lists[0]!.symbols).toEqual(DEFAULT_WATCHLIST_SYMBOLS);
    expect(JSON.parse(localStorage.getItem("oc_user_watchlists")!)).toHaveLength(1);
  });

  it("migrates the legacy single watchlist key into the multi-watchlist schema", () => {
    localStorage.setItem("oc_user_watchlist", JSON.stringify(["BTCUSD", 42, "ETHUSD"]));

    const lists = loadWatchlists();

    expect(lists).toHaveLength(1);
    expect(lists[0]!.id).toBe("main");
    expect(lists[0]!.symbols).toEqual(["BTCUSD", "ETHUSD"]);
    expect(localStorage.getItem("oc_user_watchlists")).toBeTruthy();
  });

  it("falls back to defaults instead of throwing on corrupt JSON", () => {
    localStorage.setItem("oc_user_watchlists", "{ not json");

    expect(() => loadWatchlists()).not.toThrow();
    const lists = loadWatchlists();
    expect(lists[0]!.symbols).toEqual(DEFAULT_WATCHLIST_SYMBOLS);
  });

  it("sanitizes stored watchlist entries with missing or wrong-typed fields", () => {
    localStorage.setItem(
      "oc_user_watchlists",
      JSON.stringify([{ symbols: ["BTCUSD", 7, null] }, { id: "x", name: 5, symbols: "nope" }]),
    );

    const lists = loadWatchlists();

    expect(lists).toHaveLength(2);
    expect(lists[0]).toMatchObject({ id: "wl_0", name: "Watchlist 1" });
    expect(lists[0]!.symbols).toEqual(["BTCUSD"]);
    expect(lists[1]!.symbols).toEqual([]);
  });

  it("ignores a stale active id and falls back to the first list", () => {
    const lists: UserWatchlist[] = [
      { id: "a", name: "A", symbols: [] },
      { id: "b", name: "B", symbols: [] },
    ];
    localStorage.setItem("oc_active_watchlist_id", "ghost");

    expect(loadActiveWatchlistId(lists)).toBe("a");
  });

  it("filters non-string flagged symbols and migrates legacy favorites", () => {
    localStorage.setItem("oc_flagged_symbols", JSON.stringify(["BTCUSD", 1, "ETHUSD"]));
    expect(loadFlaggedSymbols()).toEqual(["BTCUSD", "ETHUSD"]);

    localStorage.clear();
    localStorage.setItem("watchlist_favorites", JSON.stringify(["SOLUSD", false]));
    expect(loadFlaggedSymbols()).toEqual(["SOLUSD"]);
  });
});

describe("Watchlist slice actions", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("creates a trimmed watchlist, activates it, and starts it empty", () => {
    const store = makeStore();
    const id = store.slice.createWatchlist("  Scalps  ");

    const state = store.get();
    expect(state.watchlists).toHaveLength(2);
    expect(state.activeWatchlistId).toBe(id);
    expect(state.watchlists.find((w: UserWatchlist) => w.id === id)?.name).toBe("Scalps");
    expect(state.watchlistSymbols).toEqual([]);
    expect(localStorage.getItem("oc_active_watchlist_id")).toBe(id);
  });

  it("falls back to a generated name for a blank watchlist name", () => {
    const store = makeStore();
    const id = store.slice.createWatchlist("   ");

    const created = store.get().watchlists.find((w: UserWatchlist) => w.id === id);
    expect(created?.name).toBe("Watchlist 2");
  });

  it("adds a symbol once per list and keeps per-list isolation", () => {
    const store = makeStore();
    const secondId = store.slice.createWatchlist("Second");

    store.slice.addToWatchlist("BTCUSD", secondId);
    store.slice.addToWatchlist("BTCUSD", secondId);

    const second = store.get().watchlists.find((w: UserWatchlist) => w.id === secondId);
    expect(second?.symbols).toEqual(["BTCUSD"]);
    // Active list is still "Second" (created last), so the projected symbols match.
    expect(store.get().watchlistSymbols).toEqual(["BTCUSD"]);

    store.slice.setActiveWatchlist("main");
    expect(store.get().watchlistSymbols).toEqual(DEFAULT_WATCHLIST_SYMBOLS);
  });

  it("removes a symbol from the target list without touching the others", () => {
    const store = makeStore();
    store.slice.removeFromWatchlist("ETHUSD", "main");

    const main = store.get().watchlists.find((w: UserWatchlist) => w.id === "main");
    expect(main?.symbols).not.toContain("ETHUSD");
    expect(main?.symbols).toContain("BTCUSD");
  });

  it("refuses to delete the last watchlist", () => {
    const store = makeStore();
    store.slice.deleteWatchlist("main");

    expect(store.get().watchlists).toHaveLength(1);
    expect(store.get().watchlists[0].id).toBe("main");
  });

  it("deletes the active list and activates a survivor with its symbols", () => {
    const store = makeStore();
    const secondId = store.slice.createWatchlist("Second");
    store.slice.addToWatchlist("SOLUSD", secondId);

    store.slice.deleteWatchlist(secondId);

    const state = store.get();
    expect(state.watchlists.map((w: UserWatchlist) => w.id)).toEqual(["main"]);
    expect(state.activeWatchlistId).toBe("main");
    expect(state.watchlistSymbols).toEqual(DEFAULT_WATCHLIST_SYMBOLS);
    expect(JSON.parse(localStorage.getItem("oc_user_watchlists")!)).toHaveLength(1);
  });

  it("reorders the active list and persists the new order", () => {
    const store = makeStore();
    store.slice.reorderWatchlist(["ETHUSD", "BTCUSD"]);

    const main = store.get().watchlists.find((w: UserWatchlist) => w.id === "main");
    expect(main?.symbols).toEqual(["ETHUSD", "BTCUSD"]);
    expect(store.get().watchlistSymbols).toEqual(["ETHUSD", "BTCUSD"]);
  });

  it("toggles a flagged symbol on and off and persists it", () => {
    const store = makeStore();
    store.slice.toggleFlagSymbol("BTCUSD");
    expect(store.get().flaggedSymbols).toEqual(["BTCUSD"]);
    expect(JSON.parse(localStorage.getItem("oc_flagged_symbols")!)).toEqual(["BTCUSD"]);

    store.slice.toggleFlagSymbol("BTCUSD");
    expect(store.get().flaggedSymbols).toEqual([]);
  });
});
