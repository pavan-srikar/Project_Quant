import { describe, expect, it, vi } from "vitest";
import {
  backendApi,
  mapInstrumentToSymbol,
  type BackendInstrumentDto,
} from "../services/api/backendClient";
import {
  collectDbBoundLocalState,
  MIGRATION_DONE_KEY,
  migrateLocalStorageToBackend,
} from "../services/api/migrateLocalState";
import { SymbolSchema } from "../services/schemas";

describe("Phase 4 backend client, SymbolSchema extensions & 6-key migration", () => {
  it("confirms legacy offline demo directory has been completely removed", () => {
    const legacyFiles = import.meta.glob("../services/demo/**");
    expect(Object.keys(legacyFiles)).toHaveLength(0);
  });

  it("validates SymbolSchema with optional exchange metadata", () => {
    const dto: BackendInstrumentDto = {
      id: "binance_spot:BTCUSDT",
      display_symbol: "BTCUSD",
      venue: "binance_spot",
      venue_symbol: "BTCUSDT",
      asset_class: "crypto",
      base_asset: "BTC",
      quote_asset: "USDT",
      tick_size: 0.01,
      step_size: 0.00001,
      min_notional: 10,
      taker_fee_bps: 10,
      is_active: true,
      extra_json: { displayName: "Bitcoin", market: "spot" },
    };

    const mapped = mapInstrumentToSymbol(dto);
    const parsed = SymbolSchema.parse(mapped);
    expect(parsed.name).toBe("BTCUSD");
    expect(parsed.instrumentId).toBe("binance_spot:BTCUSDT");
    expect(parsed.venue).toBe("binance_spot");
    expect(parsed.stepSize).toBe(0.00001);
    expect(parsed.minNotional).toBe(10);
  });

  it("collects strictly the 6 DB-bound localStorage keys and leaves Pine/device prefs local", async () => {
    localStorage.clear();
    localStorage.setItem(
      "oc_user_watchlists",
      JSON.stringify([{ id: "main", name: "Main", symbols: ["BTCUSD"] }]),
    );
    localStorage.setItem("oc_active_watchlist_id", "main");
    localStorage.setItem("oc_flagged_symbols", JSON.stringify(["BTCUSD"]));
    localStorage.setItem(
      "oc_custom_symbols",
      JSON.stringify([{ name: "DOGEUSD", tickSize: 0.0001 }]),
    );
    localStorage.setItem("oc_drawings_BTCUSD", JSON.stringify([{ id: "d1", type: "trendline" }]));
    localStorage.setItem(
      "oc_chart_templates",
      JSON.stringify([
        { id: "t1", name: "Default", layoutType: "SINGLE", isDefault: true, panels: [] },
      ]),
    );

    localStorage.setItem("project_quant_custom_pine_scripts", JSON.stringify([{ id: "pine_1" }]));
    localStorage.setItem("trading_timeframe", "15m");

    const collected = collectDbBoundLocalState();
    expect(collected.watchlists).toHaveLength(1);
    expect(collected.active_watchlist_id).toBe("main");
    expect(collected.flagged_symbols).toEqual(["BTCUSD"]);
    expect(collected.custom_symbols).toHaveLength(1);
    expect(collected.drawings.BTCUSD).toHaveLength(1);
    expect(collected.chart_templates).toHaveLength(1);
    expect(JSON.stringify(collected)).not.toContain("project_quant_custom_pine_scripts");
    expect(JSON.stringify(collected)).not.toContain("trading_timeframe");

    const postMigrate = vi.fn().mockResolvedValue({ migrated: true });
    await migrateLocalStorageToBackend(postMigrate);
    await migrateLocalStorageToBackend(postMigrate);

    expect(postMigrate).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(MIGRATION_DONE_KEY)).toBe("1");
    expect(localStorage.getItem("project_quant_custom_pine_scripts")).toContain("pine_1");
    expect(localStorage.getItem("trading_timeframe")).toBe("15m");
  });

  it("routes PaperBroker order placement to /api/paper/orders", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        orderId: "ord-1",
        status: "FILLED",
        fillPrice: 50005,
        quantity: 0.1,
        fee: 5.0005,
        realizedPnl: 0,
      }),
    });
    vi.stubGlobal("fetch", mockFetch);

    const res = await backendApi.placeOrder({
      accountId: "00000000-0000-0000-0000-000000000001",
      symbol: "BTCUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 0.1,
    });
    expect(res).toMatchObject({ status: "FILLED" });
    expect(String(mockFetch.mock.calls[0]?.[0])).toContain("/api/paper/orders");
    vi.unstubAllGlobals();
  });
});
