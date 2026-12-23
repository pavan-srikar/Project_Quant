"""Backtest submission, status polling, and cancel routes."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from api.routes_market import resolve_instrument
from quant_engine import ENGINE_VERSION
from quant_engine.backtest import SDK_VERSION
from quant_engine.data import (
    CLEANER_VERSION,
    DataManifestFile,
    compute_manifest_hash,
    iter_months,
    load_data_manifest,
    validate_timeframe,
)
from quant_engine.data.futures_data import FuturesDataMissingError, assert_futures_prerequisites
from quant_engine.db.models import BacktestRunRow, PythonScriptRow, UniverseSnapshotRow

router = APIRouter(prefix="/api", tags=["backtests"])


class CreateBacktestRequest(BaseModel):
    """Client submission payload (never supplies hashes, venue, or fee model)."""

    symbols: list[str] = Field(..., min_length=1, max_length=1)
    interval: str
    start: datetime
    end: datetime
    script_id: str = Field(..., min_length=1, max_length=64)
    params: dict[str, Any] = Field(default_factory=dict)
    seed: int | None = None
    venue: str | None = None


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _run_to_dict(row: BacktestRunRow) -> dict[str, Any]:
    return {
        "run_id": row.id,
        "job_type": row.job_type,
        "status": row.status,
        "attempts": row.attempts,
        "cancel_requested": row.cancel_requested,
        "script_id": row.script_id,
        "strategy_source_hash": row.strategy_source_hash,
        "engine_version": row.engine_version,
        "cleaner_version": row.cleaner_version,
        "sdk_version": row.sdk_version,
        "data_manifest_hash": row.data_manifest_hash,
        "universe_snapshot_id": row.universe_snapshot_id,
        "instrument_ids": row.instrument_ids,
        "interval": row.interval,
        "start_ts": row.start_ts.isoformat(),
        "end_ts": row.end_ts.isoformat(),
        "params": row.params_json,
        "seed": row.seed,
        "venue": row.venue,
        "fee_slippage_model": row.fee_slippage_model,
        "metrics": row.metrics_json,
        "error": row.error_message,
        "artifact_dir": row.artifact_dir,
        "created_at": row.created_at.isoformat(),
        "started_at": row.started_at.isoformat() if row.started_at else None,
        "finished_at": row.finished_at.isoformat() if row.finished_at else None,
    }


def _covered_months(
    manifest: DataManifestFile,
    venue: str,
    venue_symbol: str,
    interval: str,
    months: list[str],
) -> set[str]:
    covered: set[str] = set()
    for mon in months:
        entry = manifest.entries.get(DataManifestFile.key_for(venue, venue_symbol, interval, mon))
        if entry is not None and entry.status in ("ready", "partial") and entry.bar_count > 0:
            covered.add(mon)
    return covered


def _missing_local_months(
    manifest: DataManifestFile,
    venue: str,
    venue_symbol: str,
    tf: str,
    months: list[str],
) -> list[str]:
    """Mirror load_candles source selection: 1m partitions win, else direct tf partitions."""
    one_min = _covered_months(manifest, venue, venue_symbol, "1m", months)
    source = one_min if one_min else _covered_months(manifest, venue, venue_symbol, tf, months)
    return [m for m in months if m not in source]


@router.get("/backtests")
def list_backtests(request: Request) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    with factory() as session:
        rows = (
            session.execute(
                select(BacktestRunRow).order_by(BacktestRunRow.created_at.desc()).limit(50)
            )
            .scalars()
            .all()
        )
        return [_run_to_dict(r) for r in rows]


@router.post("/backtests", status_code=status.HTTP_202_ACCEPTED)
def submit_backtest(body: CreateBacktestRequest, request: Request) -> dict[str, Any]:
    try:
        tf = validate_timeframe(body.interval)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    start_ts = body.start.astimezone(UTC) if body.start.tzinfo else body.start.replace(tzinfo=UTC)
    end_ts = body.end.astimezone(UTC) if body.end.tzinfo else body.end.replace(tzinfo=UTC)
    if end_ts <= start_ts:
        raise HTTPException(status_code=400, detail="end must be after start")

    data_dir = _data_dir(request)
    manifest_hash = compute_manifest_hash(load_data_manifest(data_dir))
    start_month = start_ts.strftime("%Y-%m")

    factory = _session_factory(request)
    with factory() as session:
        script = session.get(PythonScriptRow, body.script_id)
        if script is None:
            raise HTTPException(status_code=404, detail=f"Unknown script_id '{body.script_id}'")

        instrument_ids: list[str] = []
        venue = "binance_spot"
        venue_symbols: list[str] = []
        taker_fee_bps = "10"
        for sym in body.symbols:
            inst = resolve_instrument(session, sym, venue=body.venue)
            if inst is None:
                raise HTTPException(status_code=404, detail=f"Unknown symbol '{sym}'")
            instrument_ids.append(inst.id)
            venue_symbols.append(inst.venue_symbol)
            venue = inst.venue
            taker_fee_bps = str(inst.taker_fee_bps)
            if venue == "binance_futures":
                try:
                    assert_futures_prerequisites(data_dir, inst.venue_symbol)
                except FuturesDataMissingError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc

        # Backtests run strictly on downloaded local data — fail fast when coverage is missing.
        end_month = end_ts.strftime("%Y-%m")
        months = iter_months(start_month, end_month)
        missing = _missing_local_months(
            load_data_manifest(data_dir), venue, venue_symbols[0], tf, months
        )
        if missing:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "NO_LOCAL_DATA",
                    "message": (
                        f"Missing downloaded data for {venue_symbols[0]} {tf} "
                        f"({', '.join(missing)}) — download it in the Backtester first."
                    ),
                    "missing_months": missing,
                },
            )

        snap_rows = (
            session.execute(
                select(UniverseSnapshotRow.venue_symbol).where(
                    UniverseSnapshotRow.month == start_month,
                    UniverseSnapshotRow.venue == venue,
                )
            )
            .scalars()
            .all()
        )
        universe_snapshot_id = (
            f"{start_month}:{venue}" if snap_rows else f"{start_month}:{venue}:unseeded"
        )

        run_id = str(uuid.uuid4())
        row = BacktestRunRow(
            id=run_id,
            job_type="backtest",
            status="queued",
            attempts=0,
            cancel_requested=False,
            script_id=script.id,
            strategy_source_hash=script.source_hash,
            engine_version=ENGINE_VERSION,
            cleaner_version=CLEANER_VERSION,
            sdk_version=SDK_VERSION,
            data_manifest_hash=manifest_hash,
            universe_snapshot_id=universe_snapshot_id,
            instrument_ids=instrument_ids,
            interval=tf,
            start_ts=start_ts,
            end_ts=end_ts,
            params_json=body.params,
            seed=body.seed,
            venue=venue,
            fee_slippage_model={"taker_fee_bps": taker_fee_bps, "slippage_bps": "1"},
            artifact_dir=str(data_dir / "backtests" / run_id),
        )
        session.add(row)
        session.commit()
        return {"run_id": run_id, "status": "queued"}


@router.get("/backtests/{run_id}")
def get_backtest(run_id: str, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        row = session.get(BacktestRunRow, run_id)
        if row is None:
            raise HTTPException(status_code=404, detail=f"Backtest '{run_id}' not found")
        return _run_to_dict(row)


@router.get("/backtests/{run_id}/artifacts")
def get_backtest_artifacts(run_id: str, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        row = session.get(BacktestRunRow, run_id)
        if row is None:
            raise HTTPException(status_code=404, detail=f"Backtest '{run_id}' not found")
        artifact_dir = Path(row.artifact_dir)

    if not artifact_dir.exists():
        raise HTTPException(status_code=404, detail="Backtest artifacts not yet written")

    def _read_json(name: str, default: Any) -> Any:
        p = artifact_dir / name
        if not p.exists():
            return default
        return json.loads(p.read_text(encoding="utf-8"))

    return {
        "run_id": run_id,
        "metrics": _read_json("metrics.json", {}),
        "equity_curve": _read_json("equity_curve.json", []),
        "drawdown_curve": _read_json("drawdown_curve.json", []),
        "trades": _read_json("trades.json", []),
    }


@router.post("/backtests/{run_id}/cancel")
def cancel_backtest(run_id: str, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        row = session.get(BacktestRunRow, run_id)
        if row is None:
            raise HTTPException(status_code=404, detail=f"Backtest '{run_id}' not found")
        row.cancel_requested = True
        if row.status == "queued":
            row.status = "canceled"
            row.error_message = "Canceled before worker claim"
            row.finished_at = datetime.now(tz=UTC)
        session.commit()
        return {
            "run_id": row.id,
            "status": row.status,
            "cancel_requested": row.cancel_requested,
        }
