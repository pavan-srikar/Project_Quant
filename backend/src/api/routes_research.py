"""FastAPI Phase 5 research job routes (Monte Carlo & Efficient Frontier via fenced worker)."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, sessionmaker

from api.routes_market import resolve_instrument
from quant_engine import ENGINE_VERSION
from quant_engine.backtest import SDK_VERSION
from quant_engine.data import CLEANER_VERSION, compute_manifest_hash, load_data_manifest
from quant_engine.db.models import BacktestRunRow

router = APIRouter(prefix="/api/research", tags=["research"])


class MonteCarloRequest(BaseModel):
    source_run_id: str = Field(..., min_length=1, max_length=64)
    method: str = Field(default="trade_reshuffle")
    num_paths: int = Field(default=1000, ge=1, le=10_000)
    block_size: int = Field(default=5, ge=1, le=200)
    seed: int = Field(default=42)


class EfficientFrontierRequest(BaseModel):
    symbols: list[str] = Field(..., min_length=2, max_length=20)
    start: datetime
    end: datetime
    risk_free_rate: float = Field(default=0.0, ge=0.0, le=0.5)
    num_points: int = Field(default=25, ge=5, le=100)
    seed: int = Field(default=42)
    alignment: str = Field(default="intersection")


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


@router.post("/monte-carlo", status_code=status.HTTP_202_ACCEPTED)
def submit_monte_carlo(body: MonteCarloRequest, request: Request) -> dict[str, Any]:
    if body.method not in ("trade_reshuffle", "block_bootstrap", "slippage_sensitivity"):
        raise HTTPException(status_code=400, detail=f"Unsupported method '{body.method}'")

    data_dir = _data_dir(request)
    manifest_hash = compute_manifest_hash(load_data_manifest(data_dir))
    factory = _session_factory(request)
    with factory() as session:
        src = session.get(BacktestRunRow, body.source_run_id)
        if src is None:
            raise HTTPException(
                status_code=404, detail=f"Source backtest '{body.source_run_id}' not found"
            )
        if src.status != "succeeded":
            raise HTTPException(
                status_code=400, detail="Source backtest must have status 'succeeded'"
            )

        run_id = str(uuid.uuid4())
        row = BacktestRunRow(
            id=run_id,
            job_type="monte_carlo",
            status="queued",
            attempts=0,
            cancel_requested=False,
            script_id=src.script_id,
            strategy_source_hash=src.strategy_source_hash,
            engine_version=ENGINE_VERSION,
            cleaner_version=CLEANER_VERSION,
            sdk_version=SDK_VERSION,
            data_manifest_hash=manifest_hash,
            universe_snapshot_id=src.universe_snapshot_id,
            instrument_ids=src.instrument_ids,
            interval=src.interval,
            start_ts=src.start_ts,
            end_ts=src.end_ts,
            params_json={
                "source_run_id": body.source_run_id,
                "method": body.method,
                "num_paths": body.num_paths,
                "block_size": body.block_size,
                "seed": body.seed,
            },
            seed=body.seed,
            venue=src.venue,
            fee_slippage_model=src.fee_slippage_model,
            artifact_dir=str(data_dir / "backtests" / run_id),
        )
        session.add(row)
        session.commit()
        return {"run_id": run_id, "job_type": "monte_carlo", "status": "queued"}


@router.post("/efficient-frontier", status_code=status.HTTP_202_ACCEPTED)
def submit_efficient_frontier(body: EfficientFrontierRequest, request: Request) -> dict[str, Any]:
    start_ts = body.start.astimezone(UTC) if body.start.tzinfo else body.start.replace(tzinfo=UTC)
    end_ts = body.end.astimezone(UTC) if body.end.tzinfo else body.end.replace(tzinfo=UTC)
    if end_ts <= start_ts:
        raise HTTPException(status_code=400, detail="end must be after start")

    data_dir = _data_dir(request)
    manifest_hash = compute_manifest_hash(load_data_manifest(data_dir))
    factory = _session_factory(request)
    with factory() as session:
        instrument_ids: list[str] = []
        venue = "binance_spot"
        for sym in body.symbols:
            inst = resolve_instrument(session, sym)
            if inst is None:
                raise HTTPException(status_code=404, detail=f"Unknown symbol '{sym}'")
            if inst.id not in instrument_ids:
                instrument_ids.append(inst.id)
                venue = inst.venue

        if len(instrument_ids) < 2:
            raise HTTPException(
                status_code=400, detail="Select at least 2 distinct instruments for frontier"
            )

        run_id = str(uuid.uuid4())
        row = BacktestRunRow(
            id=run_id,
            job_type="efficient_frontier",
            status="queued",
            attempts=0,
            cancel_requested=False,
            script_id=None,
            strategy_source_hash="efficient_frontier_v1",
            engine_version=ENGINE_VERSION,
            cleaner_version=CLEANER_VERSION,
            sdk_version=SDK_VERSION,
            data_manifest_hash=manifest_hash,
            universe_snapshot_id=f"{start_ts.strftime('%Y-%m')}:{venue}",
            instrument_ids=instrument_ids,
            interval="1d",
            start_ts=start_ts,
            end_ts=end_ts,
            params_json={
                "risk_free_rate": body.risk_free_rate,
                "num_points": body.num_points,
                "seed": body.seed,
                "alignment": body.alignment
                if body.alignment in ("intersection", "calendar_ffill")
                else "intersection",
            },
            seed=body.seed,
            venue=venue,
            fee_slippage_model={"model": "spot_1x"},
            artifact_dir=str(data_dir / "backtests" / run_id),
        )
        session.add(row)
        session.commit()
        return {"run_id": run_id, "job_type": "efficient_frontier", "status": "queued"}


@router.get("/{run_id}/artifacts")
def get_research_artifacts(run_id: str, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        row = session.get(BacktestRunRow, run_id)
        if row is None:
            raise HTTPException(status_code=404, detail=f"Research run '{run_id}' not found")
        artifact_dir = Path(row.artifact_dir)

    path = artifact_dir / "research_result.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Research artifacts not yet written")
    return {
        "run_id": run_id,
        "job_type": row.job_type,
        "result": json.loads(path.read_text(encoding="utf-8")),
    }
