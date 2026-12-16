"""Backtest runner, causality proofs, survivorship checks, and artifact persistence."""

from quant_engine.backtest.artifacts import SDK_VERSION, save_backtest_artifacts
from quant_engine.backtest.causality import (
    CausalityViolationError,
    verify_on_bar_checkpoints,
    verify_on_bar_full_prefix_replay,
    verify_vectorized_prefix_canary,
)
from quant_engine.backtest.engine import (
    BacktestResult,
    df_to_bars,
    run_on_bar_backtest,
    run_vectorized_backtest,
)
from quant_engine.backtest.futures_engine import run_futures_backtest
from quant_engine.backtest.universe import (
    UniverseSurvivorshipError,
    assert_symbol_in_universe_at_start,
    available_symbols_at_start,
)

__all__ = [
    "BacktestResult",
    "CausalityViolationError",
    "SDK_VERSION",
    "UniverseSurvivorshipError",
    "assert_symbol_in_universe_at_start",
    "available_symbols_at_start",
    "df_to_bars",
    "run_futures_backtest",
    "run_on_bar_backtest",
    "run_vectorized_backtest",
    "save_backtest_artifacts",
    "verify_on_bar_checkpoints",
    "verify_on_bar_full_prefix_replay",
    "verify_vectorized_prefix_canary",
]
