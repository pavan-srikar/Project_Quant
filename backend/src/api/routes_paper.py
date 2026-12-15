"""FastAPI PaperBroker routes sharing FillCore with the Backtester."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from api.routes_market import resolve_instrument
from api.routes_paper_helpers import (
    ClosePositionRequest,
    ModifyPositionRequest,
    PlacePaperOrderRequest,
    broadcast_events,
    resolve_live_price,
)
from brokers.paper import (
    DEFAULT_PAPER_ACCOUNT_ID,
    PaperBroker,
    PaperOrderRejectedError,
)
from brokers.paper_queries import (
    get_account_dto,
    list_closed_positions_dto,
    list_fills_dto,
    list_ledger_dto,
    list_orders_dto,
    list_positions_dto,
)
from quant_engine.db.models import Instrument, PositionRow

router = APIRouter(prefix="/api/paper", tags=["paper"])


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


@router.get("/accounts")
def list_accounts(request: Request) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    ticks = request.app.state.ws_hub.all_ticks()
    with factory() as session:
        dto = get_account_dto(session, ticks)
        session.commit()
        return [dto]


@router.get("/account")
def get_account(
    request: Request, account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID)
) -> dict[str, Any]:
    factory = _session_factory(request)
    ticks = request.app.state.ws_hub.all_ticks()
    with factory() as session:
        dto = get_account_dto(session, ticks, account_id=account_id)
        session.commit()
        return dto


@router.get("/orders")
def get_orders(
    request: Request, account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID)
) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    with factory() as session:
        return list_orders_dto(session, account_id=account_id)


@router.post("/orders")
def place_order(body: PlacePaperOrderRequest, request: Request) -> dict[str, Any]:
    order_type = body.type.strip().upper()
    if order_type != "MARKET":
        raise HTTPException(
            status_code=400,
            detail=f"Order type '{order_type}' is unsupported in Spot v1; only MARKET is supported",
        )
    side = body.side.strip().upper()
    if side not in ("BUY", "SELL"):
        raise HTTPException(status_code=400, detail=f"Invalid side '{body.side}'")

    factory = _session_factory(request)
    broker = PaperBroker(account_id=body.accountId)
    with factory() as session:
        inst = resolve_instrument(session, body.symbol)
        if inst is None:
            raise HTTPException(status_code=404, detail=f"Unknown symbol '{body.symbol}'")
        fill_price = (
            Decimal(str(body.price))
            if body.price is not None and body.price > 0
            else resolve_live_price(request, inst, side)
        )
        try:
            fill, ws_events = broker.place_market_order(
                session,
                inst,
                side=side,  # type: ignore[arg-type]  # validated against ("BUY", "SELL") above
                qty=Decimal(str(body.quantity)),
                price=fill_price,
                sl_price=Decimal(str(body.stopLoss)) if body.stopLoss is not None else None,
                tp_price=Decimal(str(body.takeProfit)) if body.takeProfit is not None else None,
                client_order_id=body.clientOrderId,
            )
            session.commit()
        except PaperOrderRejectedError as exc:
            session.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    broadcast_events(request, ws_events)
    return {
        "orderId": ws_events[0]["orderId"],
        "status": "FILLED",
        "fillPrice": float(fill.fill_price),
        "quantity": float(fill.qty),
        "fee": float(fill.fee),
        "realizedPnl": float(fill.realized_pnl),
    }


@router.get("/positions")
def get_positions(
    request: Request, account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID)
) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    ticks = request.app.state.ws_hub.all_ticks()
    with factory() as session:
        return list_positions_dto(session, ticks, account_id=account_id)


@router.post("/positions/{position_id}/close")
def close_position(
    position_id: str,
    body: ClosePositionRequest,
    request: Request,
    account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID),
) -> dict[str, Any]:
    factory = _session_factory(request)
    broker = PaperBroker(account_id=account_id)
    with factory() as session:
        pos = session.get(PositionRow, position_id)
        if pos is None:
            raise HTTPException(status_code=404, detail=f"Position '{position_id}' not found")
        inst = session.get(Instrument, pos.instrument_id)
        if inst is None:
            raise HTTPException(status_code=404, detail="Instrument not found")
        price = resolve_live_price(request, inst, "SELL")
        try:
            fill, ws_events = broker.close_position(
                session,
                position_id,
                price=price,
                qty=Decimal(str(body.quantity)) if body.quantity is not None else None,
            )
            session.commit()
        except PaperOrderRejectedError as exc:
            session.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    broadcast_events(request, ws_events)
    return {
        "closed": True,
        "fillPrice": float(fill.fill_price),
        "quantity": float(fill.qty),
        "fee": float(fill.fee),
        "realizedPnl": float(fill.realized_pnl),
    }


@router.post("/positions/close-all")
def close_all_positions(
    request: Request, account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID)
) -> dict[str, Any]:
    factory = _session_factory(request)
    broker = PaperBroker(account_id=account_id)
    all_events: list[dict[str, Any]] = []
    closed_count = 0
    with factory() as session:
        rows = (
            session.execute(select(PositionRow).where(PositionRow.account_id == account_id))
            .scalars()
            .all()
        )
        for pos in rows:
            inst = session.get(Instrument, pos.instrument_id)
            if inst is None:
                continue
            price = resolve_live_price(request, inst, "SELL")
            _, ws_events = broker.close_position(session, pos.id, price=price)
            all_events.extend(ws_events)
            closed_count += 1
        session.commit()

    broadcast_events(request, all_events)
    return {"closedCount": closed_count}


@router.patch("/positions/{position_id}")
def modify_position(
    position_id: str,
    body: ModifyPositionRequest,
    request: Request,
    account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID),
) -> dict[str, Any]:
    factory = _session_factory(request)
    broker = PaperBroker(account_id=account_id)
    with factory() as session:
        try:
            pos, ws_ev = broker.modify_position(
                session,
                position_id,
                sl_price=Decimal(str(body.stopLoss)) if body.stopLoss is not None else None,
                tp_price=Decimal(str(body.takeProfit)) if body.takeProfit is not None else None,
            )
            session.commit()
        except PaperOrderRejectedError as exc:
            session.rollback()
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    broadcast_events(request, [ws_ev])
    return {"id": pos.id, "updated": True}


@router.get("/fills")
def get_fills(
    request: Request,
    account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        return list_fills_dto(session, account_id=account_id, page=page)


@router.get("/closed-positions")
def get_closed_positions(
    request: Request,
    account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        return list_closed_positions_dto(session, account_id=account_id, page=page)


@router.get("/ledger")
def get_ledger(
    request: Request,
    account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        return list_ledger_dto(session, account_id=account_id, page=page)
