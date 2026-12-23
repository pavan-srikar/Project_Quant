import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeftSidebar } from "../pages/trading-page/LeftSidebar.tsx";
import { useWorkspaceMode } from "../pages/trading-page/useWorkspaceMode.ts";
import { DataInventoryTable } from "../pages/trading/data-manager/DataInventoryTable.tsx";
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
    expect(screen.getByText("Confirm?")).toBeTruthy();
    fireEvent.click(delBtn);
    await waitFor(() => {
      expect(dataApi.deleteDataset).toHaveBeenCalledWith("custom_upload", "AAPL");
    });
  });
});
