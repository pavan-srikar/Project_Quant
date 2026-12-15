"""Live-tick SL/TP bracket evaluation for PaperBroker via FillCore."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from brokers.paper import PaperBroker
from quant_engine.db.models import Instrument, PositionRow
from quant_engine.execution import ExecutionEvent


def evaluate_tick_brackets(
    session: Session,
    broker: PaperBroker,
    venue_symbol: str,
    bid: float,
    ts: datetime | None = None,
) -> list[dict[str, Any]]:
    """Evaluate open SL/TP brackets for venue_symbol on a live bid tick via FillCore."""
    rows = session.execute(
        select(PositionRow, Instrument)
        .join(Instrument, PositionRow.instrument_id == Instrument.id)
        .where(
            PositionRow.account_id == broker.account_id,
            Instrument.venue_symbol == venue_symbol,
        )
    ).all()
    if not rows:
        return []

    bid_dec = Decimal(str(bid))
    events_out: list[dict[str, Any]] = []
    now = ts or datetime.now(tz=UTC)
    for pos, inst in rows:
        if pos.sl_price is not None and bid_dec <= pos.sl_price:
            ev = ExecutionEvent(
                venue_symbol=inst.venue_symbol,
                side="SELL",
                price=bid_dec,
                time=now,
                source="sl_hit",
                qty=pos.qty,
            )
            _, ws_evs = broker.apply_event_and_persist(session, ev, inst)
            events_out.extend(ws_evs)
        elif pos.tp_price is not None and bid_dec >= pos.tp_price:
            ev = ExecutionEvent(
                venue_symbol=inst.venue_symbol,
                side="SELL",
                price=bid_dec,
                time=now,
                source="tp_hit",
                qty=pos.qty,
            )
            _, ws_evs = broker.apply_event_and_persist(session, ev, inst)
            events_out.extend(ws_evs)
    return events_out
