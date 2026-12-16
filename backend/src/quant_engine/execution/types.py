"""Immutable Decimal-only types for FillCore, positions, fills, and ledger accounting."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Literal

OrderSide = Literal["BUY", "SELL"]
ExecutionSource = Literal[
    "bar_open",
    "sl_hit",
    "tp_hit",
    "sl_gap",
    "tp_gap",
    "liquidation",
    "live_tick",
    "manual_market",
]


@dataclass(frozen=True)
class InstrumentSpec:
    """Exchange filters and v1 fixed cost parameters for a single Spot instrument."""

    venue: str
    venue_symbol: str
    tick_size: Decimal
    step_size: Decimal
    min_notional: Decimal
    taker_fee_bps: Decimal = Decimal("10")
    slippage_bps: Decimal = Decimal("1")
    quote_precision: Decimal = Decimal("0.00000001")


@dataclass(frozen=True)
class ExecutionEvent:
    """Canonical execution trigger consumed identically by Backtest and PaperBroker."""

    venue_symbol: str
    side: OrderSide
    price: Decimal
    time: datetime
    source: ExecutionSource
    qty: Decimal | None = None
    pct_cash: Decimal | None = None
    pct_position: Decimal | None = None
    sl_price: Decimal | None = None
    tp_price: Decimal | None = None
    client_order_id: str | None = None


@dataclass(frozen=True)
class PositionState:
    """Open Spot long-only position state."""

    venue_symbol: str
    qty: Decimal
    avg_entry: Decimal
    sl_price: Decimal | None = None
    tp_price: Decimal | None = None
    opened_at: datetime | None = None


@dataclass(frozen=True)
class FillRecord:
    """Immutable record of an executed fill."""

    fill_id: int
    venue_symbol: str
    side: OrderSide
    source: ExecutionSource
    time: datetime
    raw_price: Decimal
    fill_price: Decimal
    qty: Decimal
    notional: Decimal
    fee: Decimal
    realized_pnl: Decimal
    position_qty_after: Decimal
    avg_entry_after: Decimal | None
    cash_after: Decimal


@dataclass(frozen=True)
class LedgerEntry:
    """Double-entry style cash movement entry."""

    entry_id: int
    time: datetime
    kind: Literal["fill_buy", "fill_sell", "fee"]
    amount: Decimal
    cash_after: Decimal
    fill_id: int


@dataclass(frozen=True)
class LedgerState:
    """Complete deterministic portfolio state updated purely by FillCore."""

    cash: Decimal
    initial_cash: Decimal
    positions: dict[str, PositionState] = field(default_factory=dict)
    fills: tuple[FillRecord, ...] = ()
    ledger: tuple[LedgerEntry, ...] = ()
    realized_pnl: Decimal = Decimal("0")
    total_fees: Decimal = Decimal("0")

    def mark_equity(self, prices: dict[str, Decimal]) -> Decimal:
        """Compute total account equity in quote USDT at given mark prices."""
        pos_value = sum(
            (pos.qty * prices.get(sym, pos.avg_entry) for sym, pos in self.positions.items()),
            start=Decimal("0"),
        )
        return self.cash + pos_value


@dataclass(frozen=True)
class FillOutcome:
    """Pure result of applying an ExecutionEvent to a LedgerState."""

    state: LedgerState
    fill: FillRecord | None = None
    rejected_reason: str | None = None
