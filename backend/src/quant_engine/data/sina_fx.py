"""Key-free Sina FX fallback quotes and bars (used only when Yahoo rate-limits)."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import polars as pl

from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    empty_candles_df,
)
from quant_engine.data.resampler import resample_candles

SINA_REF = "https://finance.sina.com.cn"
SINA_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0 Safari/537.36"
)
_QUOTE_URL = "https://hq.sinajs.cn/list="
_MIN_URL = (
    "https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_x=/"
    "NewForexService.getMinKline"
)
_DAY_URL = (
    "https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_x=/"
    "NewForexService.getDayKLine"
)
_FX_CODES = frozenset(
    {"EUR", "USD", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD", "INR", "SGD", "CNH", "HKD"}
)
_HQ_RE = re.compile(r'var hq_str_([^=]+)="(.*)";?')
_MINUTE_SCALES = {"5m": 5, "15m": 15, "30m": 30, "1h": 60}
_BEIJING = ZoneInfo("Asia/Shanghai")


def sina_fx_code(symbol: str) -> str | None:
    """Map a Yahoo-style FX symbol ('EURUSD=X' or 'EURUSD') to Sina's 'eurusd'."""
    s = symbol.strip().upper().removesuffix("=X")
    if len(s) == 6 and s[:3] in _FX_CODES and s[3:] in _FX_CODES:
        return s.lower()
    return None


def _headers() -> dict[str, str]:
    return {"User-Agent": SINA_UA, "Referer": SINA_REF, "Accept": "*/*"}


def _decode_gbk(resp: httpx.Response) -> str:
    try:
        return resp.content.decode("gbk")
    except UnicodeDecodeError:
        return resp.text


def _num(raw: Any) -> float:
    try:
        return float(str(raw).replace(",", "").strip())
    except (TypeError, ValueError):
        return 0.0


def _unwrap_jsonp(text: str) -> str:
    s = text.strip()
    marker = s.find("*/")
    if marker >= 0:
        s = s[marker + 2 :].strip()
    s = s.rstrip(";").strip()
    i, j = s.find("("), s.rfind(")")
    if i >= 0 and j > i and s.endswith(")"):
        s = s[i + 1 : j]
    return s.strip()


def parse_sina_fx_quotes(text: str) -> dict[str, dict[str, float]]:
    """Parse hq.sinajs.cn FX lines -> {'fx_seurusd': {price, bid, ask, change24h}}."""
    out: dict[str, dict[str, float]] = {}
    for line in text.splitlines():
        m = _HQ_RE.search(line.strip())
        if not m:
            continue
        fields = m.group(2).split(",")
        if len(fields) < 17:
            continue
        prev = _num(fields[3])
        last = _num(fields[8])
        if last <= 0:
            continue
        pct_raw = fields[10] if len(fields) > 10 else ""
        if pct_raw.strip():
            change = _num(pct_raw)
        else:
            change = ((last - prev) / prev) * 100.0 if prev > 0 else 0.0
        out[m.group(1).strip().lower()] = {
            "price": last,
            "bid": last,
            "ask": last,
            "change24h": round(change, 4),
        }
    return out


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


def _make_row(ts: datetime, o: float, h: float, low: float, c: float) -> dict[str, Any]:
    return {
        "ts": ts,
        "open": o,
        "high": h,
        "low": low,
        "close": c,
        "volume": 0.0,
        "quote_volume": 0.0,
        "trade_count": 0,
    }


