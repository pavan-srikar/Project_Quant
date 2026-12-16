import type { Symbol } from "../schemas.ts";

export interface BackendInstrumentDto {
  id: string;
  display_symbol: string;
  venue: string;
  venue_symbol: string;
  asset_class: string;
  base_asset: string;
  quote_asset: string;
  tick_size: number;
  step_size: number;
  min_notional: number;
  taker_fee_bps: number;
  timezone?: string;
  is_active: boolean;
  extra_json?: Record<string, unknown>;
}

/** Map snake_case /api/instruments DTO to frontend Symbol preserving display name (e.g. BTCUSD). */
export function mapInstrumentToSymbol(dto: BackendInstrumentDto): Symbol {
  const extra = dto.extra_json ?? {};
  const ac = (dto.asset_class || "crypto").toLowerCase();
  const category =
    ac === "equities"
      ? "EQUITIES"
      : ac === "forex"
        ? "FOREX"
        : ac === "cfd"
          ? "FUTURES"
          : "CRYPTO";
  const market =
    ac === "equities"
      ? "equities"
      : ac === "forex"
        ? "forex"
        : ac === "cfd"
          ? "cfd"
          : extra.market === "futures"
            ? "futures"
            : "spot";
  const displayName =
    typeof extra.displayName === "string" ? extra.displayName : dto.display_symbol;
  const isEq = ac === "equities";
  const isIn = dto.venue_symbol.endsWith(".NS") || dto.venue_symbol.endsWith(".BO");

  return {
    id: dto.id,
    name: dto.display_symbol,
    displayName,
    category,
    market,
    contractSize: typeof extra.contract_size === "number" ? extra.contract_size : 1,
    tickSize: dto.tick_size,
    tickValue: dto.tick_size,
    stepSize: dto.step_size,
    minNotional: dto.min_notional,
    venue: dto.venue,
    instrumentId: dto.id,
    marginPercent: 100,
    maxLeverage: 1,
    commission: dto.taker_fee_bps / 10_000,
    swapLong: typeof extra.swap_long === "number" ? extra.swap_long : 0,
    swapShort: typeof extra.swap_short === "number" ? extra.swap_short : 0,
    tradingHoursStart: isEq ? (isIn ? "09:15" : "09:30") : null,
    tradingHoursEnd: isEq ? (isIn ? "15:30" : "16:00") : null,
    sessionTimezone: dto.timezone ?? (isIn ? "Asia/Kolkata" : isEq ? "America/New_York" : "UTC"),
    isActive: dto.is_active,
  };
}
