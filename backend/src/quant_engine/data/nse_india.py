"""Key-free NSE India public API fallback quotes and bars (Yahoo .NS failover)."""

from __future__ import annotations

import json
import threading
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import polars as pl

from quant_engine.data.contracts import CANDLE_COLUMNS, empty_candles_df
from quant_engine.data.resampler import resample_candles

NSE_REF = "https://www.nseindia.com/"
NSE_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_QUOTE_URL = "https://www.nseindia.com/api/quote-equity"
_CHART_URL = "https://www.nseindia.com/api/chart-databyindex"
_HIST_URL = "https://www.nseindia.com/api/historical/cm/equity"

_cookie_lock = threading.Lock()
_cookie_cache: tuple[str, float] | None = None
_COOKIE_TTL_SEC = 600.0
_NSE_INTERVALS = frozenset({"1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"})


def nse_symbol(symbol: str) -> str | None:
    """Return the NSE trading symbol for a Yahoo '.NS' ticker, else None."""
    s = symbol.strip().upper()
    if not s.endswith(".NS"):
        return None
    code = s[:-3]
    return code if code and code.isalnum() else None


def _headers() -> dict[str, str]:
    return {
        "User-Agent": NSE_UA,
        "Accept": "application/json,text/plain,*/*",
        "Referer": NSE_REF,
        "Accept-Language": "en-US,en;q=0.9",
    }


def _num(raw: Any) -> float:
    try:
        return float(str(raw).replace(",", "").strip())
    except (TypeError, ValueError):
        return 0.0


def _refresh_cookies(transport: httpx.BaseTransport | None) -> str:
    global _cookie_cache
    try:
        with httpx.Client(transport=transport, timeout=10.0, follow_redirects=True) as client:
            client.get(NSE_REF, headers={"User-Agent": NSE_UA, "Accept": "text/html"})
            cookie = "; ".join(f"{k}={v}" for k, v in client.cookies.items())
    except httpx.HTTPError:
        return ""
    import time as _time

    with _cookie_lock:
        _cookie_cache = (cookie, _time.monotonic())
    return cookie


def _cached_cookie(transport: httpx.BaseTransport | None) -> str:
    import time as _time

    with _cookie_lock:
        if _cookie_cache is not None and (_time.monotonic() - _cookie_cache[1]) < _COOKIE_TTL_SEC:
            return _cookie_cache[0]
    return ""


def reset_nse_cookies() -> None:
    """Clear the cached NSE session cookie (used by tests)."""
    global _cookie_cache
    with _cookie_lock:
        _cookie_cache = None


def _get_json(
    url: str, params: dict[str, str] | None, transport: httpx.BaseTransport | None
) -> Any:
    cookie = _cached_cookie(transport)
    with httpx.Client(transport=transport, timeout=12.0, follow_redirects=True) as client:
        headers = _headers()
        if cookie:
            headers["Cookie"] = cookie
        resp = client.get(url, params=params, headers=headers)
        if resp.status_code in (401, 403):
            cookie = _refresh_cookies(transport)
            headers = _headers()
            if cookie:
                headers["Cookie"] = cookie
            resp = client.get(url, params=params, headers=headers)
        resp.raise_for_status()
        return resp.json()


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


def _make_row(
    ts: datetime, o: float, h: float, low: float, c: float, v: float = 0.0
) -> dict[str, Any]:
    return {
        "ts": ts,
        "open": o,
        "high": h,
        "low": low,
        "close": c,
        "volume": v,
        "quote_volume": v * c,
        "trade_count": 0,
    }


