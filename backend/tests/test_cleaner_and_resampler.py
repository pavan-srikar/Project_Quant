"""Offline tests for spike cleaner determinism, caching, tail dedupe, and multi-month resampling."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import polars as pl

from quant_engine.data import (
    CANDLE_COLUMNS,
    atomic_write_parquet,
    clean_spikes,
    cleaned_month_parquet_path,
    ensure_cleaned_month,
    load_candles,
    raw_month_parquet_path,
    resample_candles,
)


def _build_1m_df(start_dt: datetime, count: int, *, base_price: float = 50_000.0) -> pl.DataFrame:
    ts = [start_dt + timedelta(minutes=i) for i in range(count)]
    opens = [base_price + i * 0.5 for i in range(count)]
    closes = [p + 0.25 for p in opens]
    highs = [max(o, c) + 2.0 for o, c in zip(opens, closes, strict=True)]
    lows = [min(o, c) - 2.0 for o, c in zip(opens, closes, strict=True)]
    volumes = [1.5 for _ in range(count)]
    quote_volumes = [v * c for v, c in zip(volumes, closes, strict=True)]
    trade_counts = [10 for _ in range(count)]
    return (
        pl.DataFrame(
            {
                "ts": ts,
                "open": opens,
                "high": highs,
                "low": lows,
                "close": closes,
                "volume": volumes,
                "quote_volume": quote_volumes,
                "trade_count": trade_counts,
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )


def test_clean_spikes_is_deterministic_causal_and_repairs_bad_wicks() -> None:
    start = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    df = _build_1m_df(start, 20, base_price=50_000.0)
    # Inject an absurd single-bar bad tick at index 10 (low=1.0, high=500000.0)
    rows = df.to_dicts()
    rows[10]["high"] = 500_000.0
    rows[10]["low"] = 1.0
    dirty = pl.DataFrame(rows).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))

    c1 = clean_spikes(dirty)
    c2 = clean_spikes(dirty)
    assert c1.equals(c2)
    assert c1.equals(clean_spikes(c1))

    repaired_row = c1.row(10, named=True)
    assert repaired_row["high"] < 70_000.0
    assert repaired_row["low"] > 30_000.0
    assert repaired_row["high"] >= max(repaired_row["open"], repaired_row["close"])
    assert repaired_row["low"] <= min(repaired_row["open"], repaired_row["close"])

    # Causality check: modifying bars after index 10 must not change bars <= 10
    rows_future_mutated = df.to_dicts()
    rows_future_mutated[10]["high"] = 500_000.0
    rows_future_mutated[10]["low"] = 1.0
    rows_future_mutated[15]["close"] = 999_999.0
    dirty_future = pl.DataFrame(rows_future_mutated).with_columns(
        pl.col("ts").cast(pl.Datetime("ms", "UTC"))
    )
    assert clean_spikes(dirty_future).slice(0, 11).equals(c1.slice(0, 11))


def test_cleaned_month_cache_keyed_by_version_and_invalidates_on_raw_change(
    tmp_path: Path,
) -> None:
    raw_path = raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01")
    df = _build_1m_df(datetime(2024, 1, 1, 0, 0, tzinfo=UTC), 10)
    atomic_write_parquet(df, raw_path)

    c_path = ensure_cleaned_month(tmp_path, "BTCUSDT", "2024-01")
    assert c_path == cleaned_month_parquet_path(tmp_path, "BTCUSDT", "2024-01")
    assert c_path.exists()
    mtime_first = c_path.stat().st_mtime_ns

    # Second call hits cache without rewriting
    c_path_again = ensure_cleaned_month(tmp_path, "BTCUSDT", "2024-01")
    assert c_path_again == c_path
    assert c_path.stat().st_mtime_ns == mtime_first

    # Mutate raw file -> cache invalidates and rebuilds
    df2 = _build_1m_df(datetime(2024, 1, 1, 0, 0, tzinfo=UTC), 12)
    atomic_write_parquet(df2, raw_path)
    ensure_cleaned_month(tmp_path, "BTCUSDT", "2024-01")
    assert pl.read_parquet(c_path).height == 12


def test_weekly_resampling_aligns_to_monday_0000_utc() -> None:
    # 2024-01-03 is Wednesday; 2024-01-07 is Sunday; 2024-01-08 is Monday
    wed = datetime(2024, 1, 3, 12, 0, tzinfo=UTC)
    sun_end = datetime(2024, 1, 7, 23, 59, tzinfo=UTC)
    mon_start = datetime(2024, 1, 8, 0, 0, tzinfo=UTC)

    df = (
        pl.DataFrame(
            {
                "ts": [wed, sun_end, mon_start],
                "open": [100.0, 105.0, 120.0],
                "high": [110.0, 115.0, 125.0],
                "low": [95.0, 102.0, 118.0],
                "close": [105.0, 112.0, 122.0],
                "volume": [10.0, 20.0, 30.0],
                "quote_volume": [1000.0, 2200.0, 3600.0],
                "trade_count": [5, 7, 9],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )

    weekly = resample_candles(df, "1w")
    assert weekly.height == 2
    assert weekly.get_column("ts").to_list() == [
        datetime(2024, 1, 1, 0, 0, tzinfo=UTC),
        datetime(2024, 1, 8, 0, 0, tzinfo=UTC),
    ]
    week1 = weekly.row(0, named=True)
    assert week1["open"] == 100.0
    assert week1["high"] == 115.0
    assert week1["low"] == 95.0
    assert week1["close"] == 112.0
    assert week1["volume"] == 30.0
    assert week1["trade_count"] == 12


def test_multi_month_scan_resample_and_month_boundary_tail_dedupe(tmp_path: Path) -> None:
    # Jan 31 23:00..23:59 (60 bars) + Feb 01 00:00..01:59 (120 bars)
    jan_df = _build_1m_df(datetime(2024, 1, 31, 23, 0, tzinfo=UTC), 60, base_price=40_000.0)
    feb_df = _build_1m_df(datetime(2024, 2, 1, 0, 0, tzinfo=UTC), 120, base_price=41_000.0)

    atomic_write_parquet(jan_df, raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01"))
    atomic_write_parquet(feb_df, raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-02"))

    # Tail overlaps Feb 01 01:58..01:59 with different close, plus 02:00..02:59 (60 new bars)
    tail_overlap = _build_1m_df(datetime(2024, 2, 1, 1, 58, tzinfo=UTC), 62, base_price=99_999.0)
    # Only the 60 new bars >= 02:00 should come from tail; 01:58 & 01:59 must keep archive prices
    bars_1m = load_candles(tmp_path, "BTCUSDT", interval="1m", tail_df=tail_overlap)
    assert bars_1m.height == 240  # 60 + 120 + 60
    assert bars_1m.get_column("ts").is_unique().all()

    row_0159 = bars_1m.filter(pl.col("ts") == datetime(2024, 2, 1, 1, 59, tzinfo=UTC)).row(
        0, named=True
    )
    assert row_0159["open"] < 50_000.0  # archive won over 99_999.0 tail overlap

    bars_1h = load_candles(tmp_path, "BTCUSDT", interval="1h", tail_df=tail_overlap)
    assert bars_1h.height == 4
    assert bars_1h.get_column("ts").to_list() == [
        datetime(2024, 1, 31, 23, 0, tzinfo=UTC),
        datetime(2024, 2, 1, 0, 0, tzinfo=UTC),
        datetime(2024, 2, 1, 1, 0, tzinfo=UTC),
        datetime(2024, 2, 1, 2, 0, tzinfo=UTC),
    ]
