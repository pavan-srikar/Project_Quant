"""Binance Spot REST tail fetcher for current-month 1m klines."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import httpx
import polars as pl

from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    ONE_MINUTE_MS,
    empty_candles_df,
    normalize_epoch_ms,
    validate_venue_symbol,
)

BINANCE_SPOT_HOSTS: tuple[str, ...] = (
    "https://api.binance.com",
    "https://api1.binance.com",
    "https://api2.binance.com",
    "https://api3.binance.com",
)
BINANCE_FUTURES_HOSTS: tuple[str, ...] = ("https://fapi.binance.com",)


def parse_rest_klines(
    rows: list[list[Any]], *, closed_before_ms: int | None = None
) -> pl.DataFrame:
    """Convert Binance /api/v3/klines JSON rows into the canonical candle DataFrame."""
    if not rows:
        return empty_candles_df()

    ts_ms: list[int] = []
    opens: list[float] = []
    highs: list[float] = []
    lows: list[float] = []
    closes: list[float] = []
    volumes: list[float] = []
    quote_volumes: list[float] = []
    trade_counts: list[int] = []

    for row in rows:
        open_ms = normalize_epoch_ms(int(row[0]))
        close_ms = normalize_epoch_ms(int(row[6]))
        if closed_before_ms is not None and close_ms >= closed_before_ms:
            continue
        ts_ms.append(open_ms)
        opens.append(float(row[1]))
        highs.append(float(row[2]))
        lows.append(float(row[3]))
        closes.append(float(row[4]))
        volumes.append(float(row[5]))
        quote_volumes.append(float(row[7]))
        trade_counts.append(int(row[8]))

    if not ts_ms:
        return empty_candles_df()

    return (
        pl.DataFrame(
            {
                "ts": [datetime.fromtimestamp(t / 1000.0, tz=UTC) for t in ts_ms],
                "open": opens,
                "high": highs,
                "low": lows,
                "close": closes,
                "volume": volumes,
                "quote_volume": quote_volumes,
                "trade_count": trade_counts,
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
        .select(list(CANDLE_COLUMNS))
    )


def _fetch_page(
    http: httpx.Client,
    hosts: tuple[str, ...],
    params: dict[str, str | int],
    *,
    path: str = "/api/v3/klines",
) -> list[list[Any]]:
    last_exc: Exception | None = None
    for host in hosts:
        url = f"{host.rstrip('/')}{path}"
        try:
            resp = http.get(url, params=params)
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, list):
                raise ValueError(f"Unexpected Binance klines payload type: {type(payload)}")
            return payload
        except (httpx.HTTPError, ValueError) as exc:
            last_exc = exc
            continue
    assert last_exc is not None
    raise last_exc


def fetch_rest_candles(
    venue_symbol: str,
    *,
    interval: str = "1m",
    venue: str = "binance_spot",
    limit: int = 1000,
    start_ms: int | None = None,
    end_ms: int | None = None,
    client: httpx.Client | None = None,
) -> pl.DataFrame:
    """Fetch live or historical Binance Spot/Futures klines at the requested interval."""
    sym = validate_venue_symbol(venue_symbol)
    is_futures = "futures" in venue
    hosts = BINANCE_FUTURES_HOSTS if is_futures else BINANCE_SPOT_HOSTS
    path = "/fapi/v1/klines" if is_futures else "/api/v3/klines"
    params: dict[str, str | int] = {
        "symbol": sym,
        "interval": interval,
        "limit": min(max(limit, 10), 1000),
    }
    if start_ms is not None and start_ms > 0:
        params["startTime"] = int(start_ms)
    if end_ms is not None and end_ms > 0:
        params["endTime"] = int(end_ms)

    owns_client = client is None
    http = client or httpx.Client(timeout=4.0)
    try:
        rows = _fetch_page(http, hosts, params, path=path)
        return parse_rest_klines(rows, closed_before_ms=None)
    finally:
        if owns_client:
            http.close()


def fetch_rest_klines_tail(
    venue_symbol: str,
    *,
    start_ms: int,
    end_ms: int | None = None,
    closed_only: bool = True,
    client: httpx.Client | None = None,
    hosts: tuple[str, ...] = BINANCE_SPOT_HOSTS,
) -> pl.DataFrame:
    """Paginate Binance Spot /api/v3/klines 1m bars from start_ms up to end_ms."""
    sym = validate_venue_symbol(venue_symbol)
    now_ms = int(datetime.now(tz=UTC).timestamp() * 1000)
    effective_end_ms = end_ms if end_ms is not None else now_ms
    closed_before = now_ms if closed_only else None

    if start_ms > effective_end_ms:
        return empty_candles_df()

    owns_client = client is None
    http = client or httpx.Client(timeout=10.0)
    try:
        all_rows: list[list[Any]] = []
        cursor = start_ms
        while cursor <= effective_end_ms:
            params: dict[str, str | int] = {
                "symbol": sym,
                "interval": "1m",
                "startTime": cursor,
                "endTime": effective_end_ms,
                "limit": 1000,
            }
            page = _fetch_page(http, hosts, params)
            if not page:
                break
            all_rows.extend(page)
            last_open_ms = normalize_epoch_ms(int(page[-1][0]))
            next_cursor = last_open_ms + ONE_MINUTE_MS
            if next_cursor <= cursor or len(page) < 1000:
                break
            cursor = next_cursor
        return parse_rest_klines(all_rows, closed_before_ms=closed_before)
    finally:
        if owns_client:
            http.close()
