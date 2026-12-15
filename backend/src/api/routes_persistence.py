"""Scoped Postgres persistence & 6-key localStorage migration endpoints."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from api.persistence_helpers import apply_migration, replace_watchlists_state
from api.persistence_schemas import (
    ChartTemplatePayload,
    MigratePersistenceRequest,
    SyncWatchlistsRequest,
)
from quant_engine.db.models import (
    ChartDrawingRow,
    ChartTemplateRow,
    Instrument,
    WatchlistRow,
    WorkspaceStateRow,
)

router = APIRouter(prefix="/api/persistence", tags=["persistence"])


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


@router.get("/state")
def get_persistence_state(request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        watchlists = [
            {"id": w.id, "name": w.name, "symbols": w.symbols_json}
            for w in session.execute(select(WatchlistRow).order_by(WatchlistRow.sort_order.asc()))
            .scalars()
            .all()
        ]
        active_row = session.get(WorkspaceStateRow, "active_watchlist_id")
        flagged_row = session.get(WorkspaceStateRow, "flagged_symbols")

        custom_rows = (
            session.execute(select(Instrument).where(Instrument.is_custom.is_(True)))
            .scalars()
            .all()
        )
        custom_symbols = [
            {
                "id": r.id,
                "name": r.display_symbol,
                "displayName": r.extra_json.get("displayName", r.display_symbol),
                "category": "CRYPTO",
                "market": r.extra_json.get("market", "spot"),
                "contractSize": 1,
                "tickSize": float(r.tick_size),
                "tickValue": float(r.tick_size),
                "stepSize": float(r.step_size),
                "minNotional": float(r.min_notional),
                "venue": r.venue,
                "instrumentId": r.id,
                "marginPercent": 1,
                "maxLeverage": 1,
                "commission": 0.001,
                "swapLong": 0,
                "swapShort": 0,
                "tradingHoursStart": None,
                "tradingHoursEnd": None,
                "isActive": r.is_active,
            }
            for r in custom_rows
        ]

        drawings_by_symbol: dict[str, list[dict[str, Any]]] = {}
        for d in session.execute(select(ChartDrawingRow)).scalars().all():
            drawings_by_symbol.setdefault(d.symbol, []).append(d.drawing_json)

        templates = [
            {
                "id": t.id,
                "name": t.name,
                "layoutType": t.layout_type,
                "isDefault": t.is_default,
                "panels": t.panels_json,
                "updatedAt": t.updated_at.isoformat(),
            }
            for t in session.execute(select(ChartTemplateRow)).scalars().all()
        ]

        return {
            "watchlists": watchlists,
            "active_watchlist_id": active_row.value_json if active_row else None,
            "flagged_symbols": flagged_row.value_json if flagged_row else [],
            "custom_symbols": custom_symbols,
            "drawings": drawings_by_symbol,
            "chart_templates": templates,
        }


@router.put("/watchlists")
def put_watchlists_state(body: SyncWatchlistsRequest, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        return replace_watchlists_state(session, body)


@router.post("/migrate")
def migrate_persistence_state(
    body: MigratePersistenceRequest, request: Request
) -> dict[str, int | bool]:
    factory = _session_factory(request)
    with factory() as session:
        return apply_migration(session, body)


@router.get("/drawings/{symbol}")
def list_drawings(symbol: str, request: Request) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    with factory() as session:
        rows = (
            session.execute(select(ChartDrawingRow).where(ChartDrawingRow.symbol == symbol))
            .scalars()
            .all()
        )
        return [r.drawing_json for r in rows]


@router.post("/drawings/{symbol}")
def save_drawing(symbol: str, drawing: dict[str, Any], request: Request) -> dict[str, bool]:
    factory = _session_factory(request)
    draw_id = str(drawing.get("id") or "default")
    with factory() as session:
        session.merge(
            ChartDrawingRow(id=f"{symbol}:{draw_id}", symbol=symbol, drawing_json=drawing)
        )
        session.commit()
    return {"saved": True}


@router.delete("/drawings/by-symbol/{symbol}")
def clear_drawings(symbol: str, request: Request) -> dict[str, bool]:
    factory = _session_factory(request)
    with factory() as session:
        session.execute(delete(ChartDrawingRow).where(ChartDrawingRow.symbol == symbol))
        session.commit()
    return {"cleared": True}


@router.delete("/drawings/by-id/{drawing_id}")
def delete_drawing_by_id(drawing_id: str, request: Request) -> dict[str, bool]:
    factory = _session_factory(request)
    with factory() as session:
        session.execute(
            delete(ChartDrawingRow).where(
                (ChartDrawingRow.id == drawing_id) | (ChartDrawingRow.id.like(f"%:{drawing_id}"))
            )
        )
        session.commit()
    return {"deleted": True}


@router.get("/chart-templates")
def list_chart_templates(request: Request) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    with factory() as session:
        rows = session.execute(select(ChartTemplateRow)).scalars().all()
        return [
            {
                "id": t.id,
                "name": t.name,
                "layoutType": t.layout_type,
                "isDefault": t.is_default,
                "panels": t.panels_json,
                "updatedAt": t.updated_at.isoformat(),
            }
            for t in rows
        ]


@router.post("/chart-templates")
def save_chart_template(tpl: ChartTemplatePayload, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        existing = session.execute(
            select(ChartTemplateRow).where(ChartTemplateRow.name == tpl.name)
        ).scalar_one_or_none()
        if existing is not None:
            existing.layout_type = tpl.layoutType
            existing.is_default = tpl.isDefault
            existing.panels_json = tpl.panels
            row = existing
        else:
            row = ChartTemplateRow(
                id=tpl.id,
                name=tpl.name,
                layout_type=tpl.layoutType,
                is_default=tpl.isDefault,
                panels_json=tpl.panels,
            )
            session.add(row)
        session.commit()
        session.refresh(row)
        return {
            "id": row.id,
            "name": row.name,
            "layoutType": row.layout_type,
            "isDefault": row.is_default,
            "panels": row.panels_json,
            "updatedAt": row.updated_at.isoformat(),
        }


@router.delete("/chart-templates/{template_id}")
def delete_chart_template(template_id: str, request: Request) -> dict[str, bool]:
    factory = _session_factory(request)
    with factory() as session:
        session.execute(delete(ChartTemplateRow).where(ChartTemplateRow.id == template_id))
        session.commit()
    return {"deleted": True}
