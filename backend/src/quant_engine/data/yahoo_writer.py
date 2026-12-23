"""Chunked Yahoo Finance -> monthly UTC Parquet writer (1d full; 1h/30m/15m/5m/1m capped)."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import httpx
import polars as pl
from sqlalchemy.orm import Session

from quant_engine.data.binance_vision import atomic_write_parquet
from quant_engine.data.calendars import (
    count_missing_session_gaps,
    is_market_open,
    resolve_exchange_profile,
    trading_session_date,
)
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    VENUE_YAHOO,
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
from quant_engine.data.yahoo_data import fetch_yahoo_bars, infer_yahoo_asset_class
from quant_engine.db.models import Instrument

# Ordered widest-to-narrowest; excludes 3m/10m and native 4h
YAHOO_DOWNLOAD_INTERVALS = ("1d", "1h", "30m", "15m", "5m", "1m")

# (max_lookback_days or None for full, chunk_days, bar_duration_minutes)
_YAHOO_WINDOW_RULES: dict[str, tuple[int | None, int, int]] = {
    "1d": (None, 36500, 1440),
    "1h": (729, 180, 60),
    "30m": (59, 30, 30),
    "15m": (59, 30, 15),
    "5m": (59, 30, 5),
    "1m": (7, 6, 1),
}


def _month_bounds_utc(start_month: str, end_month: str) -> tuple[datetime, datetime]:
    start_ms, _ = month_bounds_ms(start_month)
    _, end_ms = month_bounds_ms(end_month)
    return (
        datetime.fromtimestamp(start_ms / 1000.0, tz=UTC),
        datetime.fromtimestamp(end_ms / 1000.0, tz=UTC),
    )


def _filter_closed_bars(
    df: pl.DataFrame,
    *,
    interval: str,
    symbol: str,
    asset_class: str,
    now: datetime,
) -> pl.DataFrame:
    """Drop forming/unclosed bars so sealed manifest partitions only hold closed candles."""
    if df.is_empty():
        return df
    now_utc = now.astimezone(UTC)
    if interval != "1d":
        _, _, bar_mins = _YAHOO_WINDOW_RULES[interval]
        cutoff = now_utc - timedelta(minutes=bar_mins)
        return df.filter(pl.col("ts") <= pl.lit(cutoff).cast(pl.Datetime("ms", "UTC")))

    today_utc = now_utc.date()
    market_open_now = is_market_open(now_utc, asset_class=asset_class, symbol=symbol)
    cutoff_date = today_utc - timedelta(days=1) if market_open_now else today_utc
    cutoff_dt = datetime(
        cutoff_date.year, cutoff_date.month, cutoff_date.day, 23, 59, 59, tzinfo=UTC
    )
    return df.filter(pl.col("ts") <= pl.lit(cutoff_dt).cast(pl.Datetime("ms", "UTC")))


def _fetch_window_df(
    symbol: str,
    interval: str,
    start_dt: datetime,
    end_dt: datetime,
    *,
    now_utc: datetime,
    transport: httpx.BaseTransport | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[pl.DataFrame, str]:
    max_days, chunk_days, _ = _YAHOO_WINDOW_RULES[interval]
    eff_end = min(end_dt, now_utc)
    eff_start = start_dt
    if max_days is not None:
        floor_dt = now_utc - timedelta(days=max_days)
        eff_start = max(eff_start, floor_dt)
    if eff_end <= eff_start:
        return pl.DataFrame(), infer_yahoo_asset_class(symbol)

    frames: list[pl.DataFrame] = []
    asset_class = infer_yahoo_asset_class(symbol)
    if interval == "1d":
        # Use explicit epoch timestamps (never range=max, which returns quarterly bars)
        res = fetch_yahoo_bars(
            symbol,
            interval="1d",
            start_ms=int(eff_start.timestamp() * 1000),
            end_ms=int(eff_end.timestamp() * 1000),
            transport=transport,
        )
        asset_class = res.asset_class
        if not res.df.is_empty():
            frames.append(res.df)
    else:
        cursor = eff_start
        while cursor < eff_end:
            if cancel_check and cancel_check():
                break
            chunk_end = min(eff_end, cursor + timedelta(days=chunk_days))
            res = fetch_yahoo_bars(
                symbol,
                interval=interval,
                start_ms=int(cursor.timestamp() * 1000),
                end_ms=int(chunk_end.timestamp() * 1000),
                transport=transport,
            )
            asset_class = res.asset_class
            if not res.df.is_empty():
                frames.append(res.df)
            cursor = chunk_end

    if not frames:
        return pl.DataFrame(), asset_class
    combined = (
        pl.concat(frames, how="vertical")
        .select(list(CANDLE_COLUMNS))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
    )
    return combined, asset_class


def download_yahoo_range(
    symbol: str,
    interval: str,
    start_month: str,
    end_month: str,
    *,
    data_dir: Path,
    force: bool = False,
    transport: httpx.BaseTransport | None = None,
    now: datetime | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[list[DataManifestEntry], int]:
    """Download Yahoo Finance bars into monthly UTC Parquet partitions.

    Returns (written_entries, skipped_count). Batch-updates the manifest under lock.
    """
    tf = validate_timeframe(interval)
    if tf not in YAHOO_DOWNLOAD_INTERVALS:
        raise ValueError(
            f"Yahoo downloads support {', '.join(YAHOO_DOWNLOAD_INTERVALS)} only (got '{tf}')."
        )
    sym = validate_venue_symbol(symbol, venue=VENUE_YAHOO)
    start_dt, end_dt = _month_bounds_utc(start_month, end_month)
    cur_now = (now or datetime.now(tz=UTC)).astimezone(UTC)
    current_month = cur_now.strftime("%Y-%m")

    raw_df, asset_class = _fetch_window_df(
        sym,
        tf,
        start_dt,
        end_dt,
        now_utc=cur_now,
        transport=transport,
        cancel_check=cancel_check,
    )
    if raw_df.is_empty():
        return [], 0

    closed_df = _filter_closed_bars(
        raw_df, interval=tf, symbol=sym, asset_class=asset_class, now=cur_now
    )
    if closed_df.is_empty():
        return [], 0

    profile = resolve_exchange_profile(sym, asset_class=asset_class, venue=VENUE_YAHOO)
    is_daily = tf == "1d"
    month_labels = [
        trading_session_date(
            datetime.fromtimestamp(int(t) / 1000.0, tz=UTC),
            asset_class=asset_class,
            is_daily=is_daily,
        )[:7]
        for t in closed_df.get_column("ts").dt.timestamp("ms").to_list()
    ]
    partitioned = closed_df.with_columns(pl.Series("_month", month_labels))

    existing_manifest = load_data_manifest(data_dir)
    written: list[DataManifestEntry] = []
    skipped = 0

    for (mon_key,), part_df in partitioned.group_by("_month", maintain_order=True):
        mon = str(mon_key)
        if mon < start_month or mon > end_month:
            continue
        target = raw_month_parquet_path(data_dir, sym, mon, venue=VENUE_YAHOO, interval=tf)
        mkey = DataManifestFile.key_for(VENUE_YAHOO, sym, tf, mon)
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
        gaps = count_missing_session_gaps(ts_list, profile=profile, interval=tf)
        written.append(
            DataManifestEntry(
                venue=VENUE_YAHOO,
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


def ensure_yahoo_instrument(session: Session, symbol: str, *, asset_class: str = "") -> Instrument:
    """Upsert a Yahoo instrument tagged split_adjusted (avoids double corporate-action adj)."""
    sym = validate_venue_symbol(symbol, venue=VENUE_YAHOO)
    inst_id = f"{VENUE_YAHOO}:{sym}"
    existing = session.get(Instrument, inst_id)
    ac = asset_class or infer_yahoo_asset_class(sym)
    profile = resolve_exchange_profile(sym, asset_class=ac, venue=VENUE_YAHOO)
    tz_map = {"nse": "Asia/Kolkata", "nyse": "America/New_York", "forex": "America/New_York"}
    if existing is not None:
        extra = dict(existing.extra_json or {})
        extra.setdefault("price_adjustment", "split_adjusted")
        extra.setdefault("calendar_profile", profile)
        existing.extra_json = extra
        existing.is_active = True
        session.flush()
        return existing

    quote = "INR" if sym.endswith((".NS", ".BO")) else "USD"
    base = sym.removesuffix(".NS").removesuffix(".BO").removesuffix("=X")[:16]
    inst = Instrument(
        id=inst_id,
        display_symbol=sym,
        venue=VENUE_YAHOO,
        venue_symbol=sym,
        asset_class=ac,
        base_asset=base or sym[:16],
        quote_asset=quote,
        tick_size=Decimal("0.00001") if ac == "forex" else Decimal("0.01"),
        step_size=Decimal("1000") if ac == "forex" else Decimal("1"),
        min_notional=Decimal("0") if ac == "forex" else Decimal("1"),
        taker_fee_bps=Decimal("5"),
        timezone=tz_map.get(profile, "UTC"),
        is_active=True,
        is_custom=False,
        extra_json={
            "displayName": sym,
            "price_adjustment": "split_adjusted",
            "calendar_profile": profile,
            "source": "yahoo",
        },
    )
    session.add(inst)
    session.flush()
    return inst