def _fetch_minutes(
    code: str,
    scale_min: int,
    transport: httpx.BaseTransport | None,
) -> list[dict[str, Any]]:
    params = {"symbol": f"fx_s{code}", "scale": str(scale_min), "datalen": "1000"}
    with httpx.Client(transport=transport, timeout=10.0) as client:
        resp = client.get(_MIN_URL, params=params, headers=_headers())
        resp.raise_for_status()
    raw = _unwrap_jsonp(resp.text)
    try:
        items = json.loads(raw) if raw else []
    except json.JSONDecodeError:
        return []
    rows: list[dict[str, Any]] = []
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict):
            continue
        try:
            end_local = datetime.strptime(str(it.get("d", "")), "%Y-%m-%d %H:%M:%S").replace(
                tzinfo=_BEIJING
            )
        except ValueError:
            continue
        o, h, low, c = (_num(it.get(k)) for k in ("o", "h", "l", "c"))
        if o <= 0 or h <= 0 or low <= 0 or c <= 0:
            continue
        ts = (end_local - timedelta(minutes=scale_min)).astimezone(UTC)
        rows.append(_make_row(ts, o, h, low, c))
    return rows


def _fetch_days(code: str, transport: httpx.BaseTransport | None) -> list[dict[str, Any]]:
    with httpx.Client(transport=transport, timeout=10.0) as client:
        resp = client.get(_DAY_URL, params={"symbol": code}, headers=_headers())
        resp.raise_for_status()
    body = resp.text
    start, end = body.find('("'), body.rfind('")')
    if start < 0 or end <= start:
        return []
    rows: list[dict[str, Any]] = []
    for chunk in body[start + 2 : end].split("|"):
        fields = [f.strip() for f in chunk.strip().strip(",").split(",")]
        if len(fields) < 5:
            continue
        try:
            ts = datetime.strptime(fields[0], "%Y-%m-%d").replace(tzinfo=UTC)
        except ValueError:
            continue
        o, low, high, close = (_num(fields[i]) for i in range(1, 5))
        if o <= 0 or low <= 0 or high <= 0 or close <= 0:
            continue
        rows.append(_make_row(ts, o, high, low, close))
    return rows


def fetch_sina_fx_bars(
    symbol: str,
    *,
    interval: str = "1d",
    start_ms: int | None = None,
    end_ms: int | None = None,
    transport: httpx.BaseTransport | None = None,
) -> pl.DataFrame:
    """Fetch Sina FX bars for a Yahoo-style pair symbol; empty df when unsupported."""
    code = sina_fx_code(symbol)
    if code is None:
        return empty_candles_df()

    rows: list[dict[str, Any]]
    resample_to: str | None = None
    if interval in _MINUTE_SCALES:
        rows = _fetch_minutes(code, _MINUTE_SCALES[interval], transport)
    elif interval == "4h":
        rows = _fetch_minutes(code, 60, transport)
        resample_to = "4h"
    elif interval == "1d":
        rows = _fetch_days(code, transport)
    elif interval == "1w":
        rows = _fetch_days(code, transport)
        resample_to = "1w"
    else:
        return empty_candles_df()

    df = _rows_to_df(rows)
    if df.is_empty():
        return df
    if start_ms is not None:
        df = df.filter(pl.col("ts") >= datetime.fromtimestamp(start_ms / 1000.0, tz=UTC))
    if end_ms is not None:
        df = df.filter(pl.col("ts") <= datetime.fromtimestamp(end_ms / 1000.0, tz=UTC))
    if resample_to is not None:
        df = resample_candles(df.lazy(), resample_to, exchange_profile="forex")
        if df.is_empty():
            return empty_candles_df()
    return df if not df.is_empty() else empty_candles_df()


def fetch_sina_fx_quote(
    symbol: str, transport: httpx.BaseTransport | None = None
) -> dict[str, float] | None:
    """Fetch one Sina FX quote -> {price, bid, ask, change24h} or None."""
    code = sina_fx_code(symbol)
    if code is None:
        return None
    try:
        with httpx.Client(transport=transport, timeout=10.0) as client:
            resp = client.get(_QUOTE_URL + f"fx_s{code}", headers=_headers())
            resp.raise_for_status()
        quotes = parse_sina_fx_quotes(_decode_gbk(resp))
        return quotes.get(f"fx_s{code}")
    except httpx.HTTPError:
        return None
