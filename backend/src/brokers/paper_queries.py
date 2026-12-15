"""Read queries and DTO formatters for PaperBroker."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from brokers.paper_state import (
    DEFAULT_PAPER_ACCOUNT_ID,
    ensure_default_account,
)
from quant_engine.db.models import (
    FillRow,
    Instrument,
    LedgerEntryRow,
    OrderRow,
    PositionRow,
)


def resolve_mark_price(
    inst: Instrument,
    ticks: dict[str, dict[str, Any]],
    fallback_price: float | None = None,
) -> float | None:
    """Resolve current bid/ask midpoint or fallback price for an instrument."""
    tick = ticks.get(inst.display_symbol.upper()) or ticks.get(inst.venue_symbol.upper())
    if tick is not None:
        bid = float(tick.get("bid", 0))
        ask = float(tick.get("ask", 0))
        if bid > 0 and ask > 0:
            return (bid + ask) / 2.0
    return fallback_price


def get_account_dto(
    session: Session,
    ticks: dict[str, dict[str, Any]],
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID,
) -> dict[str, Any]:
    acct = ensure_default_account(session, account_id)
    pos_rows = session.execute(
        select(PositionRow, Instrument)
        .join(Instrument, PositionRow.instrument_id == Instrument.id)
        .where(PositionRow.account_id == account_id)
    ).all()

    pos_value = 0.0
    for pos, inst in pos_rows:
        mark = resolve_mark_price(inst, ticks, float(pos.avg_entry)) or float(pos.avg_entry)
        pos_value += float(pos.qty) * mark

    balance = float(acct.cash)
    equity = balance + pos_value
    return {
        "id": acct.id,
        "userId": "local-trader",
        "templateId": "spot-v1",
        "label": acct.label,
        "status": acct.status,
        "balance": balance,
        "equity": equity,
        "margin": 0,
        "freeMargin": balance,
        "phase": "SPOT",
        "startDate": acct.created_at.isoformat(),
        "createdAt": acct.created_at.isoformat(),
        "updatedAt": acct.updated_at.isoformat(),
        "isHftMode": False,
        "template": {
            "name": "Spot USDT",
            "startingBalance": float(acct.initial_cash),
            "instrumentType": "CRYPTO",
        },
    }


def list_positions_dto(
    session: Session,
    ticks: dict[str, dict[str, Any]],
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID,
) -> list[dict[str, Any]]:
    rows = session.execute(
        select(PositionRow, Instrument)
        .join(Instrument, PositionRow.instrument_id == Instrument.id)
        .where(PositionRow.account_id == account_id)
        .order_by(PositionRow.opened_at.desc())
    ).all()
    out: list[dict[str, Any]] = []
    for pos, inst in rows:
        mark = resolve_mark_price(inst, ticks, float(pos.avg_entry)) or float(pos.avg_entry)
        out.append(
            {
                "id": pos.id,
                "accountId": pos.account_id,
                "symbolName": inst.display_symbol,
                "side": "LONG",
                "quantity": float(pos.qty),
                "entryPrice": float(pos.avg_entry),
                "currentPrice": mark,
                "unrealizedPnl": (mark - float(pos.avg_entry)) * float(pos.qty),
                "margin": 0,
                "contractSize": 1,
                "openedAt": pos.opened_at.isoformat(),
                "takeProfit": float(pos.tp_price) if pos.tp_price is not None else None,
                "stopLoss": float(pos.sl_price) if pos.sl_price is not None else None,
            }
        )
    return out


def list_orders_dto(
    session: Session, account_id: str = DEFAULT_PAPER_ACCOUNT_ID
) -> list[dict[str, Any]]:
    rows = session.execute(
        select(OrderRow, Instrument)
        .join(Instrument, OrderRow.instrument_id == Instrument.id)
        .where(OrderRow.account_id == account_id)
        .order_by(OrderRow.created_at.desc())
    ).all()
    return [
        {
            "id": o.id,
            "accountId": o.account_id,
            "symbolName": inst.display_symbol,
            "side": o.side,
            "type": o.order_type,
            "quantity": float(o.qty),
            "price": float(o.price) if o.price is not None else None,
            "stopPrice": None,
            "takeProfit": float(o.tp_price) if o.tp_price is not None else None,
            "stopLoss": float(o.sl_price) if o.sl_price is not None else None,
            "status": o.status,
            "filledQuantity": float(o.filled_qty),
            "avgFillPrice": float(o.avg_fill_price) if o.avg_fill_price is not None else None,
            "comment": None,
            "createdAt": o.created_at.isoformat(),
            "updatedAt": o.updated_at.isoformat(),
        }
        for o, inst in rows
    ]


def list_fills_dto(
    session: Session,
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID,
    *,
    page: int = 1,
    page_size: int = 50,
) -> dict[str, Any]:
    rows = session.execute(
        select(FillRow, Instrument)
        .join(Instrument, FillRow.instrument_id == Instrument.id)
        .where(FillRow.account_id == account_id)
        .order_by(FillRow.created_at.desc())
    ).all()
    total = len(rows)
    start = max(0, (page - 1) * page_size)
    sliced = rows[start : start + page_size]
    data = [
        {
            "id": f.id,
            "orderId": f.order_id,
            "accountId": f.account_id,
            "symbolName": inst.display_symbol,
            "side": f.side,
            "quantity": float(f.qty),
            "price": float(f.fill_price),
            "commission": float(f.fee),
            "realizedPnl": float(f.realized_pnl) if f.side == "SELL" else None,
            "createdAt": f.created_at.isoformat(),
        }
        for f, inst in sliced
    ]
    return {
        "data": data,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def list_closed_positions_dto(
    session: Session,
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID,
    *,
    page: int = 1,
    page_size: int = 50,
) -> dict[str, Any]:
    rows = session.execute(
        select(FillRow, Instrument)
        .join(Instrument, FillRow.instrument_id == Instrument.id)
        .where(FillRow.account_id == account_id, FillRow.side == "SELL")
        .order_by(FillRow.created_at.desc())
    ).all()
    total = len(rows)
    start = max(0, (page - 1) * page_size)
    sliced = rows[start : start + page_size]
    data = [
        {
            "id": f.id,
            "accountId": f.account_id,
            "symbolName": inst.display_symbol,
            "side": "LONG",
            "quantity": float(f.qty),
            "entryPrice": float(f.fill_price - (f.realized_pnl / f.qty)) if f.qty > 0 else 0.0,
            "exitPrice": float(f.fill_price),
            "realizedPnl": float(f.realized_pnl - f.fee),
            "commission": float(f.fee),
            "swap": 0.0,
            "openedAt": f.created_at.isoformat(),
            "closedAt": f.created_at.isoformat(),
            "isPartialClose": f.source == "manual_market",
        }
        for f, inst in sliced
    ]
    return {
        "data": data,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def list_ledger_dto(
    session: Session,
    account_id: str = DEFAULT_PAPER_ACCOUNT_ID,
    *,
    page: int = 1,
    page_size: int = 50,
) -> dict[str, Any]:
    rows = (
        session.execute(
            select(LedgerEntryRow)
            .where(LedgerEntryRow.account_id == account_id)
            .order_by(LedgerEntryRow.created_at.desc())
        )
        .scalars()
        .all()
    )
    total = len(rows)
    start = max(0, (page - 1) * page_size)
    sliced = rows[start : start + page_size]
    data = [
        {
            "id": e.id,
            "accountId": e.account_id,
            "type": e.kind,
            "amount": float(e.amount),
            "balance": float(e.cash_after),
            "description": e.kind,
            "referenceId": e.fill_id,
            "createdAt": e.created_at.isoformat(),
        }
        for e in sliced
    ]
    return {
        "data": data,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }
