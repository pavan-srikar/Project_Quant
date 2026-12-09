import { describe, it, expect, beforeEach } from "vitest";
import * as engine from "../services/demo/engine.ts";
import { addDynamicSymbol, getDemoSymbol } from "../services/demo/instruments.ts";

describe("Paper Trading Matching Engine", () => {
  beforeEach(() => {
    // Reset positions and orders
    engine.closeAllPositions();
    for (const ord of engine.getOrders()) {
      engine.cancelOrder(ord.id);
    }
  });

  it("initializes account with default balance and equity", () => {
    const acc = engine.getAccount();
    expect(acc.balance).toBeGreaterThan(0);
    expect(acc.equity).toBe(acc.balance);
    expect(acc.status).toBe("ACTIVE");
  });

  it("places market order and opens position", () => {
    const initialPositions = engine.getPositions().length;
    const order = engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "BTCUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 1.5,
      price: 60000,
      takeProfit: 65000,
      stopLoss: 55000,
    });

    expect(order.status).toBe("FILLED");
    expect(order.symbolName).toBe("BTCUSD");
    expect(order.quantity).toBe(1.5);

    const positions = engine.getPositions();
    expect(positions.length).toBe(initialPositions + 1);

    const pos = positions.find((p) => p.symbolName === "BTCUSD");
    expect(pos).toBeDefined();
    expect(pos!.side).toBe("LONG");
    expect(pos!.quantity).toBe(1.5);
    expect(pos!.takeProfit).toBe(65000);
    expect(pos!.stopLoss).toBe(55000);
    expect(pos!.margin).toBeGreaterThan(0);
  });

  it("modifies an existing order", () => {
    const order = engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "ETHUSD",
      side: "BUY",
      type: "LIMIT",
      quantity: 10,
      price: 3000,
    });

    const modified = engine.modifyOrder(order.id, {
      price: 2950,
      quantity: 15,
      takeProfit: 3500,
      stopLoss: 2800,
    });

    expect(modified).toBeDefined();
    expect(modified!.price).toBe(2950);
    expect(modified!.quantity).toBe(15);
    expect(modified!.takeProfit).toBe(3500);
    expect(modified!.stopLoss).toBe(2800);
  });

  it("modifies SL and TP on an open position", () => {
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "SOLUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 50,
      price: 150,
    });

    const pos = engine.getPositions().find((p) => p.symbolName === "SOLUSD")!;
    const updated = engine.modifyPosition(pos.id, {
      takeProfit: 180,
      stopLoss: 140,
    });

    expect(updated).toBeDefined();
    expect(updated!.takeProfit).toBe(180);
    expect(updated!.stopLoss).toBe(140);
  });

  it("closes position and updates balance with realized PnL", () => {
    const startBalance = engine.getAccount().balance;
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "SOLUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 10,
      price: 100,
    });

    const pos = engine.getPositions().find((p) => p.symbolName === "SOLUSD")!;
    // Simulate price gain to 120
    engine.mark("SOLUSD", 120);

    const closeResult = engine.closePosition(pos.id);
    expect(closeResult.success).toBe(true);

    const remaining = engine.getPositions().filter((p) => p.symbolName === "SOLUSD");
    expect(remaining.length).toBe(0);

    // Balance should have increased by (120 - 100) * 10 = +$200
    const newBalance = engine.getAccount().balance;
    expect(newBalance).toBeCloseTo(startBalance + 200, 2);

    const closed = engine.getClosedPositions();
    expect(closed.length).toBeGreaterThan(0);
    expect(closed[0]!.symbolName).toBe("SOLUSD");
    expect(closed[0]!.realizedPnl).toBeCloseTo(200, 2);
  });

  it("handles stop loss triggers during price mark", () => {
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "BTCUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 1,
      price: 60000,
      stopLoss: 58000,
    });

    expect(engine.getPositions().some((p) => p.symbolName === "BTCUSD")).toBe(true);

    // Mark price down past stop loss
    engine.mark("BTCUSD", 57900);

    // Position should be auto-closed
    expect(engine.getPositions().some((p) => p.symbolName === "BTCUSD")).toBe(false);
  });

  it("computes short PnL with inverted sign and credits the balance on close", () => {
    const startBalance = engine.getAccount().balance;
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "XRPUSD",
      side: "SELL",
      type: "MARKET",
      quantity: 10,
      price: 100,
    });

    const pos = engine.getPositions().find((p) => p.symbolName === "XRPUSD")!;
    expect(pos.side).toBe("SHORT");

    engine.mark("XRPUSD", 90);
    const afterMark = engine.getPositions().find((p) => p.symbolName === "XRPUSD")!;
    expect(afterMark.unrealizedPnl).toBeCloseTo(100, 6);

    expect(engine.closePosition(pos.id).success).toBe(true);
    expect(engine.getAccount().balance).toBeCloseTo(startBalance + 100, 6);
  });

  it("auto-closes a short when take profit is hit", () => {
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "BNBUSD",
      side: "SELL",
      type: "MARKET",
      quantity: 2,
      price: 500,
      takeProfit: 480,
    });

    engine.mark("BNBUSD", 479);

    expect(engine.getPositions().some((p) => p.symbolName === "BNBUSD")).toBe(false);
    const closed = engine.getClosedPositions().find((c) => c.symbolName === "BNBUSD");
    expect(closed?.side).toBe("SHORT");
    expect(closed?.realizedPnl).toBeCloseTo(42, 6);
  });

  it("partial close keeps the remainder, scales margin, and records the partial fill", () => {
    const startBalance = engine.getAccount().balance;
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "ADAUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 10,
      price: 100,
    });

    const pos = engine.getPositions().find((p) => p.symbolName === "ADAUSD")!;
    const initialMargin = pos.margin;
    engine.mark("ADAUSD", 120);

    expect(engine.closePosition(pos.id, 4).success).toBe(true);

    const remaining = engine.getPositions().find((p) => p.symbolName === "ADAUSD")!;
    expect(remaining.quantity).toBe(6);
    expect(remaining.margin).toBeCloseTo(initialMargin * 0.6, 6);
    expect(engine.getAccount().balance).toBeCloseTo(startBalance + 80, 6);

    const partial = engine.getClosedPositions().find((c) => c.symbolName === "ADAUSD");
    expect(partial?.isPartialClose).toBe(true);
    expect(partial?.realizedPnl).toBeCloseTo(80, 6);
  });

  it("recomputes equity, used margin, and free margin after marking a position", () => {
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "ETHUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 1,
      price: 2000,
    });

    engine.mark("ETHUSD", 2100);

    const acc = engine.getAccount();
    expect(acc.equity - acc.balance).toBeCloseTo(100, 6);
    expect(acc.margin).toBeCloseTo(20, 6);
    expect(acc.freeMargin).toBeCloseTo(acc.equity - acc.margin, 6);
  });

  it("rejects closing an unknown position id and cancelling an unknown order id", () => {
    expect(engine.closePosition("does-not-exist").success).toBe(false);
    expect(engine.cancelOrder("does-not-exist").success).toBe(false);
  });

  it("rejects non-positive and non-finite close quantities without touching the position", () => {
    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "BTCUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 1,
      price: 60000,
    });
    const pos = engine.getPositions().find((p) => p.symbolName === "BTCUSD")!;

    expect(engine.closePosition(pos.id, -1).success).toBe(false);
    expect(engine.closePosition(pos.id, Number.NaN).success).toBe(false);
    expect(engine.getPositions().find((p) => p.symbolName === "BTCUSD")?.quantity).toBe(1);
  });

  it("applies contract size to margin, notional, and marked PnL", () => {
    const base = getDemoSymbol("BTCUSD")!;
    addDynamicSymbol({
      ...base,
      id: "CUSTOMUSD",
      name: "CUSTOMUSD",
      displayName: "Custom 100x",
      contractSize: 100,
    });

    engine.placeOrder({
      accountId: engine.getAccount().id,
      symbol: "CUSTOMUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 2,
      price: 100,
    });
    const pos = engine.getPositions().find((p) => p.symbolName === "CUSTOMUSD")!;
    // notional 100 * 2 * 100 = 20,000 / leverage 100 = 200 margin.
    expect(pos.margin).toBeCloseTo(200, 6);

    engine.mark("CUSTOMUSD", 101);
    const marked = engine.getPositions().find((p) => p.symbolName === "CUSTOMUSD")!;
    // (101 - 100) * 2 * 100 = 200.
    expect(marked.unrealizedPnl).toBeCloseTo(200, 6);
  });
});
