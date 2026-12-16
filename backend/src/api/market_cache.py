"""Fast in-memory Parquet + REST candle TTL cache with singleflight coalescing."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import polars as pl
from sqlalchemy import select
from sqlalchemy.orm import Session

from quant_engine.data import load_candles
from quant_engine.data.contracts import raw_month_parquet_path
from quant_engine.db.models import Instrument

_PARQUET_CACHE_LOCK = threading.Lock()
_PARQUET_CACHE: dict[tuple[str, str, str, tuple[tuple[str, float], ...]], pl.DataFrame] = {}

_REST_CACHE_LOCK = threading.Lock()
_REST_CACHE: dict[tuple[Any, ...], tuple[float, pl.DataFrame]] = {}
_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT_EVENTS: dict[tuple[Any, ...], tuple[threading.Event, list[pl.DataFrame | None]]] = {}


def _parquet_signature(
    data_dir: Path, venue: str, venue_symbol: str
) -> tuple[tuple[str, float], ...]:
    raw_dir = raw_month_parquet_path(data_dir, venue_symbol, "2000-01", venue=venue).parent
    if not raw_dir.exists():
        return ()
    return tuple((p.name, p.stat().st_mtime) for p in sorted(raw_dir.glob("*.parquet")))


def cached_load_candles(
    data_dir: Path,
    venue_symbol: str,
    *,
    interval: str,
    venue: str,
) -> pl.DataFrame:
    """Load and cache full resampled Parquet series per (venue, symbol, interval)."""
    sig = _parquet_signature(data_dir, venue, venue_symbol)
    if not sig:
        return load_candles(data_dir, venue_symbol, interval=interval, venue=venue)
    key = (venue, venue_symbol.upper(), interval, sig)
    with _PARQUET_CACHE_LOCK:
        cached = _PARQUET_CACHE.get(key)
        if cached is not None:
            return cached
    df = load_candles(data_dir, venue_symbol, interval=interval, venue=venue)
    with _PARQUET_CACHE_LOCK:
        if len(_PARQUET_CACHE) >= 64:
            _PARQUET_CACHE.clear()
        _PARQUET_CACHE[key] = df
    return df


def cached_rest_candles(
    key: tuple[Any, ...],
    ttl_seconds: float,
    fetcher: Callable[[], pl.DataFrame],
) -> pl.DataFrame:
    """Coalesce concurrent REST kline fetches and serve fresh cache within TTL."""
    now = time.monotonic()
    with _REST_CACHE_LOCK:
        hit = _REST_CACHE.get(key)
        if hit is not None and (now - hit[0]) < ttl_seconds:
            return hit[1]

    leader = False
    with _INFLIGHT_LOCK:
        entry = _INFLIGHT_EVENTS.get(key)
        if entry is None:
            ev = threading.Event()
            box: list[pl.DataFrame | None] = [None]
            _INFLIGHT_EVENTS[key] = (ev, box)
            leader = True
        else:
            ev, box = entry

    if not leader:
        ev.wait(timeout=4.0)
        return box[0] if box[0] is not None else fetcher()

    try:
        df = fetcher()
        box[0] = df
        with _REST_CACHE_LOCK:
            if len(_REST_CACHE) >= 256:
                _REST_CACHE.clear()
            _REST_CACHE[key] = (time.monotonic(), df)
        return df
    finally:
        with _INFLIGHT_LOCK:
            _INFLIGHT_EVENTS.pop(key, None)
        ev.set()


_TF_SECONDS: dict[str, int] = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
    "1w": 604800,
}


def merge_parquet_and_rest(
    parquet_df: pl.DataFrame,
    rest_df: pl.DataFrame,
    *,
    interval: str,
    last_parquet_ms: int,
    start_ms: int | None,
    end_ms: int | None,
) -> pl.DataFrame:
    """Merge Parquet and REST candles without gluing across multi-day archive holes."""
    if rest_df.is_empty():
        return parquet_df
    if parquet_df.is_empty():
        return rest_df

    interval_ms = _TF_SECONDS.get(interval, 3600) * 1000
    max_gap_ms = max(interval_ms * 4, 4 * 86_400_000)
    p_first = int(parquet_df.head(1).item(0, "ts").timestamp() * 1000)
    p_last = int(parquet_df.tail(1).item(0, "ts").timestamp() * 1000)
    r_first = int(rest_df.head(1).item(0, "ts").timestamp() * 1000)
    r_last = int(rest_df.tail(1).item(0, "ts").timestamp() * 1000)

    disconnected = (r_first - p_last > max_gap_ms) or (p_first - r_last > max_gap_ms)
    if disconnected:
        wants_later = (
            end_ms is None
            or end_ms > last_parquet_ms
            or (start_ms is not None and start_ms > last_parquet_ms)
        )
        return rest_df if wants_later else parquet_df

    return pl.concat([parquet_df, rest_df]).unique(subset=["ts"], keep="last").sort("ts")


def serialize_candle_rows(df: pl.DataFrame) -> list[dict[str, Any]]:
    """Serialize canonical Polars candle DataFrame rows into frontend JSON objects."""
    return [
        {
            "time": int(row["ts"].timestamp()),
            "timestamp": int(row["ts"].timestamp() * 1000),
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": float(row["volume"]),
        }
        for row in df.iter_rows(named=True)
    ]


def resolve_instrument(
    session: Session, symbol_or_id: str, venue: str | None = None
) -> Instrument | None:
    """Resolve app display symbol (BTCUSD), venue symbol (BTCUSDT), or id."""
    cleaned = symbol_or_id.strip()
    upper = cleaned.upper()
    exact = session.get(Instrument, cleaned)
    if exact is not None:
        return exact
    pref_venue = venue or ("binance_futures" if upper.endswith("USDT") else None)
    for col in (Instrument.display_symbol, Instrument.venue_symbol):
        stmt = select(Instrument).where(col == upper)
        if pref_venue is not None:
            hit = session.execute(stmt.where(Instrument.venue == pref_venue)).scalars().first()
            if hit is not None:
                return hit
        found = session.execute(stmt).scalars().first()
        if found is not None:
            return found
    return None


def instrument_to_dict(row: Instrument) -> dict[str, Any]:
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
