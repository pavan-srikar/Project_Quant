"""USDⓈ-M Futures data types and exceptions."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal


class FuturesDataMissingError(ValueError):
    """Raised when required Futures funding, mark/premium, or margin bracket data is missing."""


@dataclass(frozen=True)
class MarginBracket:
    """Single USDⓈ-M maintenance margin tier."""

    bracket: int
    initial_leverage: int
    notional_floor: Decimal
    notional_cap: Decimal
    maint_margin_ratio: Decimal
    cum: Decimal
