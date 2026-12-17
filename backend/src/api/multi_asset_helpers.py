"""Shared helpers for multi-asset routing: Alpaca credential resolution, MT5/Yahoo loaders, 429."""

from __future__ import annotations

import os
import time
from datetime import UTC, datetime

import httpx
import polars as pl
from fastapi import HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.market_cache import cached_rest_candles
from brokers.credentials import decrypt_credentials
from brokers.mt5_adapter import MT5BridgeAdapter, MT5BridgeError
from quant_engine.data.contracts import (
    VENUE_ALPACA_STOCKS,
    VENUE_MT5,
    VENUE_YAHOO,
    RateLimitExceededError,
)
from quant_engine.data.yahoo_data import (
    YahooChartResult,
    fetch_yahoo_bars,
    is_fx_like_symbol,
    normalize_yahoo_fx_symbol,
)
from quant_engine.db.models import BrokerCredentialRow, Instrument


def raise_rate_limit_http(exc: RateLimitExceededError) -> None:
    """Raise structured HTTP 429 payload so frontend renders reset countdown banner."""
    raise HTTPException(
        status_code=429,
        detail={
            "error": "rate_limit",
            "provider": exc.provider,
            "retry_after_sec": exc.retry_after_sec,
            "reset_at_iso": exc.reset_at_iso,
            "message": str(exc),
        },
    ) from exc


def resolve_alpaca_credentials(session: Session | None) -> tuple[str | None, str | None]:
    """Resolve Alpaca key/secret from env vars or encrypted Postgres broker_credentials."""
    env_k = os.environ.get("APCA_API_KEY_ID", "").strip()
    env_s = os.environ.get("APCA_API_SECRET_KEY", "").strip()
    if env_k and env_s:
        return env_k, env_s
    if session is None:
        return None, None
    row = (
        session.execute(
            select(BrokerCredentialRow)
            .where(BrokerCredentialRow.venue == VENUE_ALPACA_STOCKS)
            .order_by(BrokerCredentialRow.created_at.desc())
        )
        .scalars()
        .first()
    )
    if row is None:
        return None, None
    try:
        return decrypt_credentials(row.encrypted_payload)
    except Exception:
        return None, None


def infer_non_binance_route(symbol: str, inst: Instrument | None) -> tuple[str, str, str] | None:
    """Return (venue, venue_symbol, asset_class) when symbol belongs to Forex/Equities/CFD."""
    upper = symbol.strip().upper()
    if inst is not None and inst.venue in (VENUE_MT5, VENUE_ALPACA_STOCKS, VENUE_YAHOO):
        return inst.venue, inst.venue_symbol, inst.asset_class
    if inst is None:
        if upper.endswith((".NS", ".BO", "=X", "=F")) or upper.startswith("^"):
            ac = (
                "forex"
                if upper.endswith("=X")
                else ("cfd" if upper.endswith("=F") or upper.startswith("^") else "equities")
            )
            return VENUE_YAHOO, upper, ac
        if is_fx_like_symbol(upper):
            return VENUE_MT5, upper, "forex"
        if upper.isalpha() and 1 <= len(upper) <= 5:
            return VENUE_ALPACA_STOCKS, upper, "equities"
    return None


def try_mt5_live_bars(
    request: Request,
    session: Session,
    symbol: str,
    interval: str,
    limit: int | None,
) -> pl.DataFrame | None:
    row = (
        session.execute(
            select(BrokerCredentialRow)
            .where(BrokerCredentialRow.venue == VENUE_MT5)
            .order_by(BrokerCredentialRow.created_at.desc())
        )
        .scalars()
        .first()
    )
    if row is None:
        return None
    transport = getattr(request.app.state, "mt5_transport", None)
    if not request.app.state.config.enable_upstream_rest and transport is None:
        return None
    try:
        base_url, token = decrypt_credentials(row.encrypted_payload)
        adapter = MT5BridgeAdapter(base_url, token, timeout=2.5, transport=transport)
        df, _ = adapter.get_bars_df(symbol, interval=interval, limit=limit or 500)
        return df if not df.is_empty() else None
    except (MT5BridgeError, httpx.HTTPError, ValueError):
        return None


