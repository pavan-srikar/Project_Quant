import { describe, expect, it } from "vitest";
import {
  buildChangeIndex,
  type BinanceSearchResult,
} from "../services/market-data/binance/symbolMapping.ts";

function row(
  symbol: string,
  binancePair: string,
  baseAsset: string,
  change24h: number,
  market?: "spot" | "futures",
): BinanceSearchResult {
  return {
    symbol,
    binancePair,
    baseAsset,
    displayName: baseAsset,
    price: 1,
    change24h,
    volume24h: 1,
    tickSize: 0.01,
    market,
  };
}

const spotBtc = row("BTCUSD", "BTCUSDT", "BTC", 1.2, "spot");
const perpBtc = row("BTCUSDT", "BTCUSDT", "BTC", 9.9, "futures");

describe("buildChangeIndex (cross-venue 24h change)", () => {
  it("keeps exact futures symbols even when a spot pair alias shares the string", () => {
    for (const order of [
      [spotBtc, perpBtc],
      [perpBtc, spotBtc],
    ]) {
      const index = buildChangeIndex(order);
      expect(index.BTCUSD).toBe(1.2);
      expect(index.BTCUSDT).toBe(9.9);
      expect(index.BTC).toBe(1.2);
    }
  });

  it("treats rows without a market as spot aliases", () => {
    const legacy = row("ETHUSD", "ETHUSDT", "ETH", 3.4);
    const index = buildChangeIndex([legacy]);
    expect(index.ETHUSD).toBe(3.4);
    expect(index.ETHUSDT).toBe(3.4);
    expect(index.ETH).toBe(3.4);
  });

  it("does not invent aliases for futures rows", () => {
    const index = buildChangeIndex([perpBtc]);
    expect(index.BTCUSDT).toBe(9.9);
    expect(index.BTC).toBeUndefined();
  });
});
