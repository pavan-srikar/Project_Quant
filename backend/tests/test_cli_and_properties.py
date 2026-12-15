"""Offline tests for REST pagination, CLI commands, and Hypothesis invariants."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import polars as pl
from hypothesis import given, settings
from hypothesis import strategies as st

from quant_engine.cli import main
from quant_engine.data import (
    CANDLE_COLUMNS,
    atomic_write_parquet,
    fetch_rest_klines_tail,
    normalize_epoch_ms,
    raw_month_parquet_path,
    resample_candles,
)


def test_fetch_rest_klines_tail_paginates_with_mock_transport() -> None:
    t0 = 1_704_067_200_000
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        start_time = int(request.url.params["startTime"])
        if start_time == t0:
            rows = [
                [
                    t0 + i * 60_000,
                    "42000",
                    "42100",
                    "41900",
                    "42050",
                    "1.0",
                    t0 + i * 60_000 + 59_999,
                    "42050",
                    5,
                    "0.5",
                    "21025",
                    "0",
                ]
                for i in range(1000)
            ]
            return httpx.Response(200, json=rows)
        return httpx.Response(
            200,
            json=[
                [
                    t0 + 1000 * 60_000,
                    "42050",
                    "42200",
                    "42000",
                    "42150",
                    "2.0",
                    t0 + 1000 * 60_000 + 59_999,
                    "84300",
                    8,
                    "1.0",
                    "42150",
                    "0",
                ]
            ],
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        df = fetch_rest_klines_tail(
            "BTCUSDT",
            start_ms=t0,
            end_ms=t0 + 1001 * 60_000,
            closed_only=False,
            client=client,
            hosts=("https://mock.binance.local",),
        )

    assert calls == 2
    assert df.height == 1001


def test_cli_query_outputs_json_from_parquet_lake(tmp_path: Path, capsys) -> None:
    start = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    df = (
        pl.DataFrame(
            {
                "ts": [start + timedelta(minutes=i) for i in range(120)],
                "open": [42_000.0 + i for i in range(120)],
                "high": [42_010.0 + i for i in range(120)],
                "low": [41_990.0 + i for i in range(120)],
                "close": [42_005.0 + i for i in range(120)],
                "volume": [1.0 for _ in range(120)],
                "quote_volume": [42_005.0 for _ in range(120)],
                "trade_count": [10 for _ in range(120)],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )
    atomic_write_parquet(df, raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01"))

    rc = main(
        [
            "query",
            "--symbol",
            "BTCUSDT",
            "--interval",
            "1h",
            "--data-dir",
            str(tmp_path),
            "--json",
        ]
    )
    assert rc == 0
    captured = capsys.readouterr()
    payload = json.loads(captured.out)
    assert payload["symbol"] == "BTCUSDT"
    assert payload["interval"] == "1h"
    assert payload["total_bars"] == 2
    assert len(payload["rows"]) == 2


@given(ts_ms=st.integers(min_value=1_500_000_000_000, max_value=2_000_000_000_000))
def test_hypothesis_ms_us_normalization_roundtrip(ts_ms: int) -> None:
    assert normalize_epoch_ms(ts_ms) == ts_ms
    assert normalize_epoch_ms(ts_ms * 1_000) == ts_ms


@given(
    closes=st.lists(
        st.floats(min_value=10.0, max_value=100_000.0, allow_nan=False, allow_infinity=False),
        min_size=5,
        max_size=60,
    ),
    interval=st.sampled_from(["5m", "15m", "1h", "1d", "1w"]),
)
@settings(max_examples=30)
def test_hypothesis_resample_preserves_ohlc_and_volume_invariants(
    closes: list[float], interval: str
) -> None:
    start = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    n = len(closes)
    df = (
        pl.DataFrame(
            {
                "ts": [start + timedelta(minutes=i) for i in range(n)],
                "open": closes,
                "high": [c + 5.0 for c in closes],
                "low": [c - 5.0 for c in closes],
                "close": closes,
                "volume": [2.0 for _ in range(n)],
                "quote_volume": [2.0 * c for c in closes],
                "trade_count": [3 for _ in range(n)],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )

    out = resample_candles(df, interval)
    assert out.height >= 1
    assert out.get_column("ts").is_sorted()
    assert abs(float(out.get_column("volume").sum()) - 2.0 * n) < 1e-6
    assert int(out.get_column("trade_count").sum()) == 3 * n
    for row in out.iter_rows(named=True):
        assert row["high"] >= max(row["open"], row["close"])
        assert row["low"] <= min(row["open"], row["close"])
