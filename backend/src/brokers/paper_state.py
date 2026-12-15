"""Account/ledger state reconstruction and DTO mappers for PaperBroker."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from quant_engine.data import VENUE_BINANCE_SPOT
from quant_engine.db.models import AccountRow, Instrument, OrderRow, PositionRow
from quant_engine.execution import FillRecord, InstrumentSpec, LedgerState, PositionState

DEFAULT_PAPER_ACCOUNT_ID = "00000000-0000-0000-0000-000000000001"
DEFAULT_INITIAL_CASH = Decimal("10000.00000000")


class PaperOrderRejectedError(ValueError):
    """Raised when FillCore or Spot v1 rules reject a paper order."""


def instrument_to_spec(inst: Instrument) -> InstrumentSpec:
    """Convert ORM Instrument row into pure FillCore InstrumentSpec."""
    return InstrumentSpec(
        venue=inst.venue,
        venue_symbol=inst.venue_symbol,
        tick_size=inst.tick_size,
        step_size=inst.step_size,
        min_notional=inst.min_notional,
        taker_fee_bps=inst.taker_fee_bps,
        slippage_bps=Decimal("1"),
    )


def ensure_default_account(
    session: Session, account_id: str = DEFAULT_PAPER_ACCOUNT_ID
) -> AccountRow:
    """Return existing paper account or create the default Spot USDT paper account."""
    acct = session.get(AccountRow, account_id)
    if acct is not None:
        return acct
    acct = AccountRow(
        id=account_id,
        label="Spot Paper (FillCore)",
        venue=VENUE_BINANCE_SPOT,
        quote_currency="USDT",
        initial_cash=DEFAULT_INITIAL_CASH,
        cash=DEFAULT_INITIAL_CASH,
        status="ACTIVE",
    )
    session.add(acct)
    session.flush()
    return acct


def load_ledger_state(session: Session, account_id: str = DEFAULT_PAPER_ACCOUNT_ID) -> LedgerState:
    """Reconstruct FillCore LedgerState from persisted Postgres account & positions."""
    acct = ensure_default_account(session, account_id)
    rows = session.execute(
        select(PositionRow, Instrument)
        .join(Instrument, PositionRow.instrument_id == Instrument.id)
        .where(PositionRow.account_id == account_id)
    ).all()

    positions: dict[str, PositionState] = {}
    for pos_row, inst in rows:
        positions[inst.venue_symbol] = PositionState(
            venue_symbol=inst.venue_symbol,
            qty=pos_row.qty,
            avg_entry=pos_row.avg_entry,
            sl_price=pos_row.sl_price,
            tp_price=pos_row.tp_price,
            opened_at=pos_row.opened_at,
        )

    return LedgerState(
        cash=acct.cash,
        initial_cash=acct.initial_cash,
        positions=positions,
    )


def position_entity(pos: PositionRow, inst: Instrument, mark_price: float) -> dict[str, Any]:
    """Serialize PositionRow for WS PositionOpened/PositionUpdated payloads."""
    unrealized = (mark_price - float(pos.avg_entry)) * float(pos.qty)
    return {
        "id": pos.id,
        "accountId": pos.account_id,
        "symbolName": inst.display_symbol,
        "side": "LONG",
        "quantity": float(pos.qty),
        "entryPrice": float(pos.avg_entry),
        "currentPrice": mark_price,
        "unrealizedPnl": unrealized,
        "margin": 0,
        "contractSize": 1,
        "openedAt": pos.opened_at.isoformat(),
        "takeProfit": float(pos.tp_price) if pos.tp_price is not None else None,
        "stopLoss": float(pos.sl_price) if pos.sl_price is not None else None,
    }


def order_entity(order: OrderRow, inst: Instrument) -> dict[str, Any]:
    """Serialize OrderRow for WS OrderFilled payloads."""
    return {
        "id": order.id,
        "accountId": order.account_id,
        "symbolName": inst.display_symbol,
        "side": order.side,
        "type": order.order_type,
        "quantity": float(order.qty),
        "price": float(order.price) if order.price is not None else None,
        "stopPrice": None,
        "takeProfit": float(order.tp_price) if order.tp_price is not None else None,
        "stopLoss": float(order.sl_price) if order.sl_price is not None else None,
        "status": order.status,
        "filledQuantity": float(order.filled_qty),
        "avgFillPrice": float(order.avg_fill_price) if order.avg_fill_price is not None else None,
        "comment": None,
        "createdAt": order.created_at.isoformat(),
        "updatedAt": order.updated_at.isoformat(),
    }


def normalize_utc(ts: datetime) -> datetime:
    """Ensure timezone-aware UTC datetime."""
    from datetime import UTC

    return ts.astimezone(UTC) if ts.tzinfo else ts.replace(tzinfo=UTC)


def sync_position_and_ws_events(
    session: Session,
    *,
    account_id: str,
    inst: Instrument,
    fill: FillRecord,
    new_pos_state: PositionState | None,
    now: datetime,
) -> list[dict[str, Any]]:
    """Sync Postgres PositionRow against FillCore PositionState and emit WS payloads."""
    existing_pos = session.execute(
        select(PositionRow).where(
            PositionRow.account_id == account_id,
            PositionRow.instrument_id == inst.id,
        )
    ).scalar_one_or_none()
    if new_pos_state is None:
        if existing_pos is None:
            return []
        pos_id = existing_pos.id
        session.delete(existing_pos)
        return [
            {
                "channel": "positions",
                "eventType": "PositionClosed",
                "accountId": account_id,
                "positionId": pos_id,
            }
        ]
    if existing_pos is None:
        pos_id = str(uuid.uuid4())
        created = PositionRow(
            id=pos_id,
            account_id=account_id,
            instrument_id=inst.id,
            side="LONG",
            qty=new_pos_state.qty,
            avg_entry=new_pos_state.avg_entry,
            sl_price=new_pos_state.sl_price,
            tp_price=new_pos_state.tp_price,
            opened_at=now,
            updated_at=now,
        )
        session.add(created)
        return [
            {
                "channel": "positions",
                "eventType": "PositionOpened",
                "accountId": account_id,
                "positionId": pos_id,
                "_entity": position_entity(created, inst, float(fill.fill_price)),
            }
        ]
    existing_pos.qty = new_pos_state.qty
    existing_pos.avg_entry = new_pos_state.avg_entry
    existing_pos.sl_price = new_pos_state.sl_price
    existing_pos.tp_price = new_pos_state.tp_price
    existing_pos.updated_at = now
    return [
        {
            "channel": "positions",
            "eventType": "PositionUpdated",
            "accountId": account_id,
            "positionId": existing_pos.id,
            "quantity": float(existing_pos.qty),
            "averagePrice": float(existing_pos.avg_entry),
            "unrealizedPnl": (float(fill.fill_price) - float(existing_pos.avg_entry))
            * float(existing_pos.qty),
        }
    ]
