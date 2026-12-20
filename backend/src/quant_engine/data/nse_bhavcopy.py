"""NSE archives bhavcopy CSV daily fallback (key-free, reachable when the API is blocked)."""

from __future__ import annotations

import csv
import io
import threading
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import polars as pl

from quant_engine.data.contracts import CANDLE_COLUMNS, empty_candles_df
from quant_engine.data.nse_india import nse_symbol
from quant_engine.data.resampler import resample_candles

ARCHIVE_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_BHAV_URL = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{date}.csv"
_MAX_DAYS = 30
_CACHE_TTL_SEC = 3600.0
_MAX_CACHE = 64

_cache_lock = threading.Lock()
_cache: dict[str, tuple[float, list[dict[str, str]]]] = {}


def _num(raw: Any) -> float:
    try:
        return float(str(raw).replace(",", "").strip())
    except (TypeError, ValueError):
        return 0.0


def parse_bhavcopy(text: str, symbol: str) -> dict[str, float] | None:
    """Return OHLCV for `symbol` (EQ series) from a sec_bhavdata_full CSV, else None."""
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    for raw_row in reader:
        row = {(k or "").strip(): (v or "").strip() for k, v in raw_row.items()}
        if row.get("SYMBOL", "").upper() != symbol.upper():
            continue
        if row.get("SERIES", "").upper() not in ("EQ", "BE"):
            continue
        o = _num(row.get("OPEN_PRICE"))
        h = _num(row.get("HIGH_PRICE"))
        low = _num(row.get("LOW_PRICE"))
        c = _num(row.get("CLOSE_PRICE"))
        if o <= 0 or h <= 0 or low <= 0 or c <= 0:
            return None
        return {
            "open": o,
            "high": h,
            "low": low,
            "close": c,
            "volume": _num(row.get("TTL_TRD_QNTY")),
        }
    return None


def _day_rows(date: datetime, transport: httpx.BaseTransport | None) -> list[dict[str, str]] | None:
    key = date.strftime("%d%m%Y")
    now = time.monotonic()
    with _cache_lock:
        hit = _cache.get(key)
        if hit is not None and (now - hit[0]) < _CACHE_TTL_SEC:
            return hit[1]
    url = _BHAV_URL.format(date=key)
    try:
        with httpx.Client(transport=transport, timeout=12.0) as client:
            resp = client.get(url, headers={"User-Agent": ARCHIVE_UA})
        if resp.status_code == 404:
            return None  # weekend/holiday: no bhavcopy for this date
        resp.raise_for_status()
    except httpx.HTTPError:
        return []
    reader = csv.DictReader(io.StringIO(resp.text.lstrip("\ufeff")))
    rows = [{(k or "").strip(): (v or "").strip() for k, v in raw.items()} for raw in reader]
    with _cache_lock:
        if len(_cache) >= _MAX_CACHE:
            _cache.clear()
        _cache[key] = (now, rows)
    return rows


def reset_bhavcopy_cache() -> None:
    """Clear the cached bhavcopy rows (used by tests)."""
    with _cache_lock:
        _cache.clear()


def _rows_to_df(rows: list[dict[str, Any]]) -> pl.DataFrame:
    if not rows:
        return empty_candles_df()
    df = (
        pl.DataFrame(rows)
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
    )
    return df if not df.is_empty() else empty_candles_df()


def fetch_bhavcopy_bars(
    symbol: str,
    *,
    interval: str = "1d",
    start_ms: int | None = None,
    end_ms: int | None = None,
    transport: httpx.BaseTransport | None = None,
) -> pl.DataFrame:
    """Daily NSE bars from sec_bhavdata_full CSVs (last <= 30 calendar days)."""
    code = nse_symbol(symbol)
    if code is None or interval not in ("1d", "1w"):
        return empty_candles_df()
    end_dt = datetime.fromtimestamp((end_ms or int(time.time() * 1000)) / 1000.0, tz=UTC)
    start_dt = (
        datetime.fromtimestamp(start_ms / 1000.0, tz=UTC)
        if start_ms is not None
        else end_dt - timedelta(days=_MAX_DAYS)
    )
    start_dt = max(start_dt, end_dt - timedelta(days=_MAX_DAYS))
    rows: list[dict[str, Any]] = []
    day = end_dt
    while day >= start_dt:
        if day.weekday() < 5:
            day_rows = _day_rows(day, transport)
            if day_rows:
                for row in day_rows:
                    if row.get("SYMBOL", "").upper() == code and row.get("SERIES", "").upper() in (
                        "EQ",
                        "BE",
                    ):
                        o = _num(row.get("OPEN_PRICE"))
                        h = _num(row.get("HIGH_PRICE"))
                        low = _num(row.get("LOW_PRICE"))
                        c = _num(row.get("CLOSE_PRICE"))
                        if o > 0 and h > 0 and low > 0 and c > 0:
                            rows.append(
                                {
                                    "ts": day.replace(hour=0, minute=0, second=0, microsecond=0),
                                    "open": o,
                                    "high": h,
                                    "low": low,
                                    "close": c,
                                    "volume": _num(row.get("TTL_TRD_QNTY")),
                                    "quote_volume": _num(row.get("TURNOVER_LACS")) * 100000.0,
                                    "trade_count": 0,
                                }
                            )
                        break
        day -= timedelta(days=1)
    df = _rows_to_df(rows)
    if df.is_empty():
        return df
    if start_ms is not None:
        df = df.filter(pl.col("ts") >= datetime.fromtimestamp(start_ms / 1000.0, tz=UTC))
    if end_ms is not None:
        df = df.filter(pl.col("ts") <= datetime.fromtimestamp(end_ms / 1000.0, tz=UTC))
    if interval == "1w":
        df = resample_candles(df.lazy(), "1w", exchange_profile="nse")
        if df.is_empty():
            return empty_candles_df()
    return df if not df.is_empty() else empty_candles_df()
