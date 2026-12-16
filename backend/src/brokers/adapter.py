"""Canonical BrokerAdapter Protocol and DTOs shared across Paper, Binance & MT5."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol


@dataclass(frozen=True, slots=True)
class AdapterQuote:
    symbol: str
    bid: float
    ask: float
    spread_points: int
    timestamp_ms: int


@dataclass(frozen=True, slots=True)
class AdapterSymbolSpec:
    symbol: str
    venue: str
    asset_class: str
    digits: int
    tick_size: float
    step_size: float
    min_lot: float
    contract_size: float
    spread_points: int
    swap_long: float
    swap_short: float
    quote_currency: str


@dataclass(frozen=True, slots=True)
class AdapterOrderRequest:
    symbol: str
    side: str
    order_type: str
    quantity: float
    price: float | None = None
    sl: float | None = None
    tp: float | None = None
    client_order_id: str = ""


class BrokerAdapter(Protocol):
    """Unified execution & market-spec interface implemented by live brokers."""

    @property
    def venue(self) -> str: ...
    def health(self) -> dict[str, Any]: ...
    def get_account_info(self) -> dict[str, Any]: ...
    def get_symbol_spec(self, symbol: str) -> AdapterSymbolSpec: ...
    def get_quote(self, symbol: str) -> AdapterQuote: ...
    def get_bars(
        self, symbol: str, interval: str = "1h", limit: int = 500
    ) -> list[dict[str, Any]]: ...
    def get_positions(self) -> list[dict[str, Any]]: ...
    def get_orders(self) -> list[dict[str, Any]]: ...
    def place_order(self, req: AdapterOrderRequest) -> dict[str, Any]: ...
    def cancel_all(self) -> dict[str, Any]: ...
