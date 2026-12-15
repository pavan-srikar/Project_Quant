"""Polars scan_parquet reader combining monthly partitions, cleaning, tail merge, and resample."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import polars as pl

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
) -> list[Path]:
    sym = validate_venue_symbol(venue_symbol)
    raw_dir = data_dir / "candles" / venue / sym / "1m"
    if not raw_dir.exists():
        return []

    if start_ts is not None and end_ts is not None:
        start_mon = start_ts.astimezone(UTC).strftime("%Y-%m")
        end_mon = end_ts.astimezone(UTC).strftime("%Y-%m")
        candidate_months = iter_months(start_mon, end_mon)
        raw_paths = [
            raw_month_parquet_path(data_dir, sym, mon, venue=venue)
            for mon in candidate_months
            if raw_month_parquet_path(data_dir, sym, mon, venue=venue).exists()
        ]
    else:
        raw_paths = sorted(raw_dir.glob("????-??.parquet"))
        if start_ts is not None:
            start_mon = start_ts.astimezone(UTC).strftime("%Y-%m")
            raw_paths = [p for p in raw_paths if p.stem >= start_mon]
        if end_ts is not None:
            end_mon = end_ts.astimezone(UTC).strftime("%Y-%m")
            raw_paths = [p for p in raw_paths if p.stem <= end_mon]

    if not cleaned:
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
    """Load 1m Parquet partitions, optionally merge a REST tail, and resample."""
    tf = validate_timeframe(interval)
    archive_lf = scan_monthly_parquets(
        data_dir,
        venue_symbol,
        venue=venue,
        start_ts=start_ts,
        end_ts=end_ts,
        cleaned=cleaned,
        cleaner_version=cleaner_version,
    )
    merged_lf = merge_archive_and_tail(archive_lf, tail_df)
    if start_ts is not None:
        merged_lf = merged_lf.filter(
            pl.col("ts") >= pl.lit(start_ts.astimezone(UTC)).cast(pl.Datetime("ms", "UTC"))
        )
    if end_ts is not None:
        merged_lf = merged_lf.filter(
            pl.col("ts") <= pl.lit(end_ts.astimezone(UTC)).cast(pl.Datetime("ms", "UTC"))
        )
    return resample_candles(merged_lf, tf)
