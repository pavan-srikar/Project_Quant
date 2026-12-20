"""Multi-asset candle routing (MT5 -> Yahoo FX fallback, Alpaca IEX/SIP, Yahoo)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import polars as pl
from fastapi import Request
from sqlalchemy.orm import Session

from api.market_cache import cached_load_candles, cached_rest_candles
from api.multi_asset_helpers import (
    infer_non_binance_route,
    raise_rate_limit_http,
    resolve_alpaca_credentials,
    try_mt5_live_bars,
    yahoo_fetch_cached,
)
from quant_engine.data.alpaca_data import (
    AlpacaFeed,
    AlpacaFeedError,
    fetch_alpaca_bars,
    verify_alpaca_feed_policy,
)
from quant_engine.data.contracts import (
    VENUE_ALPACA_STOCKS,
    VENUE_MT5,
    VENUE_YAHOO,
    RateLimitExceededError,
)
from quant_engine.data.corporate_actions import apply_corporate_actions, load_corporate_actions
from quant_engine.data.reader import load_candles
from quant_engine.data.yahoo_data import (
    YahooChartResult,
    normalize_yahoo_fx_symbol,
)

__all__ = [
    "infer_non_binance_route",
    "load_multi_asset_candles",
    "raise_rate_limit_http",
    "resolve_alpaca_credentials",
]


def _yahoo_meta(y_res: YahooChartResult, yahoo_label: str, backup_label: str) -> dict[str, Any]:
    """Feed metadata for a Yahoo result or its Sina FX / NSE India backup."""
    is_backup = y_res.source != "yahoo"
    return {
        "provider": y_res.source if is_backup else VENUE_YAHOO,
        "feedLabel": backup_label if is_backup else yahoo_label,
        "delayedMinutes": y_res.delayed_minutes,
        "hasLiveStream": False,
        "depthNote": y_res.depth_note,
    }


def load_multi_asset_candles(
    request: Request,
    session: Session,
    data_dir: Path,
    *,
    venue: str,
    venue_symbol: str,
    asset_class: str,
    interval: str,
    limit: int | None,
    start_ms: int | None,
    end_ms: int | None,
    alpaca_feed: str,
) -> tuple[pl.DataFrame, dict[str, Any]]:
    """Route non-Binance candles: MT5 first -> Yahoo FX; Alpaca IEX/SIP or Yahoo equities."""
    start_ts = datetime.fromtimestamp(start_ms / 1000.0, tz=UTC) if start_ms is not None else None
    end_ts = datetime.fromtimestamp(end_ms / 1000.0, tz=UTC) if end_ms is not None else None

    if venue == VENUE_MT5 or asset_class == "forex":
        mt5_sym = venue_symbol.upper().removesuffix("=X")
        df = load_candles(
            data_dir, mt5_sym, interval=interval, venue=VENUE_MT5, start_ts=start_ts, end_ts=end_ts
        )
        if df.is_empty():
            live_df = try_mt5_live_bars(request, session, mt5_sym, interval, limit)
            if live_df is not None:
                df = live_df
        if not df.is_empty():
            if start_ts is not None:
                df = df.filter(pl.col("ts") >= start_ts)
            if end_ts is not None:
                df = df.filter(pl.col("ts") <= end_ts)
            return df, {
                "provider": VENUE_MT5,
                "feedLabel": "MT5 Native",
                "delayedMinutes": 0,
                "hasLiveStream": True,
                "depthNote": None,
            }

        y_sym = normalize_yahoo_fx_symbol(mt5_sym)
        y_res = yahoo_fetch_cached(request, y_sym, interval, start_ms, end_ms)
        return y_res.df, _yahoo_meta(y_res, "Yahoo FX (MT5 fallback)", "Sina FX (Yahoo fallback)")

    if venue == VENUE_ALPACA_STOCKS:
        feed: AlpacaFeed = "sip" if alpaca_feed.strip().lower() == "sip" else "iex"
        key, sec = resolve_alpaca_credentials(session)
        alp_transport = getattr(request.app.state, "alpaca_transport", None)
        use_live_alpaca = bool(
            key
            and sec
            and (request.app.state.config.enable_upstream_rest or alp_transport is not None)
        )
        df = cached_load_candles(
            data_dir, venue_symbol, interval=interval, venue=VENUE_ALPACA_STOCKS
        )
        if start_ts is not None:
            df = df.filter(pl.col("ts") >= start_ts)
        if end_ts is not None:
            df = df.filter(pl.col("ts") <= end_ts)

        meta: dict[str, Any] = {
            "provider": VENUE_ALPACA_STOCKS,
            "feedLabel": "Delayed · 15m (Full SIP)" if feed == "sip" else "Live · IEX",
            "delayedMinutes": 15 if feed == "sip" else 0,
            "hasLiveStream": feed == "iex" and use_live_alpaca,
            "depthNote": None,
        }
        if use_live_alpaca and (df.is_empty() or end_ms is None):
            assert key is not None and sec is not None
            eff_end = end_ts or datetime.now(tz=UTC)
            eff_start = start_ts or (
                eff_end - timedelta(days=365 if interval in ("1d", "1w") else 30)
            )
            policy = verify_alpaca_feed_policy(
                feed, allow_delayed_sip=(feed == "sip"), api_key=key, api_secret=sec
            )
            if policy.permitted:
                try:
                    df = cached_rest_candles(
                        (
                            "alpaca",
                            venue_symbol,
                            interval,
                            feed,
                            int(eff_start.timestamp()) // 60,
                            int(eff_end.timestamp()) // 60,
                        ),
                        20.0,
                        lambda: fetch_alpaca_bars(
                            venue_symbol,
                            start_ts=eff_start,
                            end_ts=eff_end,
                            interval=interval,
                            feed=feed,
                            allow_delayed_sip=(feed == "sip"),
                            api_key=key,
                            api_secret=sec,
                            transport=alp_transport,
                        ),
                    )
                    meta["delayedMinutes"] = policy.delayed_minutes
                except RateLimitExceededError as exc:
                    raise_rate_limit_http(exc)
                except (AlpacaFeedError, httpx.HTTPError):
                    pass

        if df.is_empty() and (
            request.app.state.config.enable_upstream_rest
            or getattr(request.app.state, "yahoo_transport", None) is not None
        ):
            y_res = yahoo_fetch_cached(request, venue_symbol.upper(), interval, start_ms, end_ms)
            df = y_res.df
            meta = _yahoo_meta(y_res, "Yahoo Equities", "NSE India (Yahoo fallback)")

        splits, divs = load_corporate_actions(data_dir, venue_symbol)
        if not df.is_empty() and (splits or divs):
            df = apply_corporate_actions(df, splits, divs, mode="split_and_dividend")
        return df, meta

    df = load_candles(
        data_dir,
        venue_symbol,
        interval=interval,
        venue=VENUE_YAHOO,
        start_ts=start_ts,
        end_ts=end_ts,
    )
    y_meta: dict[str, Any] = {
        "provider": VENUE_YAHOO,
        "feedLabel": "Yahoo Finance",
        "delayedMinutes": 0,
        "hasLiveStream": False,
        "depthNote": None,
    }
    if df.is_empty() or end_ms is None:
        y_res = yahoo_fetch_cached(request, venue_symbol.upper(), interval, start_ms, end_ms)
        if not y_res.df.is_empty():
            df = y_res.df
        y_meta = _yahoo_meta(y_res, "Yahoo Finance", "NSE India (Yahoo fallback)")
    if asset_class == "equities" and not df.is_empty():
        splits, divs = load_corporate_actions(data_dir, venue_symbol)
        if splits or divs:
            df = apply_corporate_actions(df, splits, divs, mode="split_and_dividend")
    return df, y_meta
