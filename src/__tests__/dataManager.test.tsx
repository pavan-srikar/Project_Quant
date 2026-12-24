import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeftSidebar } from "../pages/trading-page/LeftSidebar.tsx";
import { useWorkspaceMode } from "../pages/trading-page/useWorkspaceMode.ts";
import { DataInventoryTable } from "../pages/trading/data-manager/DataInventoryTable.tsx";
import {
  fmtDateDMY,
  fmtLongDateUtc,
  fmtPreviewTime,
  fmtPrice,
  fmtVolume,
  inferPricePrecision,
  mergePreviewCandles,
} from "../pages/trading/data-manager/previewFormatters.ts";
import { dataApi } from "../services/api/dataClient.ts";

vi.mock("../services/api/dataClient.ts", async () => {
  const actual = await vi.importActual<typeof import("../services/api/dataClient.ts")>(
    "../services/api/dataClient.ts",
  );
  return {
    ...actual,
    dataApi: {
      ...actual.dataApi,
      getInventory: vi.fn(),
      deleteDataset: vi.fn(),
    },
  };
});

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Download Data workspace & inventory", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("renders Download Data icon strictly between Live Chart and Backtester", () => {
    const onSelect = vi.fn();
    render(<LeftSidebar mode="data" onSelectMode={onSelect} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Live Chart",
      "Download Data",
      "Backtester",
    ]);
    expect(buttons[1]!.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(buttons[0]!);
    expect(onSelect).toHaveBeenCalledWith("chart");
  });

  it("persists and restores workspaceMode = 'data'", () => {
    localStorage.setItem("workspaceMode", "data");
    const { result } = renderHook(() => useWorkspaceMode());
    expect(result.current.mode).toBe("data");
    act(() => result.current.setMode("backtest"));
    expect(localStorage.getItem("workspaceMode")).toBe("backtest");
  });

  it("keys inventory rows by venue+symbol and deletes strictly per venue", async () => {
    vi.mocked(dataApi.getInventory).mockResolvedValue({
      total: 2,
      items: [
        {
          key: "yahoo:AAPL",
          venue: "yahoo",
          venue_symbol: "AAPL",
          display_symbol: "AAPL",
          source_label: "Yahoo Finance",
          asset_class: "equities",
          calendar_profile: "nyse",
          price_adjustment: "split_adjusted",
          first_ts: Date.UTC(2020, 0, 2),
          last_ts: Date.UTC(2025, 0, 2),
          total_bars: 1260,
          total_gaps: 0,
          failed_months: 0,
          has_partial: false,
          intervals: [
            {
              interval: "1d",
              months: ["2020-01", "2025-01"],
              bar_count: 1260,
              first_ts: Date.UTC(2020, 0, 2),
              last_ts: Date.UTC(2025, 0, 2),
            },
          ],
        },
        {
          key: "custom_upload:AAPL",
          venue: "custom_upload",
          venue_symbol: "AAPL",
          display_symbol: "AAPL",
          source_label: "Custom Upload",
          asset_class: "equities",
          calendar_profile: "nyse",
          price_adjustment: "raw",
          first_ts: Date.UTC(2024, 0, 2),
          last_ts: Date.UTC(2024, 1, 2),
          total_bars: 40,
          total_gaps: 0,
          failed_months: 1,
          has_partial: false,
          intervals: [
            {
              interval: "1m",
              months: ["2024-01"],
              bar_count: 40,
              first_ts: Date.UTC(2024, 0, 2),
              last_ts: Date.UTC(2024, 1, 2),
            },
          ],
        },
      ],
    });
    vi.mocked(dataApi.deleteDataset).mockResolvedValue({
      venue: "custom_upload",
      venue_symbol: "AAPL",
      interval: null,
      removed_months: 1,
      removed_files: 1,
      instrument_deactivated: true,
    });

    renderWithQuery(<DataInventoryTable onOpenInBacktester={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId("inventory-row-yahoo:AAPL")).toBeTruthy();
      expect(screen.getByTestId("inventory-row-custom_upload:AAPL")).toBeTruthy();
    });
    expect(screen.getByText("Yahoo Finance")).toBeTruthy();
    expect(screen.getByText("Custom Upload")).toBeTruthy();

    // First click arms inline confirmation; second click deletes strictly per venue
    const delBtn = screen.getByTestId("delete-dataset-custom_upload:AAPL");
    fireEvent.click(delBtn);
    expect(dataApi.deleteDataset).not.toHaveBeenCalled();
    expect(screen.getByText("Delete")).toBeTruthy();
    fireEvent.click(delBtn);
    await waitFor(() => {
      expect(dataApi.deleteDataset).toHaveBeenCalledWith("custom_upload", "AAPL");
    });
  });

  it("merges older preview candles deduplicated and sorted ascending with prependedCount", () => {
    const bar = (time: number, close: number) => ({
      time,
      open: close,
      high: close,
      low: close,
      close,
      volume: 10,
    });
    const older = [bar(100, 1), bar(200, 2), bar(250, 2.5)];
    const existing = [bar(200, 99), bar(300, 3)];
    const { merged, addedCount, prependedCount } = mergePreviewCandles(older, existing);
    expect(addedCount).toBe(2);
    expect(prependedCount).toBe(1); // only 100 < existing[0].time (200)
    expect(merged.map((b) => b.time)).toEqual([100, 200, 250, 300]);
    expect(merged[1]?.close).toBe(99);
    // Original arrays are never mutated
    expect(older).toHaveLength(3);
    expect(existing).toHaveLength(2);
  });

  it("formats preview prices, volumes, and dates cleanly across asset classes", () => {
    const bar = (close: number) => ({ time: 0, open: close, high: close, low: close, close, volume: 0 });
    expect(inferPricePrecision([bar(1.03054)], "forex", "EURUSD").precision).toBe(5);
    expect(inferPricePrecision([bar(155.12)], "forex", "USDJPY").precision).toBe(3);
    expect(inferPricePrecision([bar(0.00001234)], "crypto", "SHIBUSDT").precision).toBe(8);
    expect(inferPricePrecision([bar(85420.5)], "crypto", "BTCUSDT").precision).toBe(2);
    expect(fmtPrice(1.03054, 5)).toBe("1.03054");
    expect(fmtPrice(85420.5, 2)).toBe("85,420.50");
    expect(fmtPrice(NaN, 2)).toBe("—");
    expect(fmtVolume(20570)).toBe("20.57K");
    expect(fmtVolume(1_500_000)).toBe("1.50M");
    expect(fmtVolume(500)).toBe("500");
    expect(fmtPreviewTime(1735776000, "1d")).toBe("2025-01-02 UTC");
    expect(fmtPreviewTime(1735776000, "1h")).toBe("2025-01-02 00:00 UTC");
    expect(fmtPreviewTime(-1, "1d")).toBe("—");
    expect(fmtLongDateUtc(Date.UTC(2017, 2, 1))).toBe("2017 Mar 1");
    expect(fmtLongDateUtc(Date.UTC(2027, 3, 30))).toBe("2027 Apr 30");
    expect(fmtDateDMY(Date.UTC(2025, 0, 1))).toBe("01-01-2025");
    expect(fmtDateDMY(Date.UTC(2026, 10, 30))).toBe("30-11-2026");
  });
});
