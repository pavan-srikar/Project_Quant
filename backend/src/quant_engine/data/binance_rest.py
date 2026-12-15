"""Binance Spot REST tail fetcher for current-month 1m klines."""

from __future__ import annotations

import threading
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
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


_SHARED_CLIENT: httpx.Client | None = None
_CLIENT_LOCK = threading.Lock()
_RACE_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="binance-race")


def _get_shared_client() -> httpx.Client:
    global _SHARED_CLIENT
    with _CLIENT_LOCK:
        if _SHARED_CLIENT is None or _SHARED_CLIENT.is_closed:
            _SHARED_CLIENT = httpx.Client(
                timeout=httpx.Timeout(connect=3.5, read=5.0, write=3.0, pool=3.0),
                limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
            )
        return _SHARED_CLIENT


def _request_one_host(
    http: httpx.Client,
    host: str,
    path: str,
    params: dict[str, str | int],
) -> list[list[Any]]:
    url = f"{host.rstrip('/')}{path}"
    resp = http.get(url, params=params)
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, list):
        raise ValueError(f"Unexpected Binance klines payload type: {type(payload)}")
    return payload


def _fetch_page(
    http: httpx.Client,
    hosts: tuple[str, ...],
    params: dict[str, str | int],
    *,
    path: str = "/api/v3/klines",
) -> list[list[Any]]:
    if len(hosts) == 1:
        return _request_one_host(http, hosts[0], path, params)

    # Race all mirrors on a persistent pool and return the fastest valid response
    # without waiting on slow mirrors to shut down.
    last_exc: Exception | None = None
    pending = {_RACE_POOL.submit(_request_one_host, http, h, path, params) for h in hosts}
    while pending:
        done, pending = wait(pending, return_when=FIRST_COMPLETED)
        for fut in done:
            try:
                result = fut.result()
                for rem in pending:
                    rem.cancel()
                return result
            except Exception as exc:
                last_exc = exc
    assert last_exc is not None
    raise last_exc


def fetch_rest_candles(
    venue_symbol: str,
    *,
    interval: str = "1m",
    venue: str = "binance_spot",
    limit: int | None = 1000,
    start_ms: int | None = None,
    end_ms: int | None = None,
    client: httpx.Client | None = None,
) -> pl.DataFrame:
    """Fetch live or historical Binance Spot/Futures klines at the requested interval."""
    sym = validate_venue_symbol(venue_symbol)
    is_futures = "futures" in venue
    hosts = BINANCE_FUTURES_HOSTS if is_futures else BINANCE_SPOT_HOSTS
    path = "/fapi/v1/klines" if is_futures else "/api/v3/klines"
    http = client or _get_shared_client()

    # Paginate full ranges when both endpoints are set and the span can exceed 1 page.
    if start_ms is not None and end_ms is not None and (limit is None or limit > 1000):
        target = min(limit, 5000) if limit is not None else 5000
        cursor = max(1, int(start_ms))
        end_i = int(end_ms)
        all_rows: list[list[Any]] = []
        while cursor <= end_i and len(all_rows) < target:
            page_limit = min(1000, max(10, target - len(all_rows)))
            page = _fetch_page(
                http,
                hosts,
                {
                    "symbol": sym,
                    "interval": interval,
                    "startTime": cursor,
                    "endTime": end_i,
                    "limit": page_limit,
                },
                path=path,
            )
            if not page:
                break
            all_rows.extend(page)
            last_open_ms = normalize_epoch_ms(int(page[-1][0]))
            next_cursor = last_open_ms + 1
            if next_cursor <= cursor or len(page) < page_limit:
                break
            cursor = next_cursor
        return parse_rest_klines(all_rows[:target], closed_before_ms=None)

    params: dict[str, str | int] = {
        "symbol": sym,
        "interval": interval,
        "limit": min(max(limit or 1000, 10), 1000),
    }
    if start_ms is not None and start_ms > 0:
        params["startTime"] = int(start_ms)
    if end_ms is not None and end_ms > 0:
        params["endTime"] = int(end_ms)

    rows = _fetch_page(http, hosts, params, path=path)
    return parse_rest_klines(rows, closed_before_ms=None)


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
