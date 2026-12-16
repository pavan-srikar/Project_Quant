"""Pydantic request schemas for Phase 7 multi-asset, corporate actions & MT5 Bridge routes."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CandleQueryBody(BaseModel):
    """POST body compatible with frontend marketdataApi.getCandlesWithMeta."""

    model_config = ConfigDict(populate_by_name=True)

    timeframe: str = "1m"
    limit: int | None = None
    from_ms: int | None = Field(default=None, alias="from")
    to_ms: int | None = Field(default=None, alias="to")
    targetTime: int | None = None
    alpacaFeed: str = "iex"


class RegisterInstrumentBody(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    displayName: str | None = None
    tickSize: float = 0.01
    market: str = "spot"
    venue: str | None = None
    assetClass: str | None = None
    timezone: str | None = None


def resolve_registration_spec(
    symbol: str,
    market: str,
    *,
    venue: str | None = None,
    asset_class: str | None = None,
    timezone: str | None = None,
) -> tuple[str, str, str, str, str, Decimal, str]:
    """Return (venue, venue_sym, asset_class, base, quote_ccy, fee_bps, tz) for register."""
    display_sym = symbol.strip().upper()
    mkt = market.strip().lower()
    if mkt in ("equities", "forex", "cfd") or venue in ("alpaca_stocks", "yahoo", "mt5"):
        ac = asset_class or mkt
        if mkt == "forex" or venue == "mt5":
            v = "mt5"
            vs = display_sym.removesuffix("=X")
            qc = vs[3:] if len(vs) == 6 else "USD"
            tz_val = timezone or "America/New_York"
        elif (
            venue == "alpaca_stocks" and "." not in display_sym and not display_sym.startswith("^")
        ):
            v, vs, qc = "alpaca_stocks", display_sym, "USD"
            tz_val = timezone or "America/New_York"
        else:
            v, vs = venue or "yahoo", display_sym
            qc = "INR" if display_sym.endswith((".NS", ".BO")) else "USD"
            tz_val = timezone or (
                "Asia/Kolkata" if display_sym.endswith((".NS", ".BO")) else "America/New_York"
            )
        base = vs[:3] if ac == "forex" and len(vs) == 6 else vs.split(".")[0]
        return v, vs, ac, base, qc, Decimal("0"), tz_val
    v = "binance_spot" if mkt == "spot" else "binance_futures"
    vs = (
        f"{display_sym}T"
        if display_sym.endswith("USD") and not display_sym.endswith("USDT")
        else display_sym
    )
    base = vs[:-4] if vs.endswith("USDT") else vs
    return v, vs, "crypto", base, "USDT", Decimal("10"), "UTC"


class AlpacaIngestRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=16)
    start: datetime
    end: datetime
    interval: str = Field(default="1d")
    feed: Literal["iex", "sip"] = "iex"
    adjustment: Literal["raw", "split", "dividend", "all"] = "split"
    has_paid_sip: bool = False
    allow_delayed_sip: bool = False
    api_key: str | None = None
    api_secret: str | None = None


class SplitInput(BaseModel):
    ex_date: date
    numerator: float = Field(..., gt=0)
    denominator: float = Field(default=1.0, gt=0)


class DividendInput(BaseModel):
    ex_date: date
    amount: float = Field(..., gt=0)


class CorporateActionsRequest(BaseModel):
    splits: list[SplitInput] = Field(default_factory=list)
    dividends: list[DividendInput] = Field(default_factory=list)


class Mt5ConnectRequest(BaseModel):
    label: str = Field(default="Windows MT5 Bridge", min_length=1, max_length=64)
    base_url: str = Field(..., min_length=8, max_length=256)
    token: str = Field(..., min_length=4, max_length=256)


class Mt5SyncSymbolRequest(BaseModel):
    credential_id: str = Field(..., min_length=1, max_length=64)
    symbol: str = Field(..., min_length=2, max_length=32)
    interval: str = Field(default="1h")
    count: int = Field(default=500, ge=1, le=50_000)


class Mt5PlaceOrderRequest(BaseModel):
    credential_id: str = Field(..., min_length=1, max_length=64)
    account_id: str = Field(default="00000000-0000-0000-0000-000000000001")
    symbol: str = Field(..., min_length=2, max_length=32)
    side: Literal["BUY", "SELL"]
    quantity: float = Field(..., gt=0)
    order_type: str = Field(default="MARKET")
    price: float | None = Field(default=None, gt=0)
    sl: float | None = Field(default=None, gt=0)
    tp: float | None = Field(default=None, gt=0)
    client_order_id: str | None = None
    script_id: str | None = None


class Mt5KillAllRequest(BaseModel):
    credential_id: str | None = None
    account_id: str = Field(default="00000000-0000-0000-0000-000000000001")
