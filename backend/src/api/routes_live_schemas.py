"""Pydantic request schemas for Phase 6 live Binance, Risk Guard, and USDⓈ-M Futures routes."""

from __future__ import annotations

from decimal import Decimal

from pydantic import BaseModel, Field

DEFAULT_PAPER_ACCOUNT_ID = "00000000-0000-0000-0000-000000000001"


class RiskConfigUpdateRequest(BaseModel):
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID
    max_order_notional: Decimal = Field(default=Decimal("10000"), gt=Decimal("0"))
    max_position_notional: Decimal = Field(default=Decimal("25000"), gt=Decimal("0"))
    daily_drawdown_limit_pct: Decimal = Field(default=Decimal("5.0"), ge=Decimal("0"))
    symbol_whitelist: list[str] = Field(default_factory=list)
    kill_switch_active: bool = False
    allow_custom_scripts_live: bool = False


class StoreCredentialRequest(BaseModel):
    venue: str = Field(default="binance_spot", pattern="^(binance_spot|binance_futures)$")
    label: str = Field(default="Binance Testnet", max_length=128)
    api_key: str = Field(..., min_length=4, max_length=256)
    api_secret: str = Field(..., min_length=4, max_length=256)


class PlaceLiveOrderRequest(BaseModel):
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID
    credential_id: str = Field(..., min_length=1, max_length=64)
    symbol: str = Field(..., min_length=1, max_length=32)
    side: str = Field(..., pattern="^(BUY|SELL)$")
    qty: Decimal = Field(..., gt=Decimal("0"))
    reference_price: Decimal = Field(..., gt=Decimal("0"))
    order_type: str = Field(default="MARKET")
    client_order_id: str | None = Field(default=None, max_length=64)
    script_id: str | None = Field(default=None, max_length=64)
    testnet: bool = True


class ReconcileRequest(BaseModel):
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID
    credential_id: str = Field(..., min_length=1, max_length=64)
    testnet: bool = True


class KillAllRequest(BaseModel):
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID
    credential_id: str | None = Field(default=None, max_length=64)
    symbols: list[str] = Field(default_factory=list)
    testnet: bool = True


class FuturesIngestRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    interval: str = Field(default="1h")
