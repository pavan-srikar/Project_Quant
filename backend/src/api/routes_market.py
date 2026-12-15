"""Health, instruments, market candle reads, and search routes."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import polars as pl
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session, sessionmaker

from api.market_cache import (
    cached_load_candles,
    cached_rest_candles,
    merge_parquet_and_rest,
    serialize_candle_rows,
)
from quant_engine.data import fetch_rest_candles, validate_timeframe
from quant_engine.db.models import Instrument

router = APIRouter(prefix="/api", tags=["market"])


class CandleQueryBody(BaseModel):
    """POST body compatible with frontend marketdataApi.getCandlesWithMeta."""

    model_config = ConfigDict(populate_by_name=True)

    timeframe: str = "1m"
    limit: int | None = None
    from_ms: int | None = Field(default=None, alias="from")
    to_ms: int | None = Field(default=None, alias="to")
    targetTime: int | None = None


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def resolve_instrument(session: Session, symbol_or_id: str) -> Instrument | None:
    """Resolve app display symbol (BTCUSD), venue symbol (BTCUSDT), or id."""
    cleaned = symbol_or_id.strip()
    upper = cleaned.upper()
    for col, val in (
        (Instrument.id, cleaned),
        (Instrument.display_symbol, upper),
        (Instrument.venue_symbol, upper),
    ):
        found = session.execute(select(Instrument).where(col == val)).scalars().first()
        if found is not None:
            return found
    return None


def _instrument_to_dict(row: Instrument) -> dict[str, Any]:
    return {
        "id": row.id,
        "display_symbol": row.display_symbol,
        "venue": row.venue,
        "venue_symbol": row.venue_symbol,
        "asset_class": row.asset_class,
        "base_asset": row.base_asset,
        "quote_asset": row.quote_asset,
        "tick_size": float(row.tick_size),
        "step_size": float(row.step_size),
        "min_notional": float(row.min_notional),
        "taker_fee_bps": float(row.taker_fee_bps),
        "timezone": row.timezone,
        "is_active": row.is_active,
        "is_custom": row.is_custom,
        "extra_json": row.extra_json,
    }


@router.get("/health")
def health(request: Request) -> dict[str, str]:
    factory = _session_factory(request)
    with factory() as session:
        session.execute(text("SELECT 1"))
    return {"status": "ok", "database": "ok"}


@router.get("/instruments")
def list_instruments(request: Request) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    with factory() as session:
        rows = (
            session.execute(
                select(Instrument)
                .where(Instrument.is_active.is_(True))
                .order_by(Instrument.is_custom.asc(), Instrument.display_symbol.asc())
            )
            .scalars()
            .all()
        )
        return [_instrument_to_dict(r) for r in rows]


@router.get("/market/search")
def search_instruments(
    request: Request, q: str = Query(default="", max_length=32)
) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    needle = f"%{q.strip().upper()}%"
    with factory() as session:
        stmt = select(Instrument).where(Instrument.is_active.is_(True))
        if q.strip():
            stmt = stmt.where(
                or_(
                    Instrument.display_symbol.ilike(needle),
                    Instrument.venue_symbol.ilike(needle),
                    Instrument.base_asset.ilike(needle),
                )
            )
        rows = session.execute(stmt.order_by(Instrument.display_symbol.asc())).scalars().all()
        return [_instrument_to_dict(r) for r in rows]


def _query_candles_payload(
    request: Request,
    symbol: str,
    interval: str,
    *,
    limit: int | None = None,
    start_ms: int | None = None,
    end_ms: int | None = None,
) -> dict[str, Any]:
    try:
        tf = validate_timeframe(interval)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    factory = _session_factory(request)
    with factory() as session:
        inst = resolve_instrument(session, symbol)
        upper = symbol.strip().upper()
        if inst is not None:
            venue = inst.venue
            venue_symbol = inst.venue_symbol
        elif upper.endswith("USDT"):
            venue = "binance_futures"
            venue_symbol = upper
        else:
            venue = "binance_spot"
            venue_symbol = f"{upper}T" if upper.endswith("USD") else upper

    start_ts = datetime.fromtimestamp(start_ms / 1000.0, tz=UTC) if start_ms is not None else None
    end_ts = datetime.fromtimestamp(end_ms / 1000.0, tz=UTC) if end_ms is not None else None

    df = cached_load_candles(_data_dir(request), venue_symbol, interval=tf, venue=venue)
    last_parquet_ms = int(df.tail(1).item(0, "ts").timestamp() * 1000) if not df.is_empty() else 0
    if start_ts is not None:
        df = df.filter(pl.col("ts") >= start_ts)
    if end_ts is not None:
        df = df.filter(pl.col("ts") <= end_ts)

    if request.app.state.config.enable_upstream_rest:
        needs_rest = df.is_empty() or (end_ms is None) or (end_ms > last_parquet_ms)
        if needs_rest:
            try:
                is_ranged = start_ms is not None and end_ms is not None
                req_limit = limit if is_ranged else (limit or 1000)
                ttl = 60.0 if is_ranged else 15.0
                cache_key = (venue, venue_symbol.upper(), tf, req_limit, start_ms, end_ms)
                rest_df = cached_rest_candles(
                    cache_key,
                    ttl,
                    lambda: fetch_rest_candles(
                        venue_symbol,
                        interval=tf,
                        venue=venue,
                        limit=req_limit,
                        start_ms=start_ms,
                        end_ms=end_ms,
                    ),
                )
                df = merge_parquet_and_rest(
                    df,
                    rest_df,
                    interval=tf,
                    last_parquet_ms=last_parquet_ms,
                    start_ms=start_ms,
                    end_ms=end_ms,
                )
            except Exception:
                pass
    if limit is not None and limit > 0 and df.height > limit:
        df = df.tail(limit)

    candles = serialize_candle_rows(df)
    coverage_start = candles[0]["time"] if candles else None
    return {
        "candles": candles,
        "metadata": {
            "isPartial": False,
            "backfillQueued": False,
            "historicalCoverageStart": coverage_start,
        },
    }


@router.get("/market/candles")
def get_market_candles(
    request: Request,
    symbol: str = Query(..., min_length=1, max_length=32),
    interval: str = Query(default="1m"),
    limit: int | None = Query(default=None, ge=1, le=50000),
    start_ms: int | None = Query(default=None),
    end_ms: int | None = Query(default=None),
    target_time_sec: int | None = Query(default=None),
) -> dict[str, Any]:
    effective_end_ms = end_ms
    if effective_end_ms is None and target_time_sec is not None:
        effective_end_ms = target_time_sec * 1000
    return _query_candles_payload(
        request, symbol, interval, limit=limit, start_ms=start_ms, end_ms=effective_end_ms
    )


@router.post("/market-data/candles/{symbol}")
def post_market_data_candles(
    symbol: str, body: CandleQueryBody, request: Request
) -> dict[str, Any]:
    effective_end_ms = body.to_ms
    if effective_end_ms is None and body.targetTime is not None:
        effective_end_ms = body.targetTime * 1000
    return _query_candles_payload(
        request,
        symbol,
        body.timeframe,
        limit=body.limit,
        start_ms=body.from_ms,
        end_ms=effective_end_ms,
    )


class RegisterInstrumentBody(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    displayName: str | None = None
    tickSize: float = 0.01
    market: str = "spot"


@router.post("/instruments/register")
def register_instrument(body: RegisterInstrumentBody, request: Request) -> dict[str, Any]:
    display_sym = body.symbol.strip().upper()
    venue = "binance_spot" if body.market == "spot" else "binance_futures"
    venue_sym = (
        f"{display_sym}T"
        if display_sym.endswith("USD") and not display_sym.endswith("USDT")
        else display_sym
    )
    inst_id = f"{venue}:{venue_sym}"
    factory = _session_factory(request)
    with factory() as session:
        existing = session.get(Instrument, inst_id)
        if existing is None:
            base = venue_sym[:-4] if venue_sym.endswith("USDT") else venue_sym
            existing = Instrument(
                id=inst_id,
                display_symbol=display_sym,
                venue=venue,
                venue_symbol=venue_sym,
                asset_class="crypto",
                base_asset=base,
                quote_asset="USDT",
                tick_size=Decimal(str(body.tickSize)),
                step_size=Decimal("0.0001"),
                min_notional=Decimal("10.0"),
                taker_fee_bps=Decimal("10"),
                is_active=True,
                is_custom=True,
                extra_json={
                    "displayName": body.displayName or display_sym,
                    "market": body.market,
                },
            )
            session.add(existing)
            session.commit()
            session.refresh(existing)
        return _instrument_to_dict(existing)


@router.get("/market-data/ticks/{symbol}")
def get_market_tick(symbol: str, request: Request) -> dict[str, Any] | None:
    hub = request.app.state.ws_hub
    tick: dict[str, Any] | None = hub.latest_tick(symbol)
    return tick
