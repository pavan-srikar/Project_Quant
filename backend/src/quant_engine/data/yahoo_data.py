"""Key-free Yahoo Finance public market data client (India NSE/BSE, US Equities, Forex, Futures)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import polars as pl

from quant_engine.data.calendars import is_market_open, resolve_exchange_profile
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    RateLimitExceededError,
    empty_candles_df,
    validate_timeframe,
)
from quant_engine.data.resampler import resample_candles
from quant_engine.data.yahoo_auth import YAHOO_HOSTS, YAHOO_UA, append_crumb, get_yahoo_auth
from quant_engine.data.yahoo_cleaner import cleanup_yahoo_bars

_YAHOO_INTERVAL_MAP: dict[str, tuple[str, int | None]] = {
    "1m": ("1m", 7),
    "5m": ("5m", 60),
    "15m": ("15m", 60),
    "30m": ("30m", 60),
    "1h": ("60m", 730),
    "4h": ("60m", 730),
    "1d": ("1d", None),
    "1w": ("1wk", None),
}

_FX_CODES = ("EUR", "USD", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD", "INR", "SGD", "CNH")


@dataclass(frozen=True, slots=True)
class YahooChartResult:
    df: pl.DataFrame
    symbol: str
    exchange: str
    timezone: str
    asset_class: str
    delayed_minutes: int
    last_price: float | None
    depth_note: str | None
    source: str = "yahoo"


def normalize_yahoo_fx_symbol(symbol: str) -> str:
    """Normalize plain 6-letter FX pairs (EURUSD -> EURUSD=X) while preserving .NS/=X/^ etc."""
    s = symbol.strip().upper()
    if len(s) == 6 and s[:3] in _FX_CODES and s[3:] in _FX_CODES and "=" not in s and "." not in s:
        return f"{s}=X"
    return s


def is_fx_like_symbol(symbol: str) -> bool:
    s = symbol.strip().upper().removesuffix("=X")
    return (len(s) == 6 and s[:3] in _FX_CODES and s[3:] in _FX_CODES) or symbol.upper().endswith(
        "=X"
    )


def infer_yahoo_asset_class(symbol: str, quote_type: str = "") -> str:
    qt = quote_type.strip().upper()
    upper = symbol.strip().upper()
    if qt == "CURRENCY" or upper.endswith("=X"):
        return "forex"
    if qt in ("FUTURE", "INDEX") or upper.endswith("=F") or upper.startswith("^"):
        return "cfd"
    return "equities"


def _parse_retry_after(headers: httpx.Headers) -> int:
    raw = headers.get("retry-after") or headers.get("x-ratelimit-reset")
    if raw and raw.strip().isdigit():
        val = int(raw.strip())
        if val > 1_000_000_000:
            return max(5, val - int(datetime.now(tz=UTC).timestamp()))
        return max(5, val)
    return 60


def _yahoo_get_json(
    path_and_query: str, *, transport: httpx.BaseTransport | None = None
) -> dict[str, Any]:
    last_err: Exception = RuntimeError("Yahoo Finance request failed")
    headers = {"User-Agent": YAHOO_UA, "Accept": "application/json"}
    attempts = (0, 1) if transport is None else (0,)

    for attempt in attempts:
        cookies: dict[str, str] = {}
        req_path = path_and_query
        if transport is None:
            cookies, crumb = get_yahoo_auth(force_refresh=(attempt > 0))
            req_path = append_crumb(path_and_query, crumb)

        needs_auth_retry = False
        for host in YAHOO_HOSTS:
            try:
                with httpx.Client(
                    base_url=host,
                    headers=headers,
                    cookies=cookies or None,
                    timeout=12.0,
                    transport=transport,
                ) as c:
                    resp = c.get(req_path)
                if resp.status_code in (401, 403, 429):
                    if transport is None and attempt == 0:
                        needs_auth_retry = True
                        break
                    if resp.status_code == 429:
                        retry = _parse_retry_after(resp.headers)
                        raise RateLimitExceededError(
                            "yahoo",
                            retry_after_sec=retry,
                            message=f"Yahoo Finance rate limit hit — retry in {retry}s",
                        )
                    resp.raise_for_status()
                if resp.status_code in (400, 404, 422):
                    raise ValueError(
                        f"Yahoo Finance unavailable for {path_and_query}: HTTP {resp.status_code}"
                    )
                resp.raise_for_status()
                return dict(resp.json())
            except (RateLimitExceededError, ValueError):
                raise
            except httpx.HTTPError as exc:
                last_err = exc
        if not needs_auth_retry:
            break
    raise RuntimeError(f"Yahoo Finance unavailable across hosts: {last_err}")


def yahoo_search(
    query: str, *, limit: int = 20, transport: httpx.BaseTransport | None = None
) -> list[dict[str, Any]]:
    """Search Yahoo Finance public index (India .NS/.BO, US stocks, Forex =X, Futures =F)."""
    q = query.strip()
    if not q:
        return []
    query_param = httpx.QueryParams({"q": q})["q"]
    payload = _yahoo_get_json(
        f"/v1/finance/search?q={query_param}&quotesCount={min(limit, 30)}&newsCount=0",
        transport=transport,
    )
    out: list[dict[str, Any]] = []
    for item in payload.get("quotes", []):
        sym = str(item.get("symbol") or "").strip()
        if not sym:
            continue
        qt = str(item.get("quoteType") or "").upper()
        if qt in ("CRYPTOCURRENCY", "OPTION"):
            continue
        asset_class = infer_yahoo_asset_class(sym, qt)
        out.append(
            {
                "symbol": sym,
                "displayName": str(item.get("shortname") or item.get("longname") or sym),
                "exchange": str(item.get("exchDisp") or item.get("exchange") or ""),
                "assetClass": asset_class,
                "quoteType": qt,
            }
        )
    return out


def fetch_yahoo_bars(
    symbol: str,
    *,
    interval: str = "1d",
    start_ms: int | None = None,
    end_ms: int | None = None,
    transport: httpx.BaseTransport | None = None,
) -> YahooChartResult:
    """Fetch real OHLCV candles from Yahoo Finance /v8/finance/chart with honest limits."""
    tf = validate_timeframe(interval)
    y_interval, max_days = _YAHOO_INTERVAL_MAP[tf]
    now = datetime.now(tz=UTC)
    depth_note: str | None = None

    eff_end = datetime.fromtimestamp(end_ms / 1000.0, tz=UTC) if end_ms else now
    if max_days is not None:
        safe_days = max(1, max_days - 1)
        floor_dt = now - timedelta(days=safe_days)
        if start_ms is not None and datetime.fromtimestamp(start_ms / 1000.0, tz=UTC) < floor_dt:
            depth_note = (
                f"Yahoo Finance {tf} history caps at ~{max_days} days; "
                "switch to 1h (2y), 1d (Max), or Alpaca for US stocks since 2016."
            )
        if eff_end <= floor_dt:
            return YahooChartResult(
                df=empty_candles_df(),
                symbol=symbol.strip().upper(),
                exchange="YAHOO",
                timezone="UTC",
                asset_class=infer_yahoo_asset_class(symbol),
                delayed_minutes=0,
                last_price=None,
                depth_note=depth_note,
            )
        default_span = min(safe_days, 6 if tf == "1m" else 59 if max_days == 60 else 120)
        eff_start = (
            max(floor_dt, datetime.fromtimestamp(start_ms / 1000.0, tz=UTC))
            if start_ms
            else max(floor_dt, eff_end - timedelta(days=default_span))
        )
    else:
        eff_start = (
            datetime.fromtimestamp(start_ms / 1000.0, tz=UTC)
            if start_ms
            else eff_end - timedelta(days=3650)
        )

    if eff_end <= eff_start:
        eff_start = eff_end - timedelta(days=5)

    p1 = int(eff_start.timestamp())
    p2 = int(eff_end.timestamp())
    query_sym = symbol.strip().upper()
    qs = (
        f"/v8/finance/chart/{query_sym}"
        f"?interval={y_interval}&period1={p1}&period2={p2}&includePrePost=false"
    )
    try:
        payload = _yahoo_get_json(qs, transport=transport)
    except ValueError:
        if max_days is not None and start_ms is not None:
            return YahooChartResult(
                df=empty_candles_df(),
                symbol=query_sym,
                exchange="YAHOO",
                timezone="UTC",
                asset_class=infer_yahoo_asset_class(query_sym),
                delayed_minutes=0,
                last_price=None,
                depth_note=depth_note,
            )
        raise
    res_list = payload.get("chart", {}).get("result") or []
    if not res_list:
        err = (payload.get("chart", {}).get("error") or {}).get("description") or "No Yahoo data"
        raise ValueError(str(err))

    res = res_list[0]
    meta = dict(res.get("meta") or {})
    quote = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    timestamps = res.get("timestamp") or []
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    vols = quote.get("volume") or []

    qt = str(meta.get("instrumentType") or "").upper()
    is_currency = qt == "CURRENCY" or query_sym.endswith("=X")
    is_daily = tf in ("1d", "1w")

    raw_rows: list[dict[str, Any]] = []
    for i, ts_sec in enumerate(timestamps):
        if (
            i >= len(opens)
            or opens[i] is None
            or highs[i] is None
            or lows[i] is None
            or closes[i] is None
        ):
            continue
        dt = datetime.fromtimestamp(int(ts_sec), tz=UTC)
        if is_daily:
            dt = dt.replace(hour=0, minute=0, second=0, microsecond=0)
        # Yahoo appends a 0-volume live-quote bar stamped "now" even when period2
        # is in the past — drop anything beyond the requested window.
        if dt > eff_end:
            continue
        vol = float(vols[i]) if i < len(vols) and vols[i] is not None else 0.0
        c_val = float(closes[i])
        raw_rows.append(
            {
                "ts": dt,
                "open": float(opens[i]),
                "high": float(highs[i]),
                "low": float(lows[i]),
                "close": c_val,
                "volume": vol,
                "quote_volume": vol * c_val,
                "trade_count": 0,
            }
        )

    cleaned = cleanup_yahoo_bars(raw_rows, is_daily=is_daily, is_currency=is_currency)
    asset_class = infer_yahoo_asset_class(query_sym, qt)
    ex_profile = resolve_exchange_profile(query_sym, asset_class=asset_class)
    if not cleaned:
        df = empty_candles_df()
    else:
        df = (
            pl.DataFrame(cleaned)
            .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
            .select(list(CANDLE_COLUMNS))
            .unique(subset=["ts"], keep="last")
            .sort("ts")
        )
        if tf == "4h":
            df = resample_candles(df.lazy(), "4h", exchange_profile=ex_profile)

    raw_delay = int(meta.get("exchangeDataDelayedBy") or 0)
    if raw_delay <= 0 and ex_profile == "nse":
        raw_delay = 15
    elif raw_delay <= 0 and meta.get("regularMarketTime") is not None:
        if is_market_open(now, asset_class=asset_class, symbol=query_sym):
            lag_min = int((now.timestamp() - int(meta["regularMarketTime"])) // 60)
            if 3 <= lag_min <= 45:
                raw_delay = lag_min

    return YahooChartResult(
        df=df,
        symbol=str(meta.get("symbol") or query_sym),
        exchange=str(meta.get("fullExchangeName") or meta.get("exchangeName") or "YAHOO"),
        timezone=str(meta.get("exchangeTimezoneName") or "UTC"),
        asset_class=asset_class,
        delayed_minutes=max(0, raw_delay),
        last_price=float(meta["regularMarketPrice"])
        if meta.get("regularMarketPrice") is not None
        else None,
        depth_note=depth_note,
    )
