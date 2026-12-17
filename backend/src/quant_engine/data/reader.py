"""Polars scan_parquet reader combining monthly partitions, cleaning, tail merge, and resample."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import polars as pl

from quant_engine.data.calendars import resolve_exchange_profile
from quant_engine.data.cleaner import ensure_cleaned_month
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    CLEANER_VERSION,
    VENUE_BINANCE_SPOT,
    empty_candles_df,
    iter_months,
    raw_month_parquet_path,
    validate_timeframe,
    validate_venue_symbol,
)
from quant_engine.data.resampler import merge_archive_and_tail, resample_candles


def _discover_month_files(
    data_dir: Path,
    venue_symbol: str,
    *,
    venue: str = VENUE_BINANCE_SPOT,
    start_ts: datetime | None = None,
    end_ts: datetime | None = None,
    cleaned: bool = True,
    cleaner_version: str = CLEANER_VERSION,
    source_interval: str = "1m",
) -> list[Path]:
    sym = validate_venue_symbol(venue_symbol, venue=venue)
    src_tf = validate_timeframe(source_interval)
    raw_dir = data_dir / "candles" / venue / sym / src_tf
    if not raw_dir.exists():
        return []

    if start_ts is not None and end_ts is not None:
        start_mon = start_ts.astimezone(UTC).strftime("%Y-%m")
        end_mon = end_ts.astimezone(UTC).strftime("%Y-%m")
        candidate_months = iter_months(start_mon, end_mon)
        raw_paths = [
            raw_month_parquet_path(data_dir, sym, mon, venue=venue, interval=src_tf)
            for mon in candidate_months
            if raw_month_parquet_path(data_dir, sym, mon, venue=venue, interval=src_tf).exists()
        ]
    else:
        raw_paths = sorted(raw_dir.glob("????-??.parquet"))
        if start_ts is not None:
            start_mon = start_ts.astimezone(UTC).strftime("%Y-%m")
            raw_paths = [p for p in raw_paths if p.stem >= start_mon]
        if end_ts is not None:
            end_mon = end_ts.astimezone(UTC).strftime("%Y-%m")
            raw_paths = [p for p in raw_paths if p.stem <= end_mon]

    if not cleaned or src_tf != "1m":
        return raw_paths

    return [
        ensure_cleaned_month(
            data_dir,
            sym,
            p.stem,
            cleaner_version=cleaner_version,
            venue=venue,
        )
        for p in raw_paths
    ]


def scan_monthly_parquets(
    data_dir: Path,
    venue_symbol: str,
    *,
    venue: str = VENUE_BINANCE_SPOT,
    start_ts: datetime | None = None,
    end_ts: datetime | None = None,
    cleaned: bool = True,
    cleaner_version: str = CLEANER_VERSION,
    source_interval: str = "1m",
) -> pl.LazyFrame:
    """Return a lazy Polars scan over matching monthly Parquet partitions."""
    paths = _discover_month_files(
        data_dir,
        venue_symbol,
        venue=venue,
        start_ts=start_ts,
        end_ts=end_ts,
        cleaned=cleaned,
        cleaner_version=cleaner_version,
        source_interval=source_interval,
    )
    if not paths:
        return empty_candles_df().lazy()

    lf = pl.scan_parquet(paths).select(list(CANDLE_COLUMNS))
    if start_ts is not None:
        start_lit = pl.lit(start_ts.astimezone(UTC)).cast(pl.Datetime("ms", "UTC"))
        lf = lf.filter(pl.col("ts") >= start_lit)
    if end_ts is not None:
        end_lit = pl.lit(end_ts.astimezone(UTC)).cast(pl.Datetime("ms", "UTC"))
        lf = lf.filter(pl.col("ts") <= end_lit)
    return lf


def load_candles(
    data_dir: Path,
    venue_symbol: str,
    *,
    interval: str = "1m",
    venue: str = VENUE_BINANCE_SPOT,
    start_ts: datetime | None = None,
    end_ts: datetime | None = None,
    cleaned: bool = True,
    cleaner_version: str = CLEANER_VERSION,
    tail_df: pl.DataFrame | None = None,
) -> pl.DataFrame:
    """Load Parquet partitions (1m resampled or direct native interval), optionally merging tail."""
    tf = validate_timeframe(interval)
    archive_lf = scan_monthly_parquets(
        data_dir,
        venue_symbol,
        venue=venue,
        start_ts=start_ts,
        end_ts=end_ts,
        cleaned=cleaned,
        cleaner_version=cleaner_version,
        source_interval="1m",
    )
    direct_hit = False
    if tf != "1m" and archive_lf.limit(1).collect().is_empty():
        direct_lf = scan_monthly_parquets(
            data_dir,
            venue_symbol,
            venue=venue,
            start_ts=start_ts,
            end_ts=end_ts,
            cleaned=False,
            cleaner_version=cleaner_version,
            source_interval=tf,
        )
        if not direct_lf.limit(1).collect().is_empty():
            archive_lf = direct_lf
            direct_hit = True
    merged_lf = merge_archive_and_tail(archive_lf, tail_df)
    if start_ts is not None:
        merged_lf = merged_lf.filter(
            pl.col("ts") >= pl.lit(start_ts.astimezone(UTC)).cast(pl.Datetime("ms", "UTC"))
        )
    if end_ts is not None:
        merged_lf = merged_lf.filter(
            pl.col("ts") <= pl.lit(end_ts.astimezone(UTC)).cast(pl.Datetime("ms", "UTC"))
        )
    if direct_hit:
        return merged_lf.sort("ts").collect()
    return resample_candles(
        merged_lf, tf, exchange_profile=resolve_exchange_profile(venue_symbol, venue=venue)
    )
