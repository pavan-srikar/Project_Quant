import type { Symbol as TradingSymbol } from "../../schemas.ts";

export type Market = "spot" | "futures";
export type AnyMarket = Market | "equities" | "forex" | "cfd";

export interface BinanceSearchResult {
  symbol: string; // e.g. "DOGEUSD" (spot), "AGTUSDT" (futures), "RELIANCE.NS", "EURUSD"
  binancePair: string; // e.g. "DOGEUSDT"
  baseAsset: string; // e.g. "DOGE"
  displayName: string; // e.g. "Dogecoin"
  price: number;
  change24h: number;
  volume24h: number;
  tickSize: number;
  category?: string; // instrument class; Binance-sourced rows default to CRYPTO
  market?: AnyMarket; // defaults to "spot" for legacy rows
  venue?: string;
  exchange?: string;
}

export interface RawTickerRow {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  quoteVolume: string;
}

// Popular crypto names map for friendly display
export const CRYPTO_NAMES: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  BNB: "BNB",
  XRP: "XRP",
  ADA: "Cardano",
  DOGE: "Dogecoin",
  AVAX: "Avalanche",
  LINK: "Chainlink",
  DOT: "Polkadot",
  MATIC: "Polygon",
  NEAR: "NEAR Protocol",
  SUI: "Sui",
  APT: "Aptos",
  PEPE: "Pepe",
  SHIB: "Shiba Inu",
  UNI: "Uniswap",
  LTC: "Litecoin",
  ATOM: "Cosmos",
  XLM: "Stellar",
  FIL: "Filecoin",
  INJ: "Injective",
  RENDER: "Render",
  FET: "Artificial Superintelligence Alliance",
  ICP: "Internet Computer",
  ARB: "Arbitrum",
  OP: "Optimism",
  TIA: "Celestia",
  SEI: "Sei",
  KAS: "Kaspa",
  STX: "Stacks",
  FTM: "Fantom",
  AAVE: "Aave",
  ALGO: "Algorand",
  RUNE: "THORChain",
  WIF: "dogwifhat",
  BONK: "Bonk",
  FLOKI: "Floki",
};

/** Futures symbols keep the raw USDT pair name; spot symbols use the app's USD alias. */
export function inferMarket(symbol: string): Market {
  return symbol.replace(/[^A-Z0-9]/gi, "").toUpperCase().endsWith("USDT") ? "futures" : "spot";
}

export function symbolToBinancePair(symbol: string): string {
  const clean = symbol.replace(/[^A-Z0-9]/gi, "").toUpperCase();
  if (clean.endsWith("USDT")) return clean;
  if (clean.endsWith("USD")) return `${clean}T`;
  return `${clean}USDT`;
}

export function binancePairToSymbol(binancePair: string): string {
  return binancePair.replace(/USDT$/, "USD");
}

export function createSymbolDefinition(
  name: string,
  displayName: string,
  tickSize = 0.01,
  market: AnyMarket = "spot",
  venue?: string,
): TradingSymbol {
  const cat =
    market === "equities"
      ? "EQUITIES"
      : market === "forex"
        ? "FOREX"
        : market === "cfd"
          ? "FUTURES"
          : "CRYPTO";
  return {
    id: name,
    name,
    displayName,
    category: cat,
    market: market === "futures" ? "futures" : market === "spot" ? "spot" : market,
    venue,
    contractSize: 1,
    tickSize,
    tickValue: tickSize,
    marginPercent: market === "spot" || market === "equities" ? 100 : 1,
    maxLeverage: market === "spot" || market === "equities" ? 1 : 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
  };
}

function tickSizeFor(price: number): number {
  if (price < 0.001) return 0.00000001;
  if (price < 0.1) return 0.0001;
  if (price < 10) return 0.001;
  return 0.01;
}

function searchRow(
  raw: RawTickerRow,
  symbol: string,
  baseAsset: string,
  market: Market,
): BinanceSearchResult {
  const price = parseFloat(raw.lastPrice) || 0;
  return {
    symbol,
    binancePair: raw.symbol,
    baseAsset,
    displayName: CRYPTO_NAMES[baseAsset] ?? baseAsset,
    price,
    change24h: parseFloat(raw.priceChangePercent) || 0,
    volume24h: parseFloat(raw.quoteVolume) || 0,
    tickSize: tickSizeFor(price),
    category: "CRYPTO",
    market,
  };
}

/** Spot USDT pairs -> app aliases (BTCUSDT becomes BTCUSD), market "spot". */
export function mapSpotTickers(rows: RawTickerRow[]): BinanceSearchResult[] {
  return rows
    .filter(
      (item) =>
        item.symbol.endsWith("USDT") &&
        !/(?:UP|DOWN)USDT$/.test(item.symbol) &&
        parseFloat(item.lastPrice) > 0 &&
        parseFloat(item.quoteVolume) > 0,
    )
    .map((item) => {
      const baseAsset = item.symbol.slice(0, -4);
      return searchRow(item, `${baseAsset}USD`, baseAsset, "spot");
    });
}

/** USDⓈ-M perpetuals keep the full pair name (AGTUSDT stays AGTUSDT), market "futures". */
export function mapFuturesTickers(rows: RawTickerRow[]): BinanceSearchResult[] {
  return rows
    .filter(
      (item) =>
        item.symbol.endsWith("USDT") &&
        !item.symbol.includes("_") &&
        parseFloat(item.lastPrice) > 0 &&
        parseFloat(item.quoteVolume) > 0,
    )
    .map((item) => {
      const baseAsset = item.symbol.slice(0, -4);
      return searchRow(item, item.symbol, baseAsset, "futures");
    });
}

/**
 * 24h change index. Exact symbols always win; the exchange pair and base asset
 * are spot-only aliases. A dual-listed pair shares strings (spot BTCUSD has pair
 * BTCUSDT, which is also the futures BTCUSDT symbol), so aliases must never
 * overwrite another row's exact symbol.
 */
export function buildChangeIndex(tickers: BinanceSearchResult[]): Record<string, number> {
  const index: Record<string, number> = {};
  const exact = new Set(tickers.map((t) => t.symbol));
  for (const t of tickers) index[t.symbol] = t.change24h;
  for (const t of tickers) {
    if ((t.market ?? "spot") !== "spot") continue;
    for (const alias of [t.binancePair, t.baseAsset]) {
      if (!exact.has(alias)) index[alias] = t.change24h;
    }
  }
  return index;
}
