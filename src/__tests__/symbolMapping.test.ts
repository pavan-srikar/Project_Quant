import { describe, expect, it } from "vitest";
import {
  createSymbolDefinition,
  inferMarket,
  mapFuturesTickers,
  mapSpotTickers,
  symbolToBinancePair,
  type RawTickerRow,
} from "../services/market-data/binance/symbolMapping.ts";

function raw(symbol: string, price = "1.5", change = "2.5", volume = "100000"): RawTickerRow {
  return { symbol, lastPrice: price, priceChangePercent: change, quoteVolume: volume };
}

describe("market inference & pair mapping", () => {
  it("treats USDT pair names as futures and USD aliases as spot", () => {
    expect(inferMarket("BTCUSD")).toBe("spot");
    expect(inferMarket("AGTUSDT")).toBe("futures");
    expect(inferMarket("btcusdt")).toBe("futures");
  });

  it("maps app symbols to Binance pairs without double-suffixing", () => {
    expect(symbolToBinancePair("BTCUSD")).toBe("BTCUSDT");
    expect(symbolToBinancePair("AGTUSDT")).toBe("AGTUSDT");
    expect(symbolToBinancePair("DOGE")).toBe("DOGEUSDT");
  });

  it("creates a symbol definition with the requested market", () => {
    expect(createSymbolDefinition("AGTUSDT", "Alaya", 0.0001, "futures")).toMatchObject({
      name: "AGTUSDT",
      market: "futures",
      category: "CRYPTO",
      tickSize: 0.0001,
    });
    expect(createSymbolDefinition("BTCUSD", "Bitcoin").market).toBe("spot");
  });
});

describe("ticker row mapping", () => {
  it("maps spot USDT pairs to USD aliases and drops leveraged tokens", () => {
    const rows = mapSpotTickers([
      raw("BTCUSDT", "60000", "1.2", "900"),
      raw("ETHUSDT", "3000"),
      raw("BTCUPUSDT"),
      raw("ETHDOWNUSDT"),
      raw("BTCUSDC"),
    ]);

    expect(rows.map((r) => r.symbol)).toEqual(["BTCUSD", "ETHUSD"]);
    expect(rows.every((r) => r.market === "spot")).toBe(true);
    expect(rows[0]).toMatchObject({ binancePair: "BTCUSDT", baseAsset: "BTC", displayName: "Bitcoin" });
  });

  it("keeps full pair names for futures and excludes dated delivery contracts", () => {
    const rows = mapFuturesTickers([
      raw("AGTUSDT", "0.0387", "-1.5", "2734"),
      raw("BTCUSDT_250926"),
      raw("ETHUSDC"),
    ]);

    expect(rows.map((r) => r.symbol)).toEqual(["AGTUSDT"]);
    expect(rows[0]).toMatchObject({
      binancePair: "AGTUSDT",
      baseAsset: "AGT",
      market: "futures",
      change24h: -1.5,
      volume24h: 2734,
    });
  });

  it("derives tick size from the price magnitude", () => {
    expect(mapFuturesTickers([raw("AGTUSDT", "0.0387")])[0]!.tickSize).toBe(0.0001);
    expect(mapSpotTickers([raw("BTCUSDT", "60000")])[0]!.tickSize).toBe(0.01);
  });
});
