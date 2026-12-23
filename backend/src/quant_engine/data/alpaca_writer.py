"""Alpaca Data API v2 -> monthly UTC Parquet writer with locked manifest sync."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import httpx
import polars as pl
from sqlalchemy.orm import Session

from quant_engine.data.alpaca_data import AlpacaFeed, fetch_alpaca_bars
from quant_engine.data.binance_vision import atomic_write_parquet
from quant_engine.data.calendars import count_missing_session_gaps, trading_session_date
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    VENUE_ALPACA_STOCKS,
    month_bounds_ms,
    raw_month_parquet_path,
    validate_timeframe,
    validate_venue_symbol,
)
from quant_engine.data.manifests import (
    DataManifestEntry,
    DataManifestFile,
    load_data_manifest,
    record_manifest_entries,
)
from quant_engine.db.models import Instrument


def _month_bounds_utc(start_month: str, end_month: str) -> tuple[datetime, datetime]:
    start_ms, _ = month_bounds_ms(start_month)
    _, end_ms = month_bounds_ms(end_month)
    return (
        datetime.fromtimestamp(start_ms / 1000.0, tz=UTC),
        datetime.fromtimestamp(end_ms / 1000.0, tz=UTC),
    )


def download_alpaca_range(
    symbol: str,
    interval: str,
    start_month: str,
    end_month: str,
    *,
    data_dir: Path,
    feed: AlpacaFeed = "iex",
    force: bool = False,
    api_key: str | None = None,
    api_secret: str | None = None,
    transport: httpx.BaseTransport | None = None,
    now: datetime | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[list[DataManifestEntry], int]:
    """Download US equities/ETFs bars from Alpaca Data API v2 into monthly Parquets."""
    sym = validate_venue_symbol(symbol, venue=VENUE_ALPACA_STOCKS)
    tf = validate_timeframe(interval)
    start_dt, end_dt = _month_bounds_utc(start_month, end_month)
    cur_now = (now or datetime.now(tz=UTC)).astimezone(UTC)
    current_month = cur_now.strftime("%Y-%m")
    eff_end = min(end_dt, cur_now)
    if eff_end <= start_dt or (cancel_check and cancel_check()):
        return [], 0

    df = fetch_alpaca_bars(
        sym,
        start_ts=start_dt,
        end_ts=eff_end,
        interval=tf,
        feed=feed,
        adjustment="split",
        api_key=api_key,
        api_secret=api_secret,
        transport=transport,
    )
    if df.is_empty():
        return [], 0

    is_daily = tf in ("1d", "1w")
    month_labels = [
        trading_session_date(
            datetime.fromtimestamp(int(t) / 1000.0, tz=UTC),
            asset_class="equities",
            is_daily=is_daily,
        )[:7]
        for t in df.get_column("ts").dt.timestamp("ms").to_list()
    ]
    partitioned = df.with_columns(pl.Series("_month", month_labels))

    existing_manifest = load_data_manifest(data_dir)
    written: list[DataManifestEntry] = []
    skipped = 0

    for (mon_key,), part_df in partitioned.group_by("_month", maintain_order=True):
        mon = str(mon_key)
        if mon < start_month or mon > end_month:
            continue
        target = raw_month_parquet_path(data_dir, sym, mon, venue=VENUE_ALPACA_STOCKS, interval=tf)
        mkey = DataManifestFile.key_for(VENUE_ALPACA_STOCKS, sym, tf, mon)
        prev = existing_manifest.entries.get(mkey)
        is_current = mon >= current_month
        if (
            not force
            and not is_current
            and prev is not None
            and prev.status == "ready"
            and target.exists()
        ):
            skipped += 1
            continue

        clean_part = part_df.select(list(CANDLE_COLUMNS)).sort("ts")
        atomic_write_parquet(clean_part, target)
        ts_list = [int(t) for t in clean_part.get_column("ts").dt.timestamp("ms").to_list()]
        sha = hashlib.sha256(target.read_bytes()).hexdigest()
        gaps = count_missing_session_gaps(ts_list, profile="nyse", interval=tf)
        written.append(
            DataManifestEntry(
                venue=VENUE_ALPACA_STOCKS,
                venue_symbol=sym,
                interval=tf,
                month=mon,
                sha256=sha,
                first_bar_ts=ts_list[0] if ts_list else None,
                last_bar_ts=ts_list[-1] if ts_list else None,
                bar_count=len(ts_list),
                gap_count=gaps,
                status="partial" if is_current else "ready",
            )
        )

    if written:
        record_manifest_entries(data_dir, written)
    return written, skipped


def ensure_alpaca_instrument(session: Session, symbol: str) -> Instrument:
    """Upsert an Alpaca US equity instrument row tagged split_adjusted."""
    sym = validate_venue_symbol(symbol, venue=VENUE_ALPACA_STOCKS)
    inst_id = f"{VENUE_ALPACA_STOCKS}:{sym}"
    existing = session.get(Instrument, inst_id)
    if existing is not None:
        existing.is_active = True
        session.flush()
        return existing
    inst = Instrument(
        id=inst_id,
        display_symbol=sym,
        venue=VENUE_ALPACA_STOCKS,
        venue_symbol=sym,
        asset_class="equities",
        base_asset=sym[:16],
        quote_asset="USD",
        tick_size=Decimal("0.01"),
        step_size=Decimal("1"),
        min_notional=Decimal("1"),
        taker_fee_bps=Decimal("1"),
        timezone="America/New_York",
        is_active=True,
        is_custom=False,
        extra_json={
            "displayName": sym,
            "price_adjustment": "split_adjusted",
            "calendar_profile": "nyse",
            "source": "alpaca_stocks",
        },
    )
    session.add(inst)
    session.flush()
    return inst
