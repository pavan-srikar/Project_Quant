"""Local data coverage + Binance Vision crypto download routes."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, sessionmaker

from api.data_download_jobs import DownloadJobRegistry
from api.market_cache import resolve_instrument
from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    iter_months,
    load_data_manifest,
    validate_month,
    validate_timeframe,
)
from quant_engine.db.models import Instrument

router = APIRouter(prefix="/api", tags=["data"])

MAX_DOWNLOAD_MONTHS = 24


class DownloadDataRequest(BaseModel):
    """Request to download Binance Vision spot klines for a symbol/interval/month range."""

    symbol: str = Field(..., min_length=1, max_length=32)
    interval: str = "1m"
    start_month: str = Field(..., min_length=7, max_length=7)
    end_month: str = Field(..., min_length=7, max_length=7)
    force: bool = False


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _registry(request: Request) -> DownloadJobRegistry:
    registry: DownloadJobRegistry = request.app.state.download_jobs
    return registry


def _resolve_spot_instrument(request: Request, symbol: str) -> Instrument:
    with _session_factory(request)() as session:
        inst = resolve_instrument(session, symbol.strip(), venue=VENUE_BINANCE_SPOT)
    if inst is None:
        raise HTTPException(status_code=404, detail=f"Unknown symbol '{symbol}'")
    if inst.venue != VENUE_BINANCE_SPOT:
        raise HTTPException(
            status_code=400,
            detail=f"Only Binance spot crypto symbols can be downloaded (got venue '{inst.venue}')",
        )
    return inst


@router.get("/data/coverage")
def get_data_coverage(symbol: str, request: Request) -> dict[str, Any]:
    """Downloaded local Parquet coverage (per interval, ready months) for one symbol."""
    inst = _resolve_spot_instrument(request, symbol)
    manifest = load_data_manifest(_data_dir(request))
    grouped: dict[str, list[Any]] = {}
    for entry in manifest.entries.values():
        if (
            entry.venue != inst.venue
            or entry.venue_symbol != inst.venue_symbol
            or entry.status != "ready"
            or entry.bar_count <= 0
        ):
            continue
        grouped.setdefault(entry.interval, []).append(entry)

    downloads: list[dict[str, Any]] = []
    for interval in sorted(grouped):
        entries = sorted(grouped[interval], key=lambda e: e.month)
        months = [e.month for e in entries]
        first_ts = min(
            (e.first_bar_ts for e in entries if e.first_bar_ts is not None), default=None
        )
        last_ts = max((e.last_bar_ts for e in entries if e.last_bar_ts is not None), default=None)
        downloads.append(
            {
                "interval": interval,
                "months": months,
                "bar_count": sum(e.bar_count for e in entries),
                "first_ts": first_ts,
                "last_ts": last_ts,
            }
        )
    return {
        "symbol": inst.display_symbol,
        "venue": inst.venue,
        "venue_symbol": inst.venue_symbol,
        "downloads": downloads,
    }


@router.post("/data/download", status_code=status.HTTP_202_ACCEPTED)
def start_data_download(body: DownloadDataRequest, request: Request) -> dict[str, Any]:
    """Start a background Binance Vision download job for one spot symbol/interval."""
    inst = _resolve_spot_instrument(request, body.symbol)
    try:
        tf = validate_timeframe(body.interval)
        validate_month(body.start_month)
        validate_month(body.end_month)
        months = iter_months(body.start_month, body.end_month)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if len(months) > MAX_DOWNLOAD_MONTHS:
        raise HTTPException(
            status_code=400,
            detail=f"At most {MAX_DOWNLOAD_MONTHS} months per download (requested {len(months)})",
        )
    current_month = datetime.now(tz=UTC).strftime("%Y-%m")
    if any(m >= current_month for m in months):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Month {current_month} is not complete yet — "
                f"choose months before {current_month}"
            ),
        )

    job = _registry(request).start(
        data_dir=_data_dir(request),
        session_factory=_session_factory(request),
        venue_symbol=inst.venue_symbol,
        interval=tf,
        months=months,
        force=body.force,
    )
    return {"job_id": job.job_id, "status": job.status, "total": job.total}


@router.get("/data/download/{job_id}")
def get_data_download(job_id: str, request: Request) -> dict[str, Any]:
    """Poll one download job: overall status + per-month progress."""
    snapshot = _registry(request).snapshot(job_id)
    if snapshot is None:
        raise HTTPException(status_code=404, detail=f"Download job '{job_id}' not found")
    return snapshot
