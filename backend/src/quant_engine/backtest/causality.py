"""No-lookahead causality proofs: full prefix replay, sampled checkpoints, and canary gate."""

from __future__ import annotations

import random
from collections.abc import Callable, Mapping
from decimal import Decimal
from typing import Any

import polars as pl

from quant_engine.backtest.engine import (
    _intent_to_event,
    _position_snapshot,
    _process_bar_brackets,
    df_to_bars,
)
from quant_engine.execution import InstrumentSpec, LedgerState, apply_execution_event
from quant_sdk.context import BarContext, History
from quant_sdk.strategy import OrderIntent, Strategy

DEFAULT_CAUSALITY_SPEC = InstrumentSpec(
    venue="binance_spot",
    venue_symbol="BTCUSDT",
    tick_size=Decimal("0.01"),
    step_size=Decimal("0.0001"),
    min_notional=Decimal("10.00"),
)


class CausalityViolationError(AssertionError):
    """Raised when a strategy or signal generator leaks future bar information."""


def _collect_on_bar_intents(
    bars_slice: list[Any],
    strategy: Strategy,
    params: Mapping[str, Any] | None,
    instrument: InstrumentSpec,
    initial_cash: Decimal,
) -> list[list[OrderIntent]]:
    history = History(lookback_window=strategy.lookback_window)
    cfg = dict(params or {})
    state = LedgerState(cash=initial_cash, initial_cash=initial_cash)
    pending: list[OrderIntent] = []
    outputs: list[list[OrderIntent]] = []

    for idx, bar in enumerate(bars_slice):
        for intent in pending:
            ev = _intent_to_event(intent, bar, instrument.venue_symbol)
            state = apply_execution_event(state, ev, instrument).state
        pending = []

        state, _ = _process_bar_brackets(state, bar, instrument)
        equity = state.mark_equity({instrument.venue_symbol: Decimal(str(bar.close))})

        history._append(bar)
        ctx = BarContext(
            bar=bar,
            history=history,
            position=_position_snapshot(state, instrument.venue_symbol),
            cash=state.cash,
            equity=equity,
            params=cfg,
            bar_index=idx,
        )
        emitted = strategy.on_bar(ctx)
        if emitted is None:
            step_intents: list[OrderIntent] = []
        elif isinstance(emitted, OrderIntent):
            step_intents = [emitted]
        else:
            step_intents = list(emitted)
        outputs.append(step_intents)
        pending = step_intents

    return outputs


def verify_on_bar_full_prefix_replay(
    df: pl.DataFrame,
    strategy_factory: Callable[[], Strategy],
    params: Mapping[str, Any] | None = None,
    *,
    instrument: InstrumentSpec = DEFAULT_CAUSALITY_SPEC,
    initial_cash: Decimal = Decimal("10000"),
) -> None:
    """Prove Strategy.on_bar(ctx) produces identical outputs across all prefixes df[:k]."""
    bars = df_to_bars(df)
    full_outputs = _collect_on_bar_intents(
        bars, strategy_factory(), params, instrument, initial_cash
    )

    for k in range(1, len(bars) + 1):
        prefix_outputs = _collect_on_bar_intents(
            bars[:k], strategy_factory(), params, instrument, initial_cash
        )
        if prefix_outputs != full_outputs[:k]:
            raise CausalityViolationError(f"Full prefix replay mismatch at prefix length k={k}")


def verify_on_bar_checkpoints(
    df: pl.DataFrame,
    strategy_factory: Callable[[], Strategy],
    params: Mapping[str, Any] | None = None,
    *,
    step: int = 50,
    random_samples: int = 5,
    seed: int = 42,
    instrument: InstrumentSpec = DEFAULT_CAUSALITY_SPEC,
    initial_cash: Decimal = Decimal("10000"),
) -> list[int]:
    """Prove Strategy.on_bar(ctx) parity from reset state across sampled checkpoints."""
    bars = df_to_bars(df)
    n = len(bars)
    if n == 0:
        return []

    full_outputs = _collect_on_bar_intents(
        bars, strategy_factory(), params, instrument, initial_cash
    )
    points = {1, n}
    points.update(range(step, n + 1, step))
    if n > 2 and random_samples > 0:
        rng = random.Random(seed)
        k_sample = min(random_samples, n - 2)
        points.update(rng.sample(range(2, n), k_sample))

    checkpoints = sorted(points)
    for k in checkpoints:
        prefix_outputs = _collect_on_bar_intents(
            bars[:k], strategy_factory(), params, instrument, initial_cash
        )
        if prefix_outputs != full_outputs[:k]:
            raise CausalityViolationError(f"Checkpoint prefix replay mismatch at k={k}")
    return checkpoints


def verify_vectorized_prefix_canary(
    df: pl.DataFrame,
    signal_fn: Callable[[pl.DataFrame, Mapping[str, Any] | None], pl.DataFrame],
    params: Mapping[str, Any] | None = None,
    *,
    step: int = 25,
    random_samples: int = 5,
    seed: int = 42,
) -> list[int]:
    """Gate vectorized generate_signals(df): df[:k] output must equal df[:N][:k]."""
    ordered = df.sort("ts") if not df.is_empty() else df
    n = ordered.height
    if n == 0:
        return []

    full_sig = signal_fn(ordered, params)
    points = {1, n}
    points.update(range(step, n + 1, step))
    if n > 2 and random_samples > 0:
        rng = random.Random(seed)
        k_sample = min(random_samples, n - 2)
        points.update(rng.sample(range(2, n), k_sample))

    checkpoints = sorted(points)
    for k in checkpoints:
        prefix_sig = signal_fn(ordered.slice(0, k), params)
        expected = full_sig.slice(0, k)
        if not prefix_sig.equals(expected):
            raise CausalityViolationError(
                f"Vectorized prefix-truncation canary failed at k={k} (future lookahead detected)"
            )
    return checkpoints
