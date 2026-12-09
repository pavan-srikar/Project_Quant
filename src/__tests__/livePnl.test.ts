import { describe, expect, it } from "vitest";
import { computeLivePnl, computeLivePrice } from "../lib/livePnl.ts";
import type { Position } from "../services/schemas.ts";

function pos(overrides: Partial<Position>): Position {
  return {
    id: "p1",
    accountId: "a1",
    symbolName: "BTCUSD",
    side: "LONG",
    quantity: 1,
    entryPrice: 100,
    currentPrice: 100,
    unrealizedPnl: 0,
    margin: 1,
    contractSize: 1,
    openedAt: new Date(0).toISOString(),
    takeProfit: null,
    stopLoss: null,
    ...overrides,
  } as Position;
}

describe("computeLivePnl (snapshot-scaled live PnL)", () => {
  it("extrapolates a LONG position from the server snapshot to the live bid", () => {
    const p = pos({ side: "LONG", entryPrice: 100, currentPrice: 110, unrealizedPnl: 10 });
    expect(computeLivePnl(p, { bid: 115, ask: 116, timestamp: 1 })).toBeCloseTo(15, 9);
  });

  it("uses the ask for a SHORT and keeps the sign correct", () => {
    const p = pos({ side: "SHORT", entryPrice: 100, currentPrice: 90, unrealizedPnl: 10 });
    expect(computeLivePnl(p, { bid: 105, ask: 110, timestamp: 1 })).toBeCloseTo(-10, 9);
  });

  it("falls back to the snapshot when the mark has not moved (no 0/0)", () => {
    const p = pos({ entryPrice: 100, currentPrice: 100, unrealizedPnl: 0 });
    expect(computeLivePnl(p, { bid: 105, ask: 106, timestamp: 1 })).toBe(0);
  });

  it("returns the stored unrealized PnL when no tick has arrived", () => {
    const p = pos({ currentPrice: 110, unrealizedPnl: 10 });
    expect(computeLivePnl(p)).toBe(10);
  });
});

describe("computeLivePrice", () => {
  it("picks bid for LONG, ask for SHORT, and the snapshot without a tick", () => {
    const long = pos({ side: "LONG", currentPrice: 100 });
    const short = pos({ side: "SHORT", currentPrice: 200 });

    expect(computeLivePrice(long, { bid: 105, ask: 106, timestamp: 1 })).toBe(105);
    expect(computeLivePrice(short, { bid: 205, ask: 206, timestamp: 1 })).toBe(206);
    expect(computeLivePrice(short)).toBe(200);
  });
});
