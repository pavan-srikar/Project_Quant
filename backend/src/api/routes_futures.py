"""USDⓈ-M Futures prerequisite status and data ingestion endpoints."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request

from api.routes_live_schemas import FuturesIngestRequest
from quant_engine.data.futures_data import (
    FuturesDataMissingError,
    assert_futures_prerequisites,
    ingest_futures_data,
)

router = APIRouter(prefix="/api/futures", tags=["futures"])


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _http_client(request: Request) -> httpx.Client | None:
    return getattr(request.app.state, "live_http_client", None)


def _norm_futures_symbol(symbol: str) -> str:
    upper = symbol.strip().upper()
    return f"{upper}T" if upper.endswith("USD") and not upper.endswith("USDT") else upper


@router.get("/status")
def futures_data_status(
    request: Request, symbol: str = Query(..., min_length=1, max_length=32)
) -> dict[str, Any]:
    sym = _norm_futures_symbol(symbol)
    try:
        assert_futures_prerequisites(_data_dir(request), sym)
        return {"symbol": sym, "ready": True, "missing": []}
    except FuturesDataMissingError as exc:
        return {"symbol": sym, "ready": False, "detail": str(exc)}


@router.post("/ingest")
def futures_ingest(body: FuturesIngestRequest, request: Request) -> dict[str, Any]:
    sym = _norm_futures_symbol(body.symbol)
    injected = _http_client(request)
    try:
        return ingest_futures_data(_data_dir(request), sym, interval=body.interval, client=injected)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Futures ingest failed: {exc}") from exc
