"""Strategy base class and OrderIntent contract for causal event-driven strategies."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from quant_sdk.context import BarContext


@dataclass(frozen=True)
class OrderIntent:
    """Order signal emitted by Strategy.on_bar(ctx) on closed bar t for t+1 open execution."""

    side: Literal["BUY", "SELL"]
    qty: Decimal | None = None
    pct_cash: Decimal | None = None
    pct_position: Decimal | None = None
    sl_price: Decimal | None = None
    tp_price: Decimal | None = None


class Strategy(ABC):
    """Base class for bar-by-bar strategies evaluated strictly on closed bar t."""

    lookback_window: int = 2048

    @abstractmethod
    def on_bar(self, ctx: BarContext) -> list[OrderIntent] | OrderIntent | None:
        """Evaluate closed bar t and emit zero or more OrderIntents for t+1 open."""
