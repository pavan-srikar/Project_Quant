"""Alpaca Data API v2 ingestion & explicit IEX vs SIP free-tier policy verification."""

from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

import httpx
import polars as pl

from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    VENUE_ALPACA_STOCKS,
    RateLimitExceededError,
    empty_candles_df,
    raw_month_parquet_path,
    validate_timeframe,
    validate_venue_symbol,
)

ALPACA_DATA_URL = "https://data.alpaca.markets"

AlpacaFeed = Literal["iex", "sip"]

_ALPACA_TIMEFRAME_MAP: dict[str, str] = {
    "1m": "1Min",
    "5m": "5Min",
    "15m": "15Min",
    "30m": "30Min",
    "1h": "1Hour",
    "4h": "4Hour",
    "1d": "1Day",
    "1w": "1Week",
}


class AlpacaFeedError(ValueError):
    """Raised on unsupported Alpaca feeds or SIP subscription mismatch."""


@dataclass(frozen=True, slots=True)
class AlpacaFeedPolicy:
    feed: AlpacaFeed
    tier_required: str
    coverage_note: str
    auctions_included: bool
    permitted: bool
    reason: str
    delayed_minutes: int = 0


def verify_alpaca_feed_policy(
    feed: str,
    *,
    has_paid_sip: bool = False,
    allow_delayed_sip: bool = False,
    api_key: str | None = None,
    api_secret: str | None = None,
) -> AlpacaFeedPolicy:
    """Verify Alpaca IEX (free live) vs SIP (paid live or 15m-delayed free) policy."""
    normalized = feed.strip().lower()
    if normalized not in ("iex", "sip"):
        raise AlpacaFeedError(f"Unsupported Alpaca feed '{feed}'; expected 'iex' or 'sip'")

    key = (api_key if api_key is not None else os.environ.get("APCA_API_KEY_ID", "")).strip()
    sec = (
        api_secret if api_secret is not None else os.environ.get("APCA_API_SECRET_KEY", "")
    ).strip()
    has_keys = bool(key and sec)

    if normalized == "iex":
        return AlpacaFeedPolicy(
            feed="iex",
            tier_required="free",
            coverage_note=(
                "IEX single-exchange feed (~2-3% of US equity volume); NYSE/NASDAQ opening/closing "
                "auctions and dark-pool prints are excluded."
            ),
            auctions_included=False,
            permitted=True,
            reason="Verified free-tier IEX policy"
            if has_keys
            else "IEX policy verified (API keys required for live fetch)",
            delayed_minutes=0,
        )

    if has_paid_sip:
        return AlpacaFeedPolicy(
            feed="sip",
            tier_required="market_data_plus",
            coverage_note="Full consolidated US SIP tape across all exchanges including auctions.",
            auctions_included=True,
            permitted=True,
            reason="SIP enabled via paid Market Data Plus flag",
            delayed_minutes=0,
        )

    return AlpacaFeedPolicy(
        feed="sip",
        tier_required="free_delayed" if allow_delayed_sip else "market_data_plus",
        coverage_note=(
            "Full consolidated US SIP tape across all exchanges "
            "(15-min mandatory delay on free Basic plan)."
            if allow_delayed_sip
            else "Full consolidated US SIP tape across all exchanges including auctions."
        ),
        auctions_included=True,
        permitted=allow_delayed_sip,
        reason=(
            "Free-tier SIP permitted with mandatory 15-minute delay (end clamped to now-16m)"
            if allow_delayed_sip
            else "SIP requires paid Alpaca Market Data Plus subscription "
            "(free keys return HTTP 403 for live); use feed='iex' or enable 15m-delayed SIP."
        ),
        delayed_minutes=15 if allow_delayed_sip else 0,
    )


def _alpaca_retry_reset(headers: httpx.Headers) -> tuple[int, str | None]:
    reset_hdr = headers.get("x-ratelimit-reset")
    retry_hdr = headers.get("retry-after")
    now_s = int(datetime.now(tz=UTC).timestamp())
    if reset_hdr and reset_hdr.strip().isdigit():
        reset_epoch = int(reset_hdr.strip())
        reset_dt = datetime.fromtimestamp(reset_epoch, tz=UTC)
        return max(1, reset_epoch - now_s), reset_dt.isoformat()
    if retry_hdr and retry_hdr.strip().isdigit():
        sec = max(1, int(retry_hdr.strip()))
        return sec, datetime.fromtimestamp(now_s + sec, tz=UTC).isoformat()
    return 60, datetime.fromtimestamp(now_s + 60, tz=UTC).isoformat()


def _alpaca_headers(api_key: str | None, api_secret: str | None) -> dict[str, str]:
    key = (api_key if api_key is not None else os.environ.get("APCA_API_KEY_ID", "")).strip()
    sec = (
        api_secret if api_secret is not None else os.environ.get("APCA_API_SECRET_KEY", "")
    ).strip()
    if not key or not sec:
        raise AlpacaFeedError("Missing Alpaca credentials (APCA_API_KEY_ID / APCA_API_SECRET_KEY)")
    return {"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": sec}


