import { describe, expect, it, vi } from "vitest";
import { LineStyle } from "lightweight-charts";
import {
  getMarketSessionState,
  getRemainingCandleSeconds,
  inferExchangeProfile,
} from "../pages/trading/marketSession.ts";
import { applyBidAskLines } from "../pages/trading/chart/bidAskLines.ts";

describe("marketSession & closed-market guard", () => {
  it("computes NSE 4h countdown anchored at 09:15 IST capped at 15:30 IST with delayed clock", () => {
    const feed = { provider: "yahoo", feedLabel: "Yahoo Equities", delayedMinutes: 15, hasLiveStream: false };
    expect(inferExchangeProfile("TATACOMM.NS", feed)).toBe("nse");

    // 2026-12-17 15:38:43 IST (= 10:08:43 UTC), delayed 15m -> 15:23:43 IST -> 06:17 until 15:30 close
    const openMs = Date.parse("2026-12-17T10:08:43Z");
    const openState = getMarketSessionState("TATACOMM.NS", feed, undefined, openMs);
    expect(openState.marketOpen).toBe(true);
    expect(openState.delayedMinutes).toBe(15);
    expect(getRemainingCandleSeconds("TATACOMM.NS", "4h", feed, undefined, openMs)).toBe(377);

    // 16:00 IST (10:30 UTC): even with 15m delay (15:45 IST), NSE is closed -> no countdown
    const closedMs = Date.parse("2026-12-17T10:30:00Z");
    expect(getMarketSessionState("TATACOMM.NS", feed, undefined, closedMs).marketOpen).toBe(false);
    expect(getRemainingCandleSeconds("TATACOMM.NS", "4h", feed, undefined, closedMs)).toBeNull();
  });

  it("computes US Equities 4h anchored at 09:30 ET and Forex 4h anchored at 17:00 ET", () => {
    // 2026-12-17 10:00 EST (= 15:00 UTC) -> 3.5h left until 13:30 ET 4h close
    const nyOpenMs = Date.parse("2026-12-17T15:00:00Z");
    const equityFeed = { provider: "alpaca_stocks", feedLabel: "Live · IEX", delayedMinutes: 0, hasLiveStream: true };
    expect(getRemainingCandleSeconds("AAPL", "4h", equityFeed, { category: "EQUITIES" }, nyOpenMs)).toBe(
      3 * 3600 + 30 * 60,
    );

    // Forex Thursday 18:00 EST (= 23:00 UTC) -> 3h left until 21:00 EST 4h bar close
    const fxOpenMs = Date.parse("2026-12-17T23:00:00Z");
    const fxFeed = { provider: "yahoo", feedLabel: "Yahoo FX", delayedMinutes: 0, hasLiveStream: false };
    expect(getRemainingCandleSeconds("EURUSD=X", "4h", fxFeed, { category: "FOREX" }, fxOpenMs)).toBe(
      3 * 3600,
    );

    // Forex Saturday is closed
    const fxSatMs = Date.parse("2026-12-19T12:00:00Z");
    expect(getRemainingCandleSeconds("EURUSD=X", "4h", fxFeed, { category: "FOREX" }, fxSatMs)).toBeNull();
  });

  it("applyBidAskLines removes active price lines when marketOpen is false", () => {
    const lineObj = { applyOptions: vi.fn() };
    const removePriceLine = vi.fn();
    const createPriceLine = vi.fn(() => lineObj);
    const ctx: any = {
      series: { removePriceLine, createPriceLine },
      bidLine: { current: null },
      askLine: { current: null },
      midLine: { current: lineObj },
      colors: { bidLine: "#0ecb81", askLine: "#f6465d", bidLabelBg: "#0ecb81", askLabelBg: "#f6465d" },
    };
    applyBidAskLines(
      { bid: 1805, ask: 1806, timestamp: Date.now() },
      { showBidLine: false, showAskLine: false, fallbackPrice: 1805, hideMidAxisLabel: true, marketOpen: false },
      ctx,
    );
    expect(removePriceLine).toHaveBeenCalledWith(lineObj);
    expect(createPriceLine).not.toHaveBeenCalled();

    applyBidAskLines(
      undefined,
      { showBidLine: false, showAskLine: false, fallbackPrice: 1805, hideMidAxisLabel: true, marketOpen: true },
      ctx,
    );
    expect(createPriceLine).toHaveBeenCalledWith(
      expect.objectContaining({ price: 1805, lineStyle: LineStyle.Dashed, axisLabelVisible: false }),
    );
  });
});
