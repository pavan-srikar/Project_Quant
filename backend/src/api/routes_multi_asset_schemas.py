"""Pydantic request schemas for Phase 7 multi-asset, corporate actions & MT5 Bridge routes."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field


class AlpacaIngestRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=16)
    start: datetime
    end: datetime
    interval: str = Field(default="1d")
    feed: Literal["iex", "sip"] = "iex"
    adjustment: Literal["raw", "split", "dividend", "all"] = "split"
    has_paid_sip: bool = False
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
