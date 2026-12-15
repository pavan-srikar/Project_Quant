"""Deterministic, causal spike cleaner and cleaner_version-keyed Parquet cache."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

import polars as pl

from quant_engine.data.binance_vision import atomic_write_parquet
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    CLEANER_VERSION,
    VENUE_BINANCE_SPOT,
    cleaned_month_parquet_path,
    empty_candles_df,
    raw_month_parquet_path,
)


def clean_spikes(
    df: pl.DataFrame,
    *,
    spike_pct: float = 0.35,
    rolling_window: int = 15,
    version: str = CLEANER_VERSION,
) -> pl.DataFrame:
    """Apply deterministic, strictly causal spike filtering to 1m OHLCV bars.

    Uses a trailing rolling median (never centered) so zero future information leaks.
    """
    if version != CLEANER_VERSION:
        raise ValueError(f"Unsupported cleaner_version '{version}'; expected '{CLEANER_VERSION}'")
    if not (0.0 < spike_pct < 1.0):
        raise ValueError(f"spike_pct must be in (0, 1), got {spike_pct}")
    if rolling_window < 1:
        raise ValueError(f"rolling_window must be >= 1, got {rolling_window}")

    if df.is_empty():
        return empty_candles_df()

    valid = (
        df.select(list(CANDLE_COLUMNS))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
        .filter(
            pl.col("open").is_finite()
            & pl.col("high").is_finite()
            & pl.col("low").is_finite()
            & pl.col("close").is_finite()
            & pl.col("volume").is_finite()
            & pl.col("quote_volume").is_finite()
            & (pl.col("open") > 0.0)
            & (pl.col("high") > 0.0)
            & (pl.col("low") > 0.0)
            & (pl.col("close") > 0.0)
            & (pl.col("volume") >= 0.0)
            & (pl.col("quote_volume") >= 0.0)
            & (pl.col("high") >= pl.col("low"))
        )
    )
    if valid.is_empty():
        return empty_candles_df()

    ref_expr = (
        pl.col("close")
        .rolling_median(window_size=rolling_window, min_samples=1)
        .shift(1)
        .fill_null(pl.col("open"))
    )
    lower_expr = pl.col("_ref") * (1.0 - spike_pct)
    upper_expr = pl.col("_ref") * (1.0 + spike_pct)

    cleaned = (
        valid.with_columns(ref_expr.alias("_ref"))
        .with_columns(
            pl.col("open").clip(lower_bound=lower_expr, upper_bound=upper_expr).alias("open"),
            pl.col("close").clip(lower_bound=lower_expr, upper_bound=upper_expr).alias("close"),
            pl.col("high").clip(lower_bound=lower_expr, upper_bound=upper_expr).alias("high"),
            pl.col("low").clip(lower_bound=lower_expr, upper_bound=upper_expr).alias("low"),
        )
        .with_columns(
            pl.max_horizontal("high", "open", "close").alias("high"),
            pl.min_horizontal("low", "open", "close").alias("low"),
        )
        .select(list(CANDLE_COLUMNS))
    )
    return cleaned


def _write_sidecar(path: Path, digest: str) -> None:
    tmp_path = path.with_name(f".{path.name}.tmp.{os.getpid()}")
    try:
        tmp_path.write_text(digest + "\n", encoding="utf-8")
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def ensure_cleaned_month(
    data_dir: Path,
    venue_symbol: str,
    month: str,
    *,
    cleaner_version: str = CLEANER_VERSION,
    venue: str = VENUE_BINANCE_SPOT,
    force: bool = False,
) -> Path:
    """Return path to cached cleaned monthly Parquet, building it if absent or stale."""
    raw_path = raw_month_parquet_path(data_dir, venue_symbol, month, venue=venue)
    if not raw_path.exists():
        raise FileNotFoundError(f"Raw Parquet not found: {raw_path}")

    cleaned_path = cleaned_month_parquet_path(
        data_dir,
        venue_symbol,
        month,
        cleaner_version=cleaner_version,
        venue=venue,
    )
    sidecar_path = cleaned_path.with_suffix(".parquet.sha256")
    raw_sha = hashlib.sha256(raw_path.read_bytes()).hexdigest()

    if (
        not force
        and cleaned_path.exists()
        and sidecar_path.exists()
        and sidecar_path.read_text(encoding="utf-8").strip() == raw_sha
    ):
        return cleaned_path

    raw_df = pl.read_parquet(raw_path)
    cleaned_df = clean_spikes(raw_df, version=cleaner_version)
    atomic_write_parquet(cleaned_df, cleaned_path)
    _write_sidecar(sidecar_path, raw_sha)
    return cleaned_path