def _bucket_points(points: list[list[Any]], interval_ms: int) -> list[dict[str, Any]]:
    buckets: dict[int, list[float]] = {}
    for pt in points:
        if not isinstance(pt, list) or len(pt) < 2:
            continue
        ts_ms = int(_num(pt[0]))
        price = _num(pt[1])
        if ts_ms <= 0 or price <= 0:
            continue
        bucket = (ts_ms // interval_ms) * interval_ms
        buckets.setdefault(bucket, []).append(price)
    rows: list[dict[str, Any]] = []
    for bucket in sorted(buckets):
        prices = buckets[bucket]
        rows.append(
            _make_row(
                datetime.fromtimestamp(bucket / 1000.0, tz=UTC),
                prices[0],
                max(prices),
                min(prices),
                prices[-1],
            )
        )
    return rows


def _intraday_rows(code: str, transport: httpx.BaseTransport | None) -> list[dict[str, Any]]:
    payload = _get_json(_CHART_URL, {"index": code, "indices": "false"}, transport)
    points = payload.get("grapthData") if isinstance(payload, dict) else None
    if not isinstance(points, list):
        return []
    return _bucket_points(points, 60_000)


def _daily_rows(
    code: str,
    start_ms: int | None,
    end_ms: int | None,
    transport: httpx.BaseTransport | None,
) -> list[dict[str, Any]]:
    end_dt = datetime.fromtimestamp((end_ms or _now_ms()) / 1000.0, tz=UTC)
    start_dt = (
        datetime.fromtimestamp(start_ms / 1000.0, tz=UTC)
        if start_ms is not None
        else end_dt - timedelta(days=365)
    )
    rows: list[dict[str, Any]] = []
    cursor = start_dt
    while cursor <= end_dt:
        chunk_end = min(cursor + timedelta(days=300), end_dt)
        payload = _get_json(
            _HIST_URL,
            {
                "symbol": code,
                "series": '["EQ"]',
                "from": cursor.strftime("%d-%m-%Y"),
                "to": chunk_end.strftime("%d-%m-%Y"),
                "csv": "false",
            },
            transport,
        )
        items = payload.get("data") if isinstance(payload, dict) else None
        for it in items if isinstance(items, list) else []:
            if not isinstance(it, dict):
                continue
            ts_raw = str(it.get("CH_TIMESTAMP") or "").strip()[:10]
            try:
                ts = datetime.strptime(ts_raw, "%Y-%m-%d").replace(tzinfo=UTC)
            except ValueError:
                continue
            o = _num(it.get("CH_OPENING_PRICE"))
            h = _num(it.get("CH_TRADE_HIGH_PRICE"))
            low = _num(it.get("CH_TRADE_LOW_PRICE"))
            c = _num(it.get("CH_CLOSING_PRICE"))
            if o <= 0 or h <= 0 or low <= 0 or c <= 0:
                continue
            rows.append(_make_row(ts, o, h, low, c, _num(it.get("CH_TOT_TRADED_QTY"))))
        cursor = chunk_end + timedelta(days=1)
    return rows


def _now_ms() -> int:
    return int(datetime.now(tz=UTC).timestamp() * 1000)


def fetch_nse_bars(
    symbol: str,
    *,
    interval: str = "1d",
    start_ms: int | None = None,
    end_ms: int | None = None,
    transport: httpx.BaseTransport | None = None,
) -> pl.DataFrame:
    """Fetch NSE India bars for a '.NS' symbol; empty df when unsupported/unavailable."""
    code = nse_symbol(symbol)
    if code is None or interval not in _NSE_INTERVALS:
        return empty_candles_df()
    rows: list[dict[str, Any]]
    resample_to: str | None = None
    if interval in ("1d", "1w"):
        rows = _daily_rows(code, start_ms, end_ms, transport)
        resample_to = "1w" if interval == "1w" else None
    else:
        rows = _intraday_rows(code, transport)
        resample_to = None if interval == "1m" else interval
    df = _rows_to_df(rows)
    if df.is_empty():
        return df
    if start_ms is not None:
        df = df.filter(pl.col("ts") >= datetime.fromtimestamp(start_ms / 1000.0, tz=UTC))
    if end_ms is not None:
        df = df.filter(pl.col("ts") <= datetime.fromtimestamp(end_ms / 1000.0, tz=UTC))
    if resample_to is not None:
        df = resample_candles(df.lazy(), resample_to, exchange_profile="nse")
        if df.is_empty():
            return empty_candles_df()
    return df if not df.is_empty() else empty_candles_df()


def fetch_nse_quote(
    symbol: str, transport: httpx.BaseTransport | None = None
) -> dict[str, float] | None:
    """Fetch one NSE quote -> {price, bid, ask, change24h} or None."""
    code = nse_symbol(symbol)
    if code is None:
        return None
    try:
        payload = _get_json(_QUOTE_URL, {"symbol": code}, transport)
    except (httpx.HTTPError, ValueError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    info = payload.get("priceInfo")
    if not isinstance(info, dict):
        return None
    last = _num(info.get("lastPrice"))
    prev = _num(info.get("previousClose"))
    if last <= 0:
        return None
    change = _num(info.get("pChange"))
    if change == 0.0 and prev > 0:
        change = ((last - prev) / prev) * 100.0
    return {
        "price": last,
        "bid": last,
        "ask": last,
        "change24h": round(change, 4),
    }
