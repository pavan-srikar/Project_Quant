"""Postgres-backed PaperBroker wrapping Phase 2's pure FillCore (spot_long_only v1)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from brokers.paper_state import (
    DEFAULT_INITIAL_CASH,
    DEFAULT_PAPER_ACCOUNT_ID,
    PaperOrderRejectedError,
    ensure_default_account,
    instrument_to_spec,
    load_ledger_state,
    normalize_utc,
    order_entity,
    sync_position_and_ws_events,
)
from quant_engine.db.models import (
    FillRow,
    Instrument,
    LedgerEntryRow,
    OrderRow,
    PositionRow,
)
from quant_engine.execution import (
    ExecutionEvent,
    FillRecord,
    OrderSide,
    apply_execution_event,
)

__all__ = [
    "DEFAULT_INITIAL_CASH",
    "DEFAULT_PAPER_ACCOUNT_ID",
    "PaperBroker",
    "PaperOrderRejectedError",
    "ensure_default_account",
    "instrument_to_spec",
    "load_ledger_state",
]


class PaperBroker:
    """Event-driven Spot long-only PaperBroker wrapping Phase 2's pure FillCore."""

    def __init__(self, account_id: str = DEFAULT_PAPER_ACCOUNT_ID) -> None:
        self.account_id = account_id

    def apply_event_and_persist(
        self,
        session: Session,
        event: ExecutionEvent,
        inst: Instrument,
        *,
        order_type: str = "MARKET",
    ) -> tuple[FillRecord, list[dict[str, Any]]]:
        """Run FillCore on (state, ExecutionEvent), persist to Postgres, and emit WS events."""
        acct = ensure_default_account(session, self.account_id)
        state = load_ledger_state(session, self.account_id)
        spec = instrument_to_spec(inst)

        outcome = apply_execution_event(state, event, spec)
        if outcome.rejected_reason is not None or outcome.fill is None:
            raise PaperOrderRejectedError(outcome.rejected_reason or "Order rejected")

        fill = outcome.fill
        now = normalize_utc(event.time)

        order_id = str(uuid.uuid4())
        order_row = OrderRow(
            id=order_id,
            account_id=self.account_id,
            instrument_id=inst.id,
            client_order_id=event.client_order_id,
            side=fill.side,
            order_type=order_type,
            qty=fill.qty,
            price=fill.fill_price,
            sl_price=event.sl_price,
            tp_price=event.tp_price,
            status="FILLED",
            filled_qty=fill.qty,
            avg_fill_price=fill.fill_price,
            created_at=now,
            updated_at=now,
        )
        session.add(order_row)
        session.flush()

        fill_id = str(uuid.uuid4())
        fill_row = FillRow(
            id=fill_id,
            order_id=order_id,
            account_id=self.account_id,
            instrument_id=inst.id,
            side=fill.side,
            source=fill.source,
            raw_price=fill.raw_price,
            fill_price=fill.fill_price,
            qty=fill.qty,
            notional=fill.notional,
            fee=fill.fee,
            realized_pnl=fill.realized_pnl,
            created_at=now,
        )
        session.add(fill_row)
        session.flush()

        acct.cash = outcome.state.cash
        acct.updated_at = now

        # Persist cash ledger movements
        for entry in outcome.state.ledger[-2:]:
            session.add(
                LedgerEntryRow(
                    id=str(uuid.uuid4()),
                    account_id=self.account_id,
                    fill_id=fill_id,
                    kind=entry.kind,
                    amount=entry.amount,
                    cash_after=entry.cash_after,
                    created_at=now,
                )
            )

        ws_events: list[dict[str, Any]] = [
            {
                "channel": "orders",
                "eventType": "OrderFilled",
                "accountId": self.account_id,
                "orderId": order_id,
                "_entity": order_entity(order_row, inst),
            }
        ]

        new_pos_state = outcome.state.positions.get(inst.venue_symbol)
        ws_events.extend(
            sync_position_and_ws_events(
                session,
                account_id=self.account_id,
                inst=inst,
                fill=fill,
                new_pos_state=new_pos_state,
                now=now,
            )
        )

        session.flush()

        equity = outcome.state.mark_equity({inst.venue_symbol: fill.fill_price})
        ws_events.append(
            {
                "channel": "account",
                "eventType": "EquityUpdated",
                "accountId": self.account_id,
                "equity": float(equity),
                "balance": float(outcome.state.cash),
                "freeMargin": float(outcome.state.cash),
                "marginUsed": 0,
            }
        )
        return fill, ws_events

    def place_market_order(
        self,
        session: Session,
        inst: Instrument,
        *,
        side: OrderSide,
        qty: Decimal,
        price: Decimal,
        sl_price: Decimal | None = None,
        tp_price: Decimal | None = None,
        client_order_id: str | None = None,
        time: datetime | None = None,
    ) -> tuple[FillRecord, list[dict[str, Any]]]:
        """Submit a Spot long-only MARKET order through FillCore."""
        event = ExecutionEvent(
            venue_symbol=inst.venue_symbol,
            side=side,
            price=price,
            time=time or datetime.now(tz=UTC),
            source="manual_market",
            qty=qty,
            sl_price=sl_price,
            tp_price=tp_price,
            client_order_id=client_order_id,
        )
        return self.apply_event_and_persist(session, event, inst, order_type="MARKET")

    def close_position(
        self,
        session: Session,
        position_id: str,
        *,
        price: Decimal,
        qty: Decimal | None = None,
        time: datetime | None = None,
    ) -> tuple[FillRecord, list[dict[str, Any]]]:
        """Full or partial close an open Spot long position through FillCore."""
        pos = session.get(PositionRow, position_id)
        if pos is None or pos.account_id != self.account_id:
            raise PaperOrderRejectedError(f"Position '{position_id}' not found")
        inst = session.get(Instrument, pos.instrument_id)
        if inst is None:
            raise PaperOrderRejectedError(f"Instrument '{pos.instrument_id}' not found")

        close_qty = pos.qty if qty is None else qty
        event = ExecutionEvent(
            venue_symbol=inst.venue_symbol,
            side="SELL",
            price=price,
            time=time or datetime.now(tz=UTC),
            source="manual_market",
            qty=close_qty,
        )
        return self.apply_event_and_persist(session, event, inst, order_type="MARKET")

    def modify_position(
        self,
        session: Session,
        position_id: str,
        *,
        sl_price: Decimal | None,
        tp_price: Decimal | None,
    ) -> tuple[PositionRow, dict[str, Any]]:
        """Update SL/TP brackets on an open position."""
        pos = session.get(PositionRow, position_id)
        if pos is None or pos.account_id != self.account_id:
            raise PaperOrderRejectedError(f"Position '{position_id}' not found")
        pos.sl_price = sl_price
        pos.tp_price = tp_price
        pos.updated_at = datetime.now(tz=UTC)
        session.flush()
        event = {
            "channel": "positions",
            "eventType": "PositionUpdated",
            "accountId": self.account_id,
            "positionId": pos.id,
            "quantity": float(pos.qty),
            "averagePrice": float(pos.avg_entry),
        }
        return pos, event
