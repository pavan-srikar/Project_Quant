"""Yahoo 429 failover: cooldown gate plus Sina FX / NSE India key-free backups."""

from __future__ import annotations

import math
import threading
import time

import httpx
import polars as pl

from quant_engine.data.contracts import RateLimitExceededError
from quant_engine.data.groww_quote import fetch_groww_quote
from quant_engine.data.nse_bhavcopy import fetch_bhavcopy_bars
from quant_engine.data.nse_india import fetch_nse_bars, fetch_nse_quote, nse_symbol
from quant_engine.data.sina_fx import (
    fetch_sina_fx_bars,
    fetch_sina_fx_quote,
    sina_fx_code,
)
from quant_engine.data.yahoo_data import (
    YahooChartResult,
    fetch_yahoo_bars,
    infer_yahoo_asset_class,
    normalize_yahoo_fx_symbol,
)

_cooldown_lock = threading.Lock()
_yahoo_cooldown_until_mono = 0.0


def yahoo_cooldown_remaining() -> float:
    """Seconds left in the active Yahoo rate-limit cooldown (0 when clear)."""
    with _cooldown_lock:
        return max(0.0, _yahoo_cooldown_until_mono - time.monotonic())


def mark_yahoo_cooldown(retry_after_sec: int) -> None:
    """Park Yahoo for retry_after_sec so follow-up calls go straight to backup."""
    global _yahoo_cooldown_until_mono
    with _cooldown_lock:
        _yahoo_cooldown_until_mono = max(
            _yahoo_cooldown_until_mono, time.monotonic() + max(1, int(retry_after_sec))
        )


def clear_yahoo_cooldown() -> None:
    """Clear the Yahoo cooldown after a successful primary call."""
    global _yahoo_cooldown_until_mono
    with _cooldown_lock:
        _yahoo_cooldown_until_mono = 0.0


def _backup_bars(
    symbol: str,
    interval: str,
    start_ms: int | None,
    end_ms: int | None,
    transport: httpx.BaseTransport | None,
) -> tuple[str, pl.DataFrame] | None:
    if sina_fx_code(symbol) is not None:
        try:
            df = fetch_sina_fx_bars(
                symbol,
                interval=interval,
                start_ms=start_ms,
                end_ms=end_ms,
                transport=transport,
            )
            if not df.is_empty():
                return "sina_fx", df
        except Exception:
            pass
    if nse_symbol(symbol) is not None:
        fetchers = (("nse", fetch_nse_bars), ("nse_bhavcopy", fetch_bhavcopy_bars))
        for source, fetch in fetchers:
            try:
                df = fetch(
                    symbol,
                    interval=interval,
                    start_ms=start_ms,
                    end_ms=end_ms,
                    transport=transport,
                )
            except Exception:
                continue
            if not df.is_empty():
                return source, df
    return None


def _backup_result(
    y_sym: str,
    interval: str,
    start_ms: int | None,
    end_ms: int | None,
    transport: httpx.BaseTransport | None,
) -> YahooChartResult | None:
    hit = _backup_bars(y_sym, interval, start_ms, end_ms, transport)
    if hit is None:
        return None
    source, df = hit
    last_price: float | None = None
    if not df.is_empty():
        last_price = float(df.tail(1).item(0, "close"))
    return YahooChartResult(
        df=df,
        symbol=y_sym.strip().upper(),
        exchange="NSE" if source.startswith("nse") else source.upper(),
        timezone="UTC",
        asset_class=infer_yahoo_asset_class(y_sym),
        delayed_minutes=0,
        last_price=last_price,
        depth_note=f"Yahoo rate-limited — served from {source} backup",
        source=source,
    )


def fetch_yahoo_bars_with_backup(
    y_sym: str,
    *,
    interval: str,
    start_ms: int | None,
    end_ms: int | None,
    transport: httpx.BaseTransport | None = None,
) -> YahooChartResult:
    """Yahoo bars, failing over to Sina FX / NSE India on 429 or active cooldown."""
    remaining = yahoo_cooldown_remaining()
    if remaining > 0:
        backup = _backup_result(y_sym, interval, start_ms, end_ms, transport)
        if backup is not None:
            return backup
        raise RateLimitExceededError(
            "yahoo",
            retry_after_sec=max(5, math.ceil(remaining)),
            message=f"Yahoo Finance rate limit hit — retry in {max(5, math.ceil(remaining))}s",
        )
    try:
        result = fetch_yahoo_bars(
            y_sym, interval=interval, start_ms=start_ms, end_ms=end_ms, transport=transport
        )
    except RateLimitExceededError as exc:
        mark_yahoo_cooldown(exc.retry_after_sec)
        backup = _backup_result(y_sym, interval, start_ms, end_ms, transport)
        if backup is not None:
            return backup
        raise
    clear_yahoo_cooldown()
    return result


def _yahoo_quote(
    symbol: str, now_ms: int, transport: httpx.BaseTransport | None
) -> dict[str, float] | None:
    res = fetch_yahoo_bars(
        normalize_yahoo_fx_symbol(symbol),
        interval="1d",
        start_ms=now_ms - 10 * 86400_000,
        end_ms=now_ms,
        transport=transport,
    )
    df = res.df
    px = res.last_price
    if (px is None or px <= 0) and not df.is_empty():
        px = float(df.tail(1).item(0, "close"))
    if px is None or px <= 0:
        return None
    change = 0.0
    if df.height >= 2:
        prev = float(df.slice(-2, 1).item(0, "close"))
        if prev > 0:
            change = ((px - prev) / prev) * 100.0
    return {
        "bid": float(px),
        "ask": float(px),
        "price": float(px),
        "change24h": round(change, 4),
    }


def _backup_quote(symbol: str, transport: httpx.BaseTransport | None) -> dict[str, float] | None:
    if sina_fx_code(symbol) is not None:
        quote = fetch_sina_fx_quote(symbol, transport)
        if quote is not None:
            return quote
    if nse_symbol(symbol) is not None:
        try:
            quote = fetch_nse_quote(symbol, transport)
        except Exception:
            quote = None
        if quote is not None:
            return quote
        return fetch_groww_quote(symbol, transport)
    return None


def fetch_quote_with_backup(
    symbol: str, now_ms: int, transport: httpx.BaseTransport | None
) -> dict[str, float] | None:
    """Yahoo quote with cooldown-aware Sina FX / NSE India failover; None if all fail."""
    if yahoo_cooldown_remaining() <= 0:
        try:
            quote = _yahoo_quote(symbol, now_ms, transport)
        except RateLimitExceededError as exc:
            mark_yahoo_cooldown(exc.retry_after_sec)
        except Exception:
            quote = None
        else:
            if quote is not None:
                clear_yahoo_cooldown()
                return quote
    try:
        return _backup_quote(symbol, transport)
    except Exception:
        return None
