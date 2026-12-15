"""Phase 2 causality, golden oracle, dual-mode parity, immutability, survivorship & CLI tests."""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from dataclasses import FrozenInstanceError
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import polars as pl
import pytest

from quant_engine.backtest import (
    CausalityViolationError,
    UniverseSurvivorshipError,
    assert_symbol_in_universe_at_start,
    run_on_bar_backtest,
    run_vectorized_backtest,
    verify_on_bar_checkpoints,
    verify_on_bar_full_prefix_replay,
    verify_vectorized_prefix_canary,
)
from quant_engine.cli import main
from quant_engine.data import (
    CANDLE_COLUMNS,
    VENUE_BINANCE_SPOT,
    DataManifestEntry,
    atomic_write_parquet,
    raw_month_parquet_path,
    record_manifest_entry,
)
from quant_engine.execution import InstrumentSpec
from quant_sdk.context import BarContext
from quant_sdk.safety import UnsafeStrategyError, validate_strategy_ast
from quant_sdk.strategies.sma_crossover import SmaCrossoverStrategy, generate_signals
from quant_sdk.strategy import Strategy

SPEC = InstrumentSpec(
    venue=VENUE_BINANCE_SPOT,
    venue_symbol="BTCUSDT",
    tick_size=Decimal("0.01"),
    step_size=Decimal("0.0001"),
    min_notional=Decimal("10.00"),
)


