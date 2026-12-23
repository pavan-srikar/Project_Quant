"""Transactional persistence helpers for watchlists and localStorage migration."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from api.persistence_schemas import MigratePersistenceRequest, SyncWatchlistsRequest
from quant_engine.db.models import (
    ChartDrawingRow,
    ChartTemplateRow,
    Instrument,
    WatchlistRow,
    WorkspaceStateRow,
)


def apply_migration(session: Session, body: MigratePersistenceRequest) -> dict[str, int | bool]:
    """Import DB-bound local state without overwriting existing Postgres watchlists."""
    has_db_watchlists = session.execute(select(WatchlistRow.id).limit(1)).first() is not None
    watchlists_saved = 0
    if not has_db_watchlists:
        for idx, wl in enumerate(body.watchlists):
            session.merge(
                WatchlistRow(
                    id=wl.id,
                    name=wl.name,
                    symbols_json=wl.symbols,
                    sort_order=idx,
                )
            )
            watchlists_saved += 1
        if body.active_watchlist_id is not None:
            session.merge(
                WorkspaceStateRow(key="active_watchlist_id", value_json=body.active_watchlist_id)
            )
        if body.flagged_symbols:
            session.merge(WorkspaceStateRow(key="flagged_symbols", value_json=body.flagged_symbols))

    for sym in body.custom_symbols:
        upper = sym.name.strip().upper()
        venue_sym = f"{upper}T" if upper.endswith("USD") and not upper.endswith("USDT") else upper
        venue = "binance_spot" if (sym.market or "spot") == "spot" else "binance_futures"
        inst_id = f"{venue}:{venue_sym}"
        if session.get(Instrument, inst_id) is None:
            base = venue_sym[:-4] if venue_sym.endswith("USDT") else venue_sym
            session.add(
                Instrument(
                    id=inst_id,
                    display_symbol=upper,
                    venue=venue,
                    venue_symbol=venue_sym,
                    asset_class="crypto",
                    base_asset=base,
                    quote_asset="USDT",
                    tick_size=Decimal(str(sym.tickSize)),
                    step_size=Decimal(str(sym.stepSize or 0.0001)),
                    min_notional=Decimal(str(sym.minNotional or 10.0)),
                    taker_fee_bps=Decimal("10"),
                    is_active=True,
                    is_custom=True,
                    extra_json={
                        "displayName": sym.displayName or upper,
                        "market": sym.market or "spot",
                    },
                )
            )

    drawings_saved = 0
    for draw_sym, items in body.drawings.items():
        for item in items:
            draw_id = str(item.get("id") or f"{draw_sym}_{drawings_saved}")
            session.merge(
                ChartDrawingRow(
                    id=f"{draw_sym}:{draw_id}",
                    symbol=draw_sym,
                    drawing_json=item,
                )
            )
            drawings_saved += 1

    for tpl in body.chart_templates:
        existing_tpl = session.execute(
            select(ChartTemplateRow).where(ChartTemplateRow.name == tpl.name)
        ).scalar_one_or_none()
        if existing_tpl is not None:
            existing_tpl.layout_type = tpl.layoutType
            existing_tpl.is_default = tpl.isDefault
            existing_tpl.panels_json = tpl.panels
        else:
            session.add(
                ChartTemplateRow(
                    id=tpl.id,
                    name=tpl.name,
                    layout_type=tpl.layoutType,
                    is_default=tpl.isDefault,
                    panels_json=tpl.panels,
                )
            )

    session.commit()
    return {
        "migrated": True,
        "watchlists": watchlists_saved,
        "custom_symbols": len(body.custom_symbols),
        "drawings": drawings_saved,
        "chart_templates": len(body.chart_templates),
    }


def replace_watchlists_state(session: Session, body: SyncWatchlistsRequest) -> dict[str, Any]:
    """Persist full watchlist ordering, active tab, and flags in Postgres."""
    bind = session.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        # Serialize concurrent full-replace writes under READ COMMITTED so two
        # simultaneous PUT /api/persistence/watchlists calls cannot race on PK insert.
        session.execute(text("SELECT pg_advisory_xact_lock(749201)"))
    session.execute(delete(WatchlistRow))
    seen_ids: set[str] = set()
    unique_watchlists = []
    for wl in body.watchlists:
        if wl.id not in seen_ids:
            seen_ids.add(wl.id)
            unique_watchlists.append(wl)
    for idx, wl in enumerate(unique_watchlists):
        session.add(
            WatchlistRow(
                id=wl.id,
                name=wl.name,
                symbols_json=wl.symbols,
                sort_order=idx,
            )
        )
    if body.active_watchlist_id is not None:
        session.merge(
            WorkspaceStateRow(key="active_watchlist_id", value_json=body.active_watchlist_id)
        )
    session.merge(WorkspaceStateRow(key="flagged_symbols", value_json=body.flagged_symbols))
    session.commit()
    return {
        "watchlists": [wl.model_dump() for wl in unique_watchlists],
        "active_watchlist_id": body.active_watchlist_id,
        "flagged_symbols": body.flagged_symbols,
    }