def fetch_alpaca_bars(
    symbol: str,
    *,
    start_ts: datetime,
    end_ts: datetime,
    interval: str = "1d",
    feed: AlpacaFeed = "iex",
    adjustment: Literal["raw", "split", "dividend", "all"] = "split",
    has_paid_sip: bool = False,
    allow_delayed_sip: bool = False,
    api_key: str | None = None,
    api_secret: str | None = None,
    transport: httpx.BaseTransport | None = None,
) -> pl.DataFrame:
    """Fetch real US equities/ETFs bars from Alpaca Data API v2."""
    policy = verify_alpaca_feed_policy(
        feed,
        has_paid_sip=has_paid_sip,
        allow_delayed_sip=allow_delayed_sip,
        api_key=api_key,
        api_secret=api_secret,
    )
    if not policy.permitted:
        raise AlpacaFeedError(policy.reason)

    sym = validate_venue_symbol(symbol, venue=VENUE_ALPACA_STOCKS)
    tf = validate_timeframe(interval)
    alpaca_tf = _ALPACA_TIMEFRAME_MAP[tf]
    headers = _alpaca_headers(api_key, api_secret)

    eff_start = start_ts.astimezone(UTC) if start_ts.tzinfo else start_ts.replace(tzinfo=UTC)
    eff_end = end_ts.astimezone(UTC) if end_ts.tzinfo else end_ts.replace(tzinfo=UTC)
    if policy.feed == "sip" and not has_paid_sip:
        # Free-tier Basic SIP disallows latest 15 minutes; clamp to now - 16 minutes cleanly.
        delayed_cap = datetime.now(tz=UTC) - timedelta(minutes=16)
        eff_end = min(eff_end, delayed_cap)
        if eff_end <= eff_start:
            return empty_candles_df()

    start_iso = eff_start.isoformat()
    end_iso = eff_end.isoformat()

    bars: list[dict[str, Any]] = []
    page_token: str | None = None
    with httpx.Client(
        base_url=ALPACA_DATA_URL, headers=headers, timeout=15.0, transport=transport
    ) as client:
        while True:
            params: dict[str, Any] = {
                "timeframe": alpaca_tf,
                "start": start_iso,
                "end": end_iso,
                "feed": policy.feed,
                "adjustment": adjustment,
                "limit": 10_000,
            }
            if page_token:
                params["page_token"] = page_token
            resp = client.get(f"/v2/stocks/{sym}/bars", params=params)
            if resp.status_code == 429:
                retry_sec, reset_iso = _alpaca_retry_reset(resp.headers)
                raise RateLimitExceededError(
                    "alpaca",
                    retry_after_sec=retry_sec,
                    reset_at_iso=reset_iso,
                    message=(
                        "Alpaca free-tier rate limit reached (200 req/min) — "
                        f"resets in {retry_sec}s"
                    ),
                )
            if resp.status_code == 403 and policy.feed == "sip":
                raise AlpacaFeedError(
                    "Alpaca returned 403 Forbidden for live SIP feed; "
                    "use feed='iex' (live) or 15m-delayed SIP."
                )
            resp.raise_for_status()
            payload = dict(resp.json())
            bars.extend(list(payload.get("bars") or []))
            page_token = payload.get("next_page_token")
            if not page_token:
                break

    if not bars:
        return empty_candles_df()

    rows = []
    for b in bars:
        ts = datetime.fromisoformat(str(b["t"]).replace("Z", "+00:00")).astimezone(UTC)
        vol = float(b.get("v") or 0.0)
        close_px = float(b["c"])
        rows.append(
            {
                "ts": ts,
                "open": float(b["o"]),
                "high": float(b["h"]),
                "low": float(b["l"]),
                "close": close_px,
                "volume": vol,
                "quote_volume": float(b.get("vw") or close_px) * vol,
                "trade_count": int(b.get("n") or 0),
            }
        )
    return (
        pl.DataFrame(rows)
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
    )


def write_venue_monthly_parquets(
    data_dir: Path,
    symbol: str,
    df: pl.DataFrame,
    *,
    venue: str,
    interval: str = "1d",
) -> list[Path]:
    """Write monthly Parquet partitions atomically for equities or MT5 bars."""
    sym = validate_venue_symbol(symbol, venue=venue)
    tf = validate_timeframe(interval)
    if df.is_empty():
        return []
    work = df.with_columns(pl.col("ts").dt.strftime("%Y-%m").alias("_month")).sort("ts")
    written: list[Path] = []
    for month_val, part_df in work.group_by("_month", maintain_order=True):
        mon = str(month_val[0] if isinstance(month_val, tuple) else month_val)
        dest = raw_month_parquet_path(data_dir, sym, mon, venue=venue, interval=tf)
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(".tmp")
        part_df.select(list(CANDLE_COLUMNS)).write_parquet(tmp)
        os.replace(tmp, dest)
        written.append(dest)
    return written
