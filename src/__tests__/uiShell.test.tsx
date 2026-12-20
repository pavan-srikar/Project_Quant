import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, act, fireEvent, screen, cleanup } from "@testing-library/react";
import { useTradingShortcuts } from "../pages/trading-page/useTradingShortcuts.ts";
import { useTradingLayoutResize } from "../pages/trading-page/useTradingLayoutResize.ts";
import { useWorkspaceMode } from "../pages/trading-page/useWorkspaceMode.ts";
import { LeftSidebar } from "../pages/trading-page/LeftSidebar.tsx";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { MarketClosedBanner } from "../pages/trading/MarketClosedBanner.tsx";
import { useTradingStore } from "../services/store.tsx";

function key(keyName: string, init: KeyboardEventInit = {}) {
  return new KeyboardEvent("keydown", { key: keyName, bubbles: true, ...init });
}

describe("useTradingShortcuts", () => {
  it("opens symbol search on an alphanumeric key outside text inputs", () => {
    const { result } = renderHook(() => useTradingShortcuts());

    act(() => {
      window.dispatchEvent(key("b"));
    });

    expect(result.current.isSymbolSearchOpen).toBe(true);
    expect(result.current.symbolSearchInitialQuery).toBe("b");
    expect(result.current.symbolSearchMode).toBe("switch");

    act(() => result.current.closeSymbolSearch());
    expect(result.current.isSymbolSearchOpen).toBe(false);
  });

  it("opens a blank search on slash", () => {
    const { result } = renderHook(() => useTradingShortcuts());
    act(() => {
      window.dispatchEvent(key("/"));
    });
    expect(result.current.isSymbolSearchOpen).toBe(true);
    expect(result.current.symbolSearchInitialQuery).toBe("");
  });

  it("ignores typing inside inputs and modifier-key combinations", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    const { result } = renderHook(() => useTradingShortcuts());

    act(() => {
      input.dispatchEvent(key("b"));
    });
    expect(result.current.isSymbolSearchOpen).toBe(false);

    act(() => {
      window.dispatchEvent(key("b", { ctrlKey: true }));
    });
    expect(result.current.isSymbolSearchOpen).toBe(false);

    input.remove();
  });

  it("opens in add-to-watchlist mode through the explicit opener", () => {
    const { result } = renderHook(() => useTradingShortcuts());
    act(() => result.current.openSymbolSearch("add_to_watchlist", "eth"));

    expect(result.current.isSymbolSearchOpen).toBe(true);
    expect(result.current.symbolSearchMode).toBe("add_to_watchlist");
    expect(result.current.symbolSearchInitialQuery).toBe("eth");
  });
});

describe("useTradingLayoutResize", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("bottomPanelCollapsed", "false");
  });

  it("loads persisted panel sizes and rejects out-of-range values", () => {
    localStorage.setItem("bottomPanelHeight", "450");
    localStorage.setItem("rightPanelWidth", "420");
    const { result } = renderHook(() => useTradingLayoutResize());
    expect(result.current.bottomPanelHeight).toBe(450);
    expect(result.current.rightPanelWidth).toBe(420);

    cleanup();
    localStorage.setItem("bottomPanelHeight", "50");
    localStorage.setItem("rightPanelWidth", "900");
    const second = renderHook(() => useTradingLayoutResize());
    expect(second.result.current.bottomPanelHeight).toBe(220);
    expect(second.result.current.rightPanelWidth).toBe(320);
  });

  it("resizes the bottom panel, clamps and persists on mouseup", () => {
    const { result } = renderHook(() => useTradingLayoutResize());

    act(() => {
      result.current.handleResizeStart({ preventDefault: vi.fn(), clientY: 500 } as any);
    });
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientY: 400 }));
    });
    expect(result.current.bottomPanelHeight).toBe(320);

    act(() => {
      window.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(localStorage.getItem("bottomPanelHeight")).toBe("320");
  });

  it("clamps the bottom panel to 600px", () => {
    const { result } = renderHook(() => useTradingLayoutResize());

    act(() => {
      result.current.handleResizeStart({ preventDefault: vi.fn(), clientY: 500 } as any);
    });
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientY: 0 }));
    });
    expect(result.current.bottomPanelHeight).toBe(600);
  });

  it("resizes the right panel and persists the width on mouseup", () => {
    const { result } = renderHook(() => useTradingLayoutResize());

    act(() => {
      result.current.handleRightResizeStart({ preventDefault: vi.fn(), clientX: 800 } as any);
    });
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 600 }));
    });
    expect(result.current.rightPanelWidth).toBe(520);
    expect(result.current.isResizingRight).toBe(true);

    act(() => {
      window.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(result.current.isResizingRight).toBe(false);
    expect(localStorage.getItem("rightPanelWidth")).toBe("520");
  });

  it("toggles collapse when the active tab is clicked again", () => {
    const { result } = renderHook(() => useTradingLayoutResize());
    expect(result.current.bottomTab).toBe("indicators");
    expect(result.current.isBottomCollapsed).toBe(false);

    act(() => result.current.handleBottomTabChange("indicators"));
    expect(result.current.isBottomCollapsed).toBe(true);
    expect(localStorage.getItem("bottomPanelCollapsed")).toBe("true");

    act(() => result.current.handleBottomTabChange("positions"));
    expect(result.current.bottomTab).toBe("positions");
    expect(result.current.isBottomCollapsed).toBe(false);
  });
});

