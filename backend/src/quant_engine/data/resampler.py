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


_SESSION_OFFSETS: dict[tuple[str, str], tuple[str, str]] = {
    ("nse", "30m"): ("Asia/Kolkata", "15m"),
    ("nse", "1h"): ("Asia/Kolkata", "15m"),
    ("nse", "4h"): ("Asia/Kolkata", "1h15m"),
    ("nyse", "30m"): ("America/New_York", "0m"),
    ("nyse", "1h"): ("America/New_York", "30m"),
    ("nyse", "4h"): ("America/New_York", "1h30m"),
    ("forex", "30m"): ("America/New_York", "0m"),
    ("forex", "1h"): ("America/New_York", "0m"),
    ("forex", "4h"): ("America/New_York", "1h"),
}


def resample_candles(
    bars: pl.LazyFrame | pl.DataFrame,
    interval: str,
    *,
    exchange_profile: str = "crypto",
) -> pl.DataFrame:
    """Resample canonical OHLCV bars to any supported v1 timeframe anchored to exchange sessions.

    Weekly ('1w') bars align strictly to Monday 00:00 UTC via start_by='monday'.
    NSE (09:15 IST), US equities (09:30 ET), and Forex (17:00 ET) align in local time.
    """
    tf = validate_timeframe(interval)
    lf = bars.lazy() if isinstance(bars, pl.DataFrame) else bars
    normalized = lf.select(list(CANDLE_COLUMNS)).unique(subset=["ts"], keep="first").sort("ts")

    if tf == "1m":
        out = normalized.collect()
        return empty_candles_df() if out.is_empty() else out

    every = TIMEFRAME_TO_POLARS[tf]
    session_cfg = _SESSION_OFFSETS.get((exchange_profile, tf))
    if session_cfg is not None:
        tz_name, offset = session_cfg
        resampled = (
            normalized.with_columns(
                pl.col("ts")
                .dt.convert_time_zone(tz_name)
                .dt.replace_time_zone(None)
                .alias("_ts_loc")
            )
            .sort("_ts_loc")
            .group_by_dynamic(
                "_ts_loc",
                every=every,
                offset=offset,
                closed="left",
                label="left",
                start_by="window",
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
            .with_columns(
                pl.col("_ts_loc")
                .dt.replace_time_zone(tz_name, ambiguous="earliest", non_existent="null")
                .dt.convert_time_zone("UTC")
                .cast(pl.Datetime("ms", "UTC"))
                .alias("ts")
            )
            .drop_nulls(subset=["ts"])
            .select(list(CANDLE_COLUMNS))
            .sort("ts")
            .collect()
        )
        return empty_candles_df() if resampled.is_empty() else resampled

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