_YAHOO_META_CACHE: dict[
    tuple[str, str, str, int | None, int | None],
    tuple[str, str, str, int, float | None, str | None],
] = {}


def yahoo_fetch_cached(
    request: Request,
    y_sym: str,
    tf: str,
    start_ms: int | None,
    end_ms: int | None,
) -> YahooChartResult:
    transport = getattr(request.app.state, "yahoo_transport", None)
    if not request.app.state.config.enable_upstream_rest and transport is None:
        return YahooChartResult(
            df=pl.DataFrame(),
            symbol=y_sym,
            exchange="YAHOO",
            timezone="UTC",
            asset_class="equities",
            delayed_minutes=0,
            last_price=None,
            depth_note=None,
        )
    key = ("yahoo", y_sym, tf, start_ms, end_ms)
    result_box: list[YahooChartResult] = []

    def _run() -> pl.DataFrame:
        res = fetch_yahoo_bars(
            y_sym, interval=tf, start_ms=start_ms, end_ms=end_ms, transport=transport
        )
        result_box.append(res)
        if len(_YAHOO_META_CACHE) > 256:
            _YAHOO_META_CACHE.clear()
        _YAHOO_META_CACHE[key] = (
            res.exchange,
            res.timezone,
            res.asset_class,
            res.delayed_minutes,
            res.last_price,
            res.depth_note,
        )
        return res.df

    try:
        df = cached_rest_candles(key, 20.0, _run)
    except RateLimitExceededError as exc:
        raise_rate_limit_http(exc)
    if result_box:
        return result_box[0]
    exch, tz, ac, delayed, last_px, note = _YAHOO_META_CACHE.get(
        key, ("YAHOO", "UTC", "equities", 0, None, None)
    )
    return YahooChartResult(
        df=df,
        symbol=y_sym,
        exchange=exch,
        timezone=tz,
        asset_class=ac,
        delayed_minutes=delayed,
        last_price=last_px,
        depth_note=note,
    )


_QUOTE_CACHE: dict[str, tuple[float, dict[str, float]]] = {}


def fetch_multi_asset_quotes(request: Request, symbols: list[str]) -> dict[str, dict[str, float]]:
    """Fetch 60s-cached price + daily % change for non-crypto watchlist symbols."""
    transport = getattr(request.app.state, "yahoo_transport", None)
    if not request.app.state.config.enable_upstream_rest and transport is None:
        return {}
    now_mono = time.monotonic()
    now_ms = int(datetime.now(tz=UTC).timestamp() * 1000)
    out: dict[str, dict[str, float]] = {}
    for raw in symbols[:20]:
        sym = raw.strip().upper()
        if not sym:
            continue
        cached = _QUOTE_CACHE.get(sym)
        if cached and (now_mono - cached[0]) < 60.0:
            out[sym] = cached[1]
            continue
        y_sym = normalize_yahoo_fx_symbol(sym)
        try:
            res = fetch_yahoo_bars(
                y_sym,
                interval="1d",
                start_ms=now_ms - 10 * 86400_000,
                end_ms=now_ms,
                transport=transport,
            )
            df = res.df
            px = res.last_price
            if (px is None or px <= 0) and not df.is_empty():
                px = float(df.tail(1).item(0, "close"))
            if px is not None and px > 0:
                chg = 0.0
                if df.height >= 2:
                    prev = float(df.slice(-2, 1).item(0, "close"))
                    if prev > 0:
                        chg = ((px - prev) / prev) * 100.0
                q = {
                    "bid": float(px),
                    "ask": float(px),
                    "price": float(px),
                    "change24h": round(chg, 4),
                }
                if len(_QUOTE_CACHE) > 256:
                    _QUOTE_CACHE.clear()
                _QUOTE_CACHE[sym] = (now_mono, q)
                request.app.state.ws_hub.publish_tick(sym, float(px), float(px), now_ms)
                out[sym] = q
        except RateLimitExceededError:
            break
        except Exception:
            continue
    return out