describe("useWorkspaceMode & LeftSidebar", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("switches chart/backtest mode and persists it to localStorage", () => {
    const { result } = renderHook(() => useWorkspaceMode());
    expect(result.current.mode).toBe("chart");

    act(() => result.current.setMode("backtest"));
    expect(result.current.mode).toBe("backtest");
    expect(localStorage.getItem("workspaceMode")).toBe("backtest");

    act(() => result.current.setMode("chart"));
    expect(result.current.mode).toBe("chart");
    expect(localStorage.getItem("workspaceMode")).toBe("chart");

    cleanup();
    localStorage.setItem("workspaceMode", "backtest");
    const restored = renderHook(() => useWorkspaceMode());
    expect(restored.result.current.mode).toBe("backtest");
  });

  it("renders Live Chart + Backtester buttons with active state and fires onSelectMode", () => {
    const onSelect = vi.fn();
    const { rerender } = render(<LeftSidebar mode="chart" onSelectMode={onSelect} />);
    const chartBtn = screen.getByRole("button", { name: "Live Chart" });
    const backtestBtn = screen.getByRole("button", { name: "Backtester" });
    expect(chartBtn).toHaveAttribute("aria-pressed", "true");
    expect(backtestBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(backtestBtn);
    expect(onSelect).toHaveBeenCalledWith("backtest");
    fireEvent.click(chartBtn);
    expect(onSelect).toHaveBeenCalledWith("chart");

    rerender(<LeftSidebar mode="backtest" onSelectMode={onSelect} />);
    expect(screen.getByRole("button", { name: "Backtester" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Live Chart" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

describe("ErrorBoundary", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("renders the custom fallback when a child throws", () => {
    const Boom = () => {
      throw new Error("boom");
    };
    render(
      <ErrorBoundary fallback={<div>fallback</div>}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText("fallback")).toBeInTheDocument();
  });

  it("recovers after Try Again when the child stops throwing", () => {
    let fail = true;
    function Flaky() {
      if (fail) throw new Error("boom");
      return <div>recovered</div>;
    }
    render(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByText("Try Again"));
    expect(screen.getByText("recovered")).toBeInTheDocument();
  });
});

describe("MarketClosedBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useTradingStore.setState({ ticks: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it("shows the closed banner for forex outside market hours", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z")); // Saturday
    render(<MarketClosedBanner symbolInfo={{ name: "EURUSD", category: "FOREX" } as any} />);

    expect(screen.queryByText(/Market closed/)).toBeNull(); // startup holdoff
    act(() => {
      vi.advanceTimersByTime(10_500);
    });
    expect(screen.getByText(/Market closed/)).toBeInTheDocument();
  });

  it("stays hidden for crypto and during open forex hours", () => {
    vi.setSystemTime(new Date("2026-01-07T12:00:00Z")); // Wednesday
    const forex = render(<MarketClosedBanner symbolInfo={{ name: "EURUSD", category: "FOREX" } as any} />);
    act(() => {
      vi.advanceTimersByTime(10_500);
    });
    expect(forex.container.textContent).toBe("");

    const crypto = render(<MarketClosedBanner symbolInfo={{ name: "BTCUSD", category: "CRYPTO" } as any} />);
    act(() => {
      vi.advanceTimersByTime(10_500);
    });
    expect(crypto.container.textContent).toBe("");
  });

  it("hides when a live tick arrived recently", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"));
    useTradingStore.setState({
      ticks: { EURUSD: { bid: 1.1, ask: 1.1001, timestamp: Date.now() } as any },
    });
    render(<MarketClosedBanner symbolInfo={{ name: "EURUSD", category: "FOREX" } as any} />);
    act(() => {
      vi.advanceTimersByTime(10_500);
    });
    expect(screen.queryByText(/Market closed/)).toBeNull();
  });
});