def _df_from_closes(
    closes: list[float], *, opens: list[float] | None = None, start: datetime | None = None
) -> pl.DataFrame:
    t0 = start or datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    open_vals = opens if opens is not None else closes
    return (
        pl.DataFrame(
            {
                "ts": [t0 + timedelta(hours=i) for i in range(len(closes))],
                "open": open_vals,
                "high": [max(o, c) + 1.0 for o, c in zip(open_vals, closes, strict=True)],
                "low": [min(o, c) - 1.0 for o, c in zip(open_vals, closes, strict=True)],
                "close": closes,
                "volume": [10.0 for _ in closes],
                "quote_volume": [10.0 * c for c in closes],
                "trade_count": [20 for _ in closes],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )


def test_golden_sma_crossover_signal_oracle_and_double_shift_failure() -> None:
    # Hand-computed oracle for fast=2, slow=4:
    # closes: [100, 100, 100, 100, 90, 120, 130, 130]
    # idx 3: fast2=100, slow4=100
    # idx 4: fast2=95,  slow4=97.5  (fast < slow)
    # idx 5: fast2=105, slow4=102.5 -> BULLISH CROSSOVER on bar 5!
    # Engine executes at bar 6 open = 125.00 -> fill_price = 125.02 (1 bp ceil tick)
    closes = [100.0, 100.0, 100.0, 100.0, 90.0, 120.0, 130.0, 130.0]
    opens = [100.0, 100.0, 100.0, 100.0, 95.0, 100.0, 125.0, 130.0]
    df = _df_from_closes(closes, opens=opens)
    params = {"fast": 2, "slow": 4, "pct_cash": "1.0"}

    res = run_on_bar_backtest(
        df, SmaCrossoverStrategy(params), SPEC, initial_cash=Decimal("10000.00"), params=params
    )
    assert len(res.state.fills) == 1
    entry_fill = res.state.fills[0]
    expected_entry_ts = datetime(2024, 1, 1, 6, 0, tzinfo=UTC)
    assert entry_fill.time == expected_entry_ts
    assert entry_fill.raw_price == Decimal("125.0")
    assert entry_fill.fill_price == Decimal("125.02")

    # Double-shift failure test: mistakenly shifting signal by 1 bar delays entry to bar 7!
    def double_shifted_signals(
        frame: pl.DataFrame, cfg: Mapping[str, Any] | None = None
    ) -> pl.DataFrame:
        base = generate_signals(frame, cfg)
        return base.with_columns(pl.col("signal").shift(1).fill_null(0).alias("signal"))

    bad_res = run_vectorized_backtest(
        df, double_shifted_signals, SPEC, initial_cash=Decimal("10000.00"), params=params
    )
    assert bad_res.state.fills[0].time != expected_entry_ts
    assert bad_res.state.fills[0].time == datetime(2024, 1, 1, 7, 0, tzinfo=UTC)
    assert bad_res.state.fills != res.state.fills


def test_dual_mode_parity_on_bar_vs_vectorized() -> None:
    closes = [100.0 + 15.0 * math.sin(i * 0.35) for i in range(180)]
    df = _df_from_closes(closes)
    params = {"fast": 5, "slow": 15, "pct_cash": "0.8"}

    on_bar_res = run_on_bar_backtest(
        df, SmaCrossoverStrategy(params), SPEC, initial_cash=Decimal("10000.00"), params=params
    )
    vec_res = run_vectorized_backtest(
        df, generate_signals, SPEC, initial_cash=Decimal("10000.00"), params=params
    )

    assert len(on_bar_res.state.fills) >= 4
    assert on_bar_res.state.fills == vec_res.state.fills
    assert on_bar_res.state.cash == vec_res.state.cash
    assert on_bar_res.state.realized_pnl == vec_res.state.realized_pnl
    assert on_bar_res.state.total_fees == vec_res.state.total_fees
    assert on_bar_res.equity_curve == vec_res.equity_curve
    assert on_bar_res.metrics == vec_res.metrics


def test_causality_full_prefix_replay_checkpoints_and_vectorized_canary() -> None:
    closes_small = [100.0 + 10.0 * math.sin(i * 0.4) for i in range(80)]
    df_small = _df_from_closes(closes_small)
    params = {"fast": 4, "slow": 10}

    verify_on_bar_full_prefix_replay(df_small, lambda: SmaCrossoverStrategy(params), params)
    verify_vectorized_prefix_canary(df_small, generate_signals, params)

    closes_large = [100.0 + 12.0 * math.sin(i * 0.25) for i in range(300)]
    df_large = _df_from_closes(closes_large)
    checkpoints = verify_on_bar_checkpoints(
        df_large, lambda: SmaCrossoverStrategy(params), params, step=60
    )
    assert len(checkpoints) >= 5


def test_intentionally_leaky_strategy_is_rejected_by_canary_and_ast() -> None:
    closes = [100.0 + 10.0 * math.sin(i * 0.3) for i in range(80)]
    df = _df_from_closes(closes)

    def leaky_future_shift(
        frame: pl.DataFrame, _params: Mapping[str, Any] | None = None
    ) -> pl.DataFrame:
        return frame.select(
            pl.col("ts"),
            pl.when(pl.col("close").shift(-1) > pl.col("close"))
            .then(pl.lit(1, dtype=pl.Int8))
            .otherwise(pl.lit(0, dtype=pl.Int8))
            .alias("signal"),
        )

    with pytest.raises(CausalityViolationError):
        verify_vectorized_prefix_canary(df, leaky_future_shift)

    leaky_source = """
import os
def generate_signals(df):
    return df.with_columns(pl.col("close").shift(-1))
"""
    with pytest.raises(UnsafeStrategyError):
        validate_strategy_ast(leaky_source)

    centered_source = """
def generate_signals(df):
    return df["close"].rolling(5, center=True).mean()
"""
    with pytest.raises(UnsafeStrategyError):
        validate_strategy_ast(centered_source)


class _MutatingCheckStrategy(Strategy):
    lookback_window = 5

    def __init__(self) -> None:
        self.checked = False

    def on_bar(self, ctx: BarContext) -> None:
        if len(ctx.history) >= 3 and not self.checked:
            self.checked = True
            with pytest.raises(FrozenInstanceError):
                ctx.cash = Decimal("0")  # type: ignore[misc]  # verify frozen BarContext
            with pytest.raises(TypeError):
                ctx.params["injected"] = True  # type: ignore[index]  # verify MappingProxyType
            w1 = ctx.history.window(2)
            w1.pop()
            assert len(ctx.history.window(2)) == 2
            with pytest.raises(ValueError, match="lookback_window"):
                ctx.history.window(10)


def test_ctx_immutability_and_bounded_history_window() -> None:
    df = _df_from_closes([100.0, 101.0, 102.0, 103.0, 104.0])
    strat = _MutatingCheckStrategy()
    run_on_bar_backtest(df, strat, SPEC, params={"alpha": 1})
    assert strat.checked


def test_disappearing_symbol_survivorship_check(tmp_path: Path) -> None:
    jan_entry = DataManifestEntry(
        venue=VENUE_BINANCE_SPOT,
        venue_symbol="OLDCOINUSDT",
        interval="1m",
        month="2024-01",
        sha256="a" * 64,
        first_bar_ts=1_704_067_200_000,
        last_bar_ts=1_704_067_260_000,
        bar_count=2,
        gap_count=0,
    )
    mar_entry = DataManifestEntry(
        venue=VENUE_BINANCE_SPOT,
        venue_symbol="NEWCOINUSDT",
        interval="1m",
        month="2024-03",
        sha256="b" * 64,
        first_bar_ts=1_709_251_200_000,
        last_bar_ts=1_709_251_260_000,
        bar_count=2,
        gap_count=0,
    )
    record_manifest_entry(tmp_path, jan_entry)
    record_manifest_entry(tmp_path, mar_entry)

    jan_start = datetime(2024, 1, 5, 0, 0, tzinfo=UTC)
    assert_symbol_in_universe_at_start(tmp_path, "OLDCOINUSDT", jan_start)
    with pytest.raises(UniverseSurvivorshipError):
        assert_symbol_in_universe_at_start(tmp_path, "NEWCOINUSDT", jan_start)

    # Disappeared symbol cannot start in 2024-03 either
    mar_start = datetime(2024, 3, 2, 0, 0, tzinfo=UTC)
    assert_symbol_in_universe_at_start(tmp_path, "NEWCOINUSDT", mar_start)
    with pytest.raises(UniverseSurvivorshipError):
        assert_symbol_in_universe_at_start(tmp_path, "OLDCOINUSDT", mar_start)


def test_cli_backtest_writes_artifacts_and_strategy_snapshot(tmp_path: Path, capsys) -> None:
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    closes = [100.0 + 10.0 * math.sin(i * 0.35) for i in range(180)]
    df = _df_from_closes(closes, start=t0)
    # Build 1m data spanning 3 hours (enough bars at 1m for fast=5, slow=15)
    df_1m = _df_from_closes(closes, start=t0).with_columns(
        pl.datetime_range(t0, t0 + timedelta(minutes=179), interval="1m", time_zone="UTC")
        .cast(pl.Datetime("ms", "UTC"))
        .alias("ts")
    )
    atomic_write_parquet(df_1m, raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01"))
    record_manifest_entry(
        tmp_path,
        DataManifestEntry(
            venue=VENUE_BINANCE_SPOT,
            venue_symbol="BTCUSDT",
            interval="1m",
            month="2024-01",
            sha256="c" * 64,
            first_bar_ts=int(t0.timestamp() * 1000),
            last_bar_ts=int((t0 + timedelta(minutes=179)).timestamp() * 1000),
            bar_count=180,
            gap_count=0,
        ),
    )
    _ = df  # silence unused

    rc = main(
        [
            "backtest",
            "--strategy",
            "sma_crossover",
            "--symbol",
            "BTCUSDT",
            "--interval",
            "1m",
            "--params",
            '{"fast": 5, "slow": 15}',
            "--data-dir",
            str(tmp_path),
            "--json",
        ]
    )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    artifact_dir = Path(payload["artifact_dir"])
    assert (artifact_dir / "strategy.py").exists()
    assert (artifact_dir / "metrics.json").exists()
    assert (artifact_dir / "equity_curve.json").exists()
    assert (artifact_dir / "drawdown_curve.json").exists()
    assert (artifact_dir / "trades.json").exists()
    assert (artifact_dir / "manifest.json").exists()
    assert payload["metrics"]["total_fills"] > 0
