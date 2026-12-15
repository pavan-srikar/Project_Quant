import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { WatchlistPanel } from "../pages/trading/watchlist/WatchlistPanel.tsx";
import { WatchlistTabBar } from "../pages/trading/watchlist/WatchlistTabBar.tsx";
import { WatchlistBurgerMenu } from "../pages/trading/watchlist/WatchlistBurgerMenu.tsx";
import { WatchlistNameEditor } from "../pages/trading/watchlist/WatchlistNameEditor.tsx";
import { useTradingStore } from "../services/store.tsx";

vi.mock("../services/market-data/binance.ts", () => ({
  getKnownChange24h: () => undefined,
  getBinanceTickers: async () => [],
  getCachedTickers: () => [],
  onTickersUpdated: () => () => {},
}));

vi.mock("../pages/trading/watchlist/useTickerChanges.ts", () => ({
  useTickerChanges: () => ({}),
}));

vi.mock("../services/toast.ts", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function renderWithQuery(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function sym(name: string, isActive = true) {
  return {
    id: name,
    name,
    displayName: name,
    category: "CRYPTO",
    contractSize: 1,
    tickSize: 0.01,
    tickValue: 0.01,
    marginPercent: 1,
    maxLeverage: 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive,
  } as any;
}

function seed(watchlists: Array<{ id: string; name: string; symbols: string[] }>, active = watchlists[0]!.id) {
  useTradingStore.setState({
    watchlists,
    activeWatchlistId: active,
    flaggedSymbols: [],
    watchlistSymbols: watchlists.find((w) => w.id === active)?.symbols ?? [],
  });
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  seed([{ id: "main", name: "Main", symbols: [] }]);
});

describe("WatchlistPanel", () => {
  it("shows an inactive catalog symbol inside a user watchlist so it can be removed", () => {
    seed([{ id: "main", name: "Main", symbols: ["BTCUSD", "DELISTEDUSD"] }]);
    const { container } = renderWithQuery(
      <WatchlistPanel
        symbols={[sym("BTCUSD"), sym("DELISTEDUSD", false)]}
        ticks={{}}
        selectedSymbol="BTCUSD"
        onSelect={vi.fn()}
        onOpenSymbolSearch={vi.fn()}
        oneClick={false}
        accountId="a1"
        isFeedConnected={false}
      />,
    );

    expect(container.querySelectorAll("[data-watchlist-symbol]")).toHaveLength(2);
    const row = container.querySelector('[data-watchlist-symbol="DELISTEDUSD"]') as HTMLElement;
    fireEvent.click(within(row).getByTestId("remove-watchlist-item"));

    const active = useTradingStore.getState().watchlists.find((w) => w.id === "main")!;
    expect(active.symbols).toEqual(["BTCUSD"]);
  });

  it("hides inactive symbols and counts only visible rows in the All tab", () => {
    seed([{ id: "main", name: "Main", symbols: ["BTCUSD", "DELISTEDUSD"] }]);
    const { container } = renderWithQuery(
      <WatchlistPanel
        symbols={[sym("BTCUSD"), sym("DELISTEDUSD", false)]}
        ticks={{}}
        selectedSymbol="BTCUSD"
        onSelect={vi.fn()}
        onOpenSymbolSearch={vi.fn()}
        oneClick={false}
        accountId="a1"
        isFeedConnected={false}
      />,
    );

    fireEvent.click(screen.getByTestId("tab-all"));
    expect(container.querySelectorAll("[data-watchlist-symbol]")).toHaveLength(1);
    expect(within(screen.getByTestId("tab-all")).getByText("1")).toBeInTheDocument();
  });

  it("shows the empty state with the active watchlist name", () => {
    renderWithQuery(
      <WatchlistPanel
        symbols={[]}
        ticks={{}}
        selectedSymbol="BTCUSD"
        onSelect={vi.fn()}
        onOpenSymbolSearch={vi.fn()}
        oneClick={false}
        accountId="a1"
      />,
    );

    expect(screen.getByText(/"Main" is empty/)).toBeInTheDocument();
  });
});

describe("WatchlistTabBar", () => {
  it("switches the active list and projects its symbols", () => {
    seed([
      { id: "main", name: "Main", symbols: ["BTCUSD"] },
      { id: "scalp", name: "Scalps", symbols: ["ETHUSD", "SOLUSD"] },
    ]);

    render(<WatchlistTabBar activeTab="watchlist" setActiveTab={vi.fn()} allItemCount={5} />);
    fireEvent.click(screen.getByTestId("tab-watchlist-scalp"));

    expect(useTradingStore.getState().activeWatchlistId).toBe("scalp");
    expect(useTradingStore.getState().watchlistSymbols).toEqual(["ETHUSD", "SOLUSD"]);
    expect(screen.getByTestId("tab-all").textContent).toContain("5");
  });
});

describe("WatchlistBurgerMenu", () => {
  it("creates, renames, and deletes watchlists through the menu", () => {
    seed([
      { id: "main", name: "Main", symbols: ["BTCUSD"] },
      { id: "second", name: "Second", symbols: [] },
    ]);
    const setActiveTab = vi.fn();
    render(<WatchlistBurgerMenu activeTab="watchlist" setActiveTab={setActiveTab} />);

    fireEvent.click(screen.getByTestId("watchlist-burger-btn"));

    // Create
    fireEvent.click(screen.getByTestId("create-watchlist-trigger"));
    fireEvent.change(screen.getByPlaceholderText("Watchlist name..."), {
      target: { value: "  Breakouts  " },
    });
    fireEvent.click(screen.getByTestId("save-new-watchlist-btn"));

    let state = useTradingStore.getState();
    expect(state.watchlists).toHaveLength(3);
    expect(state.watchlists.at(-1)!.name).toBe("Breakouts");
    expect(state.activeWatchlistId).toBe(state.watchlists.at(-1)!.id);
    expect(JSON.parse(localStorage.getItem("oc_user_watchlists")!)).toHaveLength(3);

    // Rename main
    fireEvent.click(screen.getByTestId("rename-watchlist-main"));
    const renameInput = screen.getByDisplayValue("Main");
    fireEvent.change(renameInput, { target: { value: "Core" } });
    fireEvent.click(screen.getByTestId("save-rename-watchlist-btn"));

    state = useTradingStore.getState();
    expect(state.watchlists.find((w) => w.id === "main")!.name).toBe("Core");

    // Delete second
    fireEvent.click(screen.getByTestId("delete-watchlist-second"));
    state = useTradingStore.getState();
    expect(state.watchlists).toHaveLength(2);
    expect(state.watchlists.some((w) => w.id === "second")).toBe(false);
  });
});

describe("WatchlistNameEditor", () => {
  it("saves on Enter, cancels on Escape, and reports typing", () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const onChange = vi.fn();

    render(
      <WatchlistNameEditor
        value="Main"
        saveTestId="save"
        saveTitle="Save"
        onChange={onChange}
        onSave={onSave}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByRole("textbox");

    fireEvent.change(input, { target: { value: "Core" } });
    expect(onChange).toHaveBeenCalledWith("Core");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSave).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
