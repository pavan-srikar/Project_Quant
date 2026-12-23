"""Two-step upload routes (raw binary preview -> mapped commit) without python-multipart."""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, sessionmaker

from quant_engine.data import VENUE_CUSTOM_UPLOAD, validate_timeframe, validate_venue_symbol
from quant_engine.data.csv_import import (
    ConflictPolicy,
    UploadCommitOptions,
    build_preview_summary,
    map_upload_dataframe,
    parse_upload_bytes,
    register_custom_instrument,
    write_uploaded_candles,
)
from quant_engine.db import import_manifests_to_db, session_scope

router = APIRouter(prefix="/api", tags=["data-upload"])

_STAGE_TTL_SEC = 1800.0
_MAX_STAGED_FILES = 3


@dataclass
class _StagedUpload:
    upload_id: str
    filename: str
    raw_bytes: bytes
    created_at: float


class _UploadStageStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: dict[str, _StagedUpload] = {}

    def _evict_locked(self) -> None:
        now = time.monotonic()
        expired = [k for k, v in self._items.items() if now - v.created_at > _STAGE_TTL_SEC]
        for k in expired:
            self._items.pop(k, None)
        while len(self._items) >= _MAX_STAGED_FILES:
            oldest = min(self._items.values(), key=lambda v: v.created_at)
            self._items.pop(oldest.upload_id, None)

    def put(self, filename: str, raw_bytes: bytes) -> _StagedUpload:
        item = _StagedUpload(
            upload_id=uuid.uuid4().hex,
            filename=filename,
            raw_bytes=raw_bytes,
            created_at=time.monotonic(),
        )
        with self._lock:
            self._evict_locked()
            self._items[item.upload_id] = item
        return item

    def get(self, upload_id: str) -> _StagedUpload | None:
        with self._lock:
            self._evict_locked()
            return self._items.get(upload_id)

    def pop(self, upload_id: str) -> _StagedUpload | None:
        with self._lock:
            return self._items.pop(upload_id, None)


_STAGE = _UploadStageStore()


class CommitUploadRequest(BaseModel):
    upload_id: str = Field(..., min_length=1, max_length=64)
    symbol: str = Field(..., min_length=1, max_length=24)
    interval: str = "1d"
    mapping: dict[str, str | None]
    source_tz: str = "UTC"
    asset_class: str = "equities"
    calendar_profile: str = ""
    price_adjustment: str = "raw"
    conflict_policy: ConflictPolicy = "merge"
    quote_asset: str = ""


class ValidateUploadRequest(BaseModel):
    upload_id: str = Field(..., min_length=1, max_length=64)
    interval: str = "1d"
    mapping: dict[str, str | None]
    source_tz: str = "UTC"


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


@router.post("/data/upload/preview")
async def preview_data_upload(request: Request, filename: str = "upload.csv") -> dict[str, Any]:
    """Accept raw CSV/TSV/Parquet/ZIP bytes, stage them, and return detected schema metadata."""
    raw_bytes = await request.body()
    try:
        eff_name, raw_df, was_headerless = parse_upload_bytes(filename, raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    orig_name = Path(filename or "upload.csv").name
    staged = _STAGE.put(orig_name, raw_bytes)
    summary = build_preview_summary(eff_name, raw_df, was_headerless=was_headerless)
    summary["upload_id"] = staged.upload_id
    return summary


@router.post("/data/upload/validate")
def validate_data_upload(body: ValidateUploadRequest) -> dict[str, Any]:
    """Preview the first 5 mapped UTC candles before committing to the Parquet lake."""
    staged = _STAGE.get(body.upload_id)
    if staged is None:
        raise HTTPException(status_code=404, detail="Staged upload expired or not found.")
    try:
        _, raw_df, _ = parse_upload_bytes(staged.filename, staged.raw_bytes)
        mapped_df, stats = map_upload_dataframe(
            raw_df, body.mapping, source_tz=body.source_tz, interval=body.interval
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    preview_rows: list[dict[str, Any]] = []
    for row in mapped_df.head(5).to_dicts():
        dt = row["ts"]
        ts_str = dt.astimezone(UTC).isoformat() if isinstance(dt, datetime) else str(dt)
        preview_rows.append(
            {
                "ts_utc": ts_str,
                "open": row["open"],
                "high": row["high"],
                "low": row["low"],
                "close": row["close"],
                "volume": row["volume"],
            }
        )
    return {"stats": stats, "preview_rows": preview_rows}


@router.post("/data/upload", status_code=status.HTTP_201_CREATED)
def commit_data_upload(body: CommitUploadRequest, request: Request) -> dict[str, Any]:
    """Commit a staged upload into monthly UTC Parquet partitions + manifest + Postgres."""
    staged = _STAGE.get(body.upload_id)
    if staged is None:
        raise HTTPException(status_code=404, detail="Staged upload expired or not found.")
    try:
        sym = validate_venue_symbol(body.symbol, venue=VENUE_CUSTOM_UPLOAD)
        tf = validate_timeframe(body.interval)
        _, raw_df, _ = parse_upload_bytes(staged.filename, staged.raw_bytes)
        mapped_df, stats = map_upload_dataframe(
            raw_df, body.mapping, source_tz=body.source_tz, interval=tf
        )
        opts = UploadCommitOptions(
            symbol=sym,
            interval=tf,
            asset_class=body.asset_class,
            calendar_profile=body.calendar_profile,
            price_adjustment=body.price_adjustment,
            conflict_policy=body.conflict_policy,
            source_file=staged.filename,
            quote_asset=body.quote_asset,
        )
        data_dir = _data_dir(request)
        entries = write_uploaded_candles(mapped_df, data_dir=data_dir, opts=opts)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with session_scope(_session_factory(request)) as session:
        inst = register_custom_instrument(session, opts)
        import_manifests_to_db(session, data_dir)

    _STAGE.pop(body.upload_id)
    return {
        "venue": VENUE_CUSTOM_UPLOAD,
        "venue_symbol": inst.venue_symbol,
        "instrument_id": inst.id,
        "interval": tf,
        "months_written": len(entries),
        "bar_count": sum(e.bar_count for e in entries),
        "gap_count": sum(e.gap_count for e in entries),
        "stats": stats,
    }
