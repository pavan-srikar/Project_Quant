"""Polars group_by_dynamic candle resampler and month-boundary tail merger."""

from __future__ import annotations

from typing import Literal

import polars as pl

from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    Timeframe,
    empty_candles_df,
    validate_timeframe,
)

TIMEFRAME_TO_POLARS: dict[Timeframe, str] = {
    "1m": "1m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "1h",
    "4h": "4h",
    "1d": "1d",
    "1w": "1w",
}


def merge_archive_and_tail(archive_lf: pl.LazyFrame, tail_df: pl.DataFrame | None) -> pl.LazyFrame:
    """Merge immutable monthly archive bars with current-month REST tail bars.

    Archive bars always win on exact timestamp overlap at month boundaries.
    """
    archive_clean = archive_lf.select(list(CANDLE_COLUMNS)).unique(
        subset=["ts"], keep="first", maintain_order=True
    )
    if tail_df is None or tail_df.is_empty():
        return archive_clean.sort("ts")

    tail_clean = (
        tail_df.select(list(CANDLE_COLUMNS))
        .lazy()
        .unique(subset=["ts"], keep="last", maintain_order=True)
    )
    tail_non_overlapping = tail_clean.join(archive_clean.select("ts"), on="ts", how="anti")
    combined = pl.concat([archive_clean, tail_non_overlapping], how="vertical")
    return combined.unique(subset=["ts"], keep="first", maintain_order=True).sort("ts")


def resample_candles(bars: pl.LazyFrame | pl.DataFrame, interval: str) -> pl.DataFrame:
    """Resample canonical 1m OHLCV bars to any supported v1 timeframe via Polars.

    Weekly ('1w') bars align strictly to Monday 00:00 UTC via start_by='monday'.
    """
    tf = validate_timeframe(interval)
    lf = bars.lazy() if isinstance(bars, pl.DataFrame) else bars
    normalized = lf.select(list(CANDLE_COLUMNS)).unique(subset=["ts"], keep="first").sort("ts")

    if tf == "1m":
        out = normalized.collect()
        return empty_candles_df() if out.is_empty() else out

    every = TIMEFRAME_TO_POLARS[tf]
    start_by: Literal["window", "monday"] = "monday" if tf == "1w" else "window"

    resampled = (
        normalized.group_by_dynamic(
            "ts",
            every=every,
            closed="left",
            label="left",
            start_by=start_by,
        )
        .agg(
            pl.col("open").first().alias("open"),
            pl.col("high").max().alias("high"),
            pl.col("low").min().alias("low"),
            pl.col("close").last().alias("close"),
            pl.col("volume").sum().alias("volume"),
            pl.col("quote_volume").sum().alias("quote_volume"),
            pl.col("trade_count").sum().alias("trade_count"),
        )
        .select(list(CANDLE_COLUMNS))
        .sort("ts")
        .collect()
    )
    return empty_candles_df() if resampled.is_empty() else resampled
