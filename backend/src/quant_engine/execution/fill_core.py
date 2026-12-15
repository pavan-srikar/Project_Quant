"""Pure Decimal event-driven FillCore (spot_long_only v1)."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from quant_engine.execution.filters import (
    BPS_DENOMINATOR,
    max_affordable_qty,
    quantize_fill_price,
    quantize_quote,
    quantize_step_down,
)
from quant_engine.execution.types import (
    ExecutionEvent,
    FillOutcome,
    FillRecord,
    InstrumentSpec,
    LedgerEntry,
    LedgerState,
    PositionState,
)


def apply_execution_event(
    state: LedgerState, event: ExecutionEvent, instrument: InstrumentSpec
) -> FillOutcome:
    """Pure transition: (LedgerState, ExecutionEvent) -> FillOutcome.

    Never branches on backtest vs paper. Enforces Spot long-only constraints,
    step_size ROUND_DOWN, tick_size rounding, MIN_NOTIONAL, and non-negative cash.
    """
    if event.venue_symbol != instrument.venue_symbol:
        return FillOutcome(
            state=state,
            rejected_reason=(
                f"Instrument mismatch: event={event.venue_symbol}, spec={instrument.venue_symbol}"
            ),
        )
    if event.price <= Decimal("0"):
        return FillOutcome(state=state, rejected_reason="Execution price must be positive")

    fill_price = quantize_fill_price(event.price, event.side, instrument)
    if fill_price <= Decimal("0"):
        return FillOutcome(state=state, rejected_reason="Fill price quantized to <= 0")

    if event.side == "BUY":
        return _apply_buy(state, event, instrument, fill_price)
    return _apply_sell(state, event, instrument, fill_price)


def _apply_buy(
    state: LedgerState,
    event: ExecutionEvent,
    instrument: InstrumentSpec,
    fill_price: Decimal,
) -> FillOutcome:
    if event.qty is not None:
        qty = quantize_step_down(event.qty, instrument.step_size)
    elif event.pct_cash is not None:
        qty = max_affordable_qty(state.cash, fill_price, instrument, pct_cash=event.pct_cash)
    else:
        return FillOutcome(state=state, rejected_reason="BUY requires qty or pct_cash")

    if qty <= Decimal("0"):
        return FillOutcome(state=state, rejected_reason="BUY quantity rounded to 0")

    notional = quantize_quote(fill_price * qty, instrument.quote_precision)
    if notional < instrument.min_notional:
        return FillOutcome(
            state=state,
            rejected_reason=f"Below MIN_NOTIONAL ({notional} < {instrument.min_notional})",
        )

    fee = quantize_quote(
        notional * (instrument.taker_fee_bps / BPS_DENOMINATOR),
        instrument.quote_precision,
    )
    total_debit = notional + fee
    if total_debit > state.cash:
        return FillOutcome(
            state=state,
            rejected_reason=f"Insufficient cash ({state.cash} < {total_debit})",
        )

    cash_after_notional = quantize_quote(state.cash - notional, instrument.quote_precision)
    cash_after = quantize_quote(cash_after_notional - fee, instrument.quote_precision)

    existing = state.positions.get(event.venue_symbol)
    opened_at: datetime | None
    if existing is None:
        new_qty = qty
        new_avg = fill_price
        sl_price = event.sl_price
        tp_price = event.tp_price
        opened_at = event.time
    else:
        new_qty = existing.qty + qty
        new_avg = ((existing.qty * existing.avg_entry) + (qty * fill_price)) / new_qty
        sl_price = event.sl_price if event.sl_price is not None else existing.sl_price
        tp_price = event.tp_price if event.tp_price is not None else existing.tp_price
        opened_at = existing.opened_at

    new_pos = PositionState(
        venue_symbol=event.venue_symbol,
        qty=new_qty,
        avg_entry=new_avg,
        sl_price=sl_price,
        tp_price=tp_price,
        opened_at=opened_at,
    )
    new_positions = dict(state.positions)
    new_positions[event.venue_symbol] = new_pos

    fill_id = len(state.fills) + 1
    fill = FillRecord(
        fill_id=fill_id,
        venue_symbol=event.venue_symbol,
        side="BUY",
        source=event.source,
        time=event.time,
        raw_price=event.price,
        fill_price=fill_price,
        qty=qty,
        notional=notional,
        fee=fee,
        realized_pnl=Decimal("0"),
        position_qty_after=new_qty,
        avg_entry_after=new_avg,
        cash_after=cash_after,
    )
    base_entry_id = len(state.ledger)
    entries = (
        LedgerEntry(
            entry_id=base_entry_id + 1,
            time=event.time,
            kind="fill_buy",
            amount=-notional,
            cash_after=cash_after_notional,
            fill_id=fill_id,
        ),
        LedgerEntry(
            entry_id=base_entry_id + 2,
            time=event.time,
            kind="fee",
            amount=-fee,
            cash_after=cash_after,
            fill_id=fill_id,
        ),
    )
    next_state = LedgerState(
        cash=cash_after,
        initial_cash=state.initial_cash,
        positions=new_positions,
        fills=state.fills + (fill,),
        ledger=state.ledger + entries,
        realized_pnl=state.realized_pnl,
        total_fees=state.total_fees + fee,
    )
    return FillOutcome(state=next_state, fill=fill)


def _apply_sell(
    state: LedgerState,
    event: ExecutionEvent,
    instrument: InstrumentSpec,
    fill_price: Decimal,
) -> FillOutcome:
    existing = state.positions.get(event.venue_symbol)
    if existing is None or existing.qty <= Decimal("0"):
        return FillOutcome(state=state, rejected_reason="Shorting disabled in spot_long_only")

    if event.qty is not None:
        qty = quantize_step_down(event.qty, instrument.step_size)
    elif event.pct_position is not None:
        qty = quantize_step_down(existing.qty * event.pct_position, instrument.step_size)
    else:
        qty = existing.qty

    if qty <= Decimal("0"):
        return FillOutcome(state=state, rejected_reason="SELL quantity rounded to 0")
    if qty > existing.qty:
        return FillOutcome(
            state=state,
            rejected_reason=f"Cannot sell more than open position ({qty} > {existing.qty})",
        )

    notional = quantize_quote(fill_price * qty, instrument.quote_precision)
    if notional < instrument.min_notional:
        return FillOutcome(
            state=state,
            rejected_reason=f"Below MIN_NOTIONAL ({notional} < {instrument.min_notional})",
        )

    fee = quantize_quote(
        notional * (instrument.taker_fee_bps / BPS_DENOMINATOR),
        instrument.quote_precision,
    )
    realized_pnl = quantize_quote(
        (fill_price - existing.avg_entry) * qty, instrument.quote_precision
    )

    cash_after_proceeds = quantize_quote(state.cash + notional, instrument.quote_precision)
    cash_after = quantize_quote(cash_after_proceeds - fee, instrument.quote_precision)

    remaining_qty = existing.qty - qty
    new_positions = dict(state.positions)
    if remaining_qty <= Decimal("0"):
        new_positions.pop(event.venue_symbol, None)
        avg_after: Decimal | None = None
    else:
        # Partial close contract: avg_entry fixed; remaining SL/TP unchanged
        new_positions[event.venue_symbol] = PositionState(
            venue_symbol=existing.venue_symbol,
            qty=remaining_qty,
            avg_entry=existing.avg_entry,
            sl_price=existing.sl_price,
            tp_price=existing.tp_price,
            opened_at=existing.opened_at,
        )
        avg_after = existing.avg_entry

    fill_id = len(state.fills) + 1
    fill = FillRecord(
        fill_id=fill_id,
        venue_symbol=event.venue_symbol,
        side="SELL",
        source=event.source,
        time=event.time,
        raw_price=event.price,
        fill_price=fill_price,
        qty=qty,
        notional=notional,
        fee=fee,
        realized_pnl=realized_pnl,
        position_qty_after=remaining_qty,
        avg_entry_after=avg_after,
        cash_after=cash_after,
    )
    base_entry_id = len(state.ledger)
    entries = (
        LedgerEntry(
            entry_id=base_entry_id + 1,
            time=event.time,
            kind="fill_sell",
            amount=notional,
            cash_after=cash_after_proceeds,
            fill_id=fill_id,
        ),
        LedgerEntry(
            entry_id=base_entry_id + 2,
            time=event.time,
            kind="fee",
            amount=-fee,
            cash_after=cash_after,
            fill_id=fill_id,
        ),
    )
    next_state = LedgerState(
        cash=cash_after,
        initial_cash=state.initial_cash,
        positions=new_positions,
        fills=state.fills + (fill,),
        ledger=state.ledger + entries,
        realized_pnl=state.realized_pnl + realized_pnl,
        total_fees=state.total_fees + fee,
    )
    return FillOutcome(state=next_state, fill=fill)
