import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Profiler } from "react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useTradingStore } from "../services/store.tsx";

const chartPanelRenderSpy = vi.fn();
const headerRenderSpy = vi.fn();

vi.mock("../pages/trading/ChartPanel.tsx", () => ({
  ChartPanel: (props: { selectedSymbol: string; timeframe: string }) => {
    chartPanelRenderSpy(props.selectedSymbol, props.timeframe);
    return <div data-testid="chart-panel-stub">{props.selectedSymbol}</div>;
  },
}));

vi.mock("../pages/trading-page/TradingPageHeader.tsx", async () => {
  const actual = await vi.importActual<typeof import("../pages/trading-page/TradingPageHeader.tsx")>(
    "../pages/trading-page/TradingPageHeader.tsx",
  );
  return {
    TradingPageHeader: (props: Parameters<typeof actual.TradingPageHeader>[0]) => {
      headerRenderSpy(props.selectedSymbol);
      return <actual.TradingPageHeader {...props} />;
    },
  };
});

vi.mock("../components/ConnectionIndicator.tsx", () => ({
  useIsFeedConnected: () => true,
  ConnectionIndicator: () => null,
}));

vi.mock("../services/market-data/binance.ts", () => ({
  getKnownChange24h: () => undefined,
  getBinanceTickers: async () => [],
  getCachedTickers: () => [],
  onTickersUpdated: () => () => {},
}));

vi.mock("../pages/trading/watchlist/useTickerChanges.ts", () => ({
  useTickerChanges: () => ({}),
}));

vi.mock("../services/queries.ts", async () => {
  const actual = await vi.importActual<typeof import("../services/queries.ts")>("../services/queries.ts");
  return {
    ...actual,
    useSymbols: () => ({
      data: [
        { id: "1", name: "BTCUSD", displayName: "Bitcoin", category: "CRYPTO", tickSize: 0.01, isActive: true },
        { id: "2", name: "ETHUSD", displayName: "Ethereum", category: "CRYPTO", tickSize: 0.01, isActive: true },
      ],
    }),
    useAiTraderEnabled: () => ({ data: false }),
    useCandles: () => ({ data: [], isFetching: false }),
    usePositions: () => ({ data: [] }),
    useOrders: () => ({ data: [] }),
  };
});

import { TradingPage } from "../pages/TradingPage.tsx";
import { WatchlistSymbolRow } from "../pages/trading/watchlist/WatchlistSymbolRow.tsx";

beforeEach(() => {
  cleanup();
  localStorage.clear();
  chartPanelRenderSpy.mockClear();
  headerRenderSpy.mockClear();
  useTradingStore.setState({
    selectedSymbol: "BTCUSD",
    activeAccountId: "a1",
    accounts: [{ id: "a1", balance: 10000, equity: 10000, freeMargin: 10000 } as any],
    ticks: {},
    liveTicks: {},
    liveCandleUpdates: {},
    watchlists: [{ id: "main", name: "Main", symbols: ["BTCUSD", "ETHUSD"] }],
    activeWatchlistId: "main",
    flaggedSymbols: [],
  });
});

describe("Tick render isolation", () => {
  it("does not re-render TradingPageHeader or ChartPanel when ticks or live candles arrive", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <MemoryRouter>
            <TradingPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    // Clear initial mount + effect renders once stabilized
    headerRenderSpy.mockClear();
    chartPanelRenderSpy.mockClear();

    act(() => {
      useTradingStore.setState((s) => ({
        ticks: {
          ...s.ticks,
          ETHUSD: { bid: 3100.5, ask: 3101.0, timestamp: 1700000001000, bidFmt: "3100.50", askFmt: "3101.00" },
        },
      }));
    });

    act(() => {
      useTradingStore.setState((s) => ({
        ticks: {
          ...s.ticks,
          BTCUSD: { bid: 95000.1, ask: 95000.5, timestamp: 1700000002000, bidFmt: "95000.10", askFmt: "95000.50" },
        },
        liveCandleUpdates: {
          ...s.liveCandleUpdates,
          "BTCUSD:4h": { open: 94900, high: 95050, low: 94850, close: 95000.3, volume: 120, timestamp: 1700000002000 },
        },
      }));
    });

    // If TradingPage itself re-rendered, both TradingPageHeader and ChartPanel would re-render too
    expect(headerRenderSpy).not.toHaveBeenCalled();
    expect(chartPanelRenderSpy).not.toHaveBeenCalled();
  });

  it("re-renders only the matching memoized WatchlistSymbolRow when its symbol ticks", () => {
    const btcRenderSpy = vi.fn();
    const ethRenderSpy = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const noop = vi.fn();

    render(
      <QueryClientProvider client={qc}>
        <Profiler id="BTC" onRender={() => btcRenderSpy()}>
          <WatchlistSymbolRow
            symbol={{ name: "BTCUSD", displayName: "Bitcoin", category: "CRYPTO", tickSize: 0.01 }}
            isSelected={true}
            isFlagged={false}
            activeTab="watchlist"
            isDragAllowed={false}
            draggedSymbol={null}
            dragOverSymbol={null}
            onSelect={noop}
            onToggleFlag={noop}
            onRemove={noop}
            onDragStart={noop}
            onDragOver={noop}
            onDrop={noop}
            onDragEnd={noop}
          />
        </Profiler>
        <Profiler id="ETH" onRender={() => ethRenderSpy()}>
          <WatchlistSymbolRow
            symbol={{ name: "ETHUSD", displayName: "Ethereum", category: "CRYPTO", tickSize: 0.01 }}
            isSelected={false}
            isFlagged={false}
            activeTab="watchlist"
            isDragAllowed={false}
            draggedSymbol={null}
            dragOverSymbol={null}
            onSelect={noop}
            onToggleFlag={noop}
            onRemove={noop}
            onDragStart={noop}
            onDragOver={noop}
            onDrop={noop}
            onDragEnd={noop}
          />
        </Profiler>
      </QueryClientProvider>,
    );

    btcRenderSpy.mockClear();
    ethRenderSpy.mockClear();

    act(() => {
      useTradingStore.setState((s) => ({
        ticks: {
          ...s.ticks,
          ETHUSD: { bid: 3250.25, ask: 3250.75, timestamp: 1700000005000, bidFmt: "3250.25", askFmt: "3250.75" },
        },
      }));
    });

    expect(ethRenderSpy).toHaveBeenCalledTimes(1);
    expect(btcRenderSpy).not.toHaveBeenCalled();
    expect(screen.getByText("3,250.25")).toBeInTheDocument();
  });
});
