"""Pydantic schemas for persistence & 6-key localStorage migration."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class WatchlistPayload(BaseModel):
    id: str
    name: str
    symbols: list[str] = Field(default_factory=list)


class CustomSymbolPayload(BaseModel):
    name: str
    displayName: str | None = None
    market: str | None = "spot"
    tickSize: float = 0.01
    stepSize: float | None = 0.0001
    minNotional: float | None = 10.0


class ChartTemplatePayload(BaseModel):
    id: str
    name: str
    layoutType: str = "SINGLE"
    isDefault: bool = False
    panels: list[dict[str, Any]] = Field(default_factory=list)


class SyncWatchlistsRequest(BaseModel):
    """Authoritative full watchlist + workspace flag state stored in Postgres."""

    watchlists: list[WatchlistPayload] = Field(default_factory=list)
    active_watchlist_id: str | None = None
    flagged_symbols: list[str] = Field(default_factory=list)


class MigratePersistenceRequest(BaseModel):
    """Scoped migration payload for the exact 6 DB-bound localStorage keys."""

    watchlists: list[WatchlistPayload] = Field(default_factory=list)
    active_watchlist_id: str | None = None
    flagged_symbols: list[str] = Field(default_factory=list)
    custom_symbols: list[CustomSymbolPayload] = Field(default_factory=list)
    drawings: dict[str, list[dict[str, Any]]] = Field(default_factory=dict)
    chart_templates: list[ChartTemplatePayload] = Field(default_factory=list)
