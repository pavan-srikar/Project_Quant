"""Backtest engine adapter feeding FillCore with t+1 open and intra-bar SL/TP path-walk."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any

import polars as pl

from quant_engine.execution import (
    ExecutionEvent,
    InstrumentSpec,
    LedgerState,
    apply_execution_event,
)
from quant_engine.metrics import BacktestMetrics, EquityPoint, compute_metrics
from quant_sdk.context import Bar, BarContext, History, PositionSnapshot
from quant_sdk.strategy import OrderIntent, Strategy


@dataclass(frozen=True)
class BacktestResult:
    """Complete deterministic output of a backtest run."""

    run_id: str
    state: LedgerState
    metrics: BacktestMetrics
    equity_curve: tuple[EquityPoint, ...]
    execution_events: tuple[ExecutionEvent, ...]


def df_to_bars(df: pl.DataFrame) -> list[Bar]:
    """Convert canonical candle DataFrame into immutable Bar objects."""
    if df.is_empty():
        return []
    ordered = df.sort("ts")
    bars: list[Bar] = []
    for row in ordered.iter_rows(named=True):
        bars.append(
            Bar(
                ts=row["ts"],
                open=float(row["open"]),
                high=float(row["high"]),
                low=float(row["low"]),
                close=float(row["close"]),
                volume=float(row["volume"]),
                quote_volume=float(row["quote_volume"]),
                trade_count=int(row["trade_count"]),
            )
        )
    return bars


def _to_decimal(value: float | str | Decimal) -> Decimal:
    return value if isinstance(value, Decimal) else Decimal(str(value))


def _process_bar_brackets(
    state: LedgerState,
    bar: Bar,
    instrument: InstrumentSpec,
) -> tuple[LedgerState, list[ExecutionEvent]]:
    """Evaluate gap-at-open and intra-bar O->L->H->C / O->H->L->C SL/TP path-walk.

    Same-bar SL+TP ambiguity always resolves SL-first.
    """
    pos = state.positions.get(instrument.venue_symbol)
    if pos is None or pos.qty <= Decimal("0"):
        return state, []

    sl = pos.sl_price
    tp = pos.tp_price
    if sl is None and tp is None:
        return state, []

    bar_open = _to_decimal(bar.open)
    bar_high = _to_decimal(bar.high)
    bar_low = _to_decimal(bar.low)

    event: ExecutionEvent | None = None
    # 1. Open gap checks (SL-first)
    if sl is not None and bar_open <= sl:
        event = ExecutionEvent(
            venue_symbol=instrument.venue_symbol,
            side="SELL",
            price=bar_open,
            time=bar.ts,
            source="sl_gap",
            qty=pos.qty,
        )
    elif tp is not None and bar_open >= tp:
        event = ExecutionEvent(
            venue_symbol=instrument.venue_symbol,
            side="SELL",
            price=bar_open,
            time=bar.ts,
            source="tp_gap",
            qty=pos.qty,
        )
    else:
        # 2. Intra-bar path-walk: rising O->L->H->C vs falling O->H->L->C;
        # ambiguous same-bar SL+TP resolves SL-first regardless of candle color.
        sl_hit = sl is not None and bar_low <= sl
        tp_hit = tp is not None and bar_high >= tp
        if sl_hit and sl is not None:
            event = ExecutionEvent(
                venue_symbol=instrument.venue_symbol,
                side="SELL",
                price=sl,
                time=bar.ts,
                source="sl_hit",
                qty=pos.qty,
            )
        elif tp_hit and tp is not None:
            event = ExecutionEvent(
                venue_symbol=instrument.venue_symbol,
                side="SELL",
                price=tp,
                time=bar.ts,
                source="tp_hit",
                qty=pos.qty,
            )

    if event is None:
        return state, []

    outcome = apply_execution_event(state, event, instrument)
    return outcome.state, [event] if outcome.fill is not None else []


def _intent_to_event(intent: OrderIntent, bar: Bar, venue_symbol: str) -> ExecutionEvent:
    return ExecutionEvent(
        venue_symbol=venue_symbol,
        side=intent.side,
        price=_to_decimal(bar.open),
        time=bar.ts,
        source="bar_open",
        qty=intent.qty,
        pct_cash=intent.pct_cash,
        pct_position=intent.pct_position,
        sl_price=intent.sl_price,
        tp_price=intent.tp_price,
    )


def _position_snapshot(state: LedgerState, venue_symbol: str) -> PositionSnapshot | None:
    pos = state.positions.get(venue_symbol)
    if pos is None:
        return None
    return PositionSnapshot(
        venue_symbol=pos.venue_symbol,
        qty=pos.qty,
        avg_entry=pos.avg_entry,
        sl_price=pos.sl_price,
        tp_price=pos.tp_price,
    )


def run_on_bar_backtest(
    df: pl.DataFrame,
    strategy: Strategy,
    instrument: InstrumentSpec,
    *,
    initial_cash: Decimal = Decimal("10000"),
    params: Mapping[str, Any] | None = None,
    run_id: str | None = None,
) -> BacktestResult:
    """Execute a Strategy.on_bar(ctx) backtest using FillCore."""
    bars = df_to_bars(df)
    state = LedgerState(cash=initial_cash, initial_cash=initial_cash)
    history = History(lookback_window=strategy.lookback_window)
    pending_intents: list[OrderIntent] = []
    executed_events: list[ExecutionEvent] = []
    equity_points: list[tuple[datetime, Decimal, Decimal]] = []
    cfg = dict(params or {})

    for idx, bar in enumerate(bars):
        # 1. Execute intents emitted at close of bar t-1 on bar t open
        for intent in pending_intents:
            event = _intent_to_event(intent, bar, instrument.venue_symbol)
            outcome = apply_execution_event(state, event, instrument)
            state = outcome.state
            if outcome.fill is not None:
                executed_events.append(event)
        pending_intents = []

        # 2. Check open-position SL/TP brackets on bar t (gap + intra-bar path-walk)
        state, bracket_events = _process_bar_brackets(state, bar, instrument)
        executed_events.extend(bracket_events)

        # 3. Mark equity at close of bar t and expose closed bar t to strategy
        close_price = _to_decimal(bar.close)
        equity = state.mark_equity({instrument.venue_symbol: close_price})
        equity_points.append((bar.ts, equity, state.cash))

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
        if isinstance(emitted, OrderIntent):
            pending_intents = [emitted]
        elif isinstance(emitted, list):
            pending_intents = list(emitted)

    metrics, equity_curve = compute_metrics(equity_points, state.fills, initial_cash)
    return BacktestResult(
        run_id=run_id or str(uuid.uuid4()),
        state=state,
        metrics=metrics,
        equity_curve=tuple(equity_curve),
        execution_events=tuple(executed_events),
    )


def run_vectorized_backtest(
    df: pl.DataFrame,
    signal_fn: Callable[[pl.DataFrame, Mapping[str, Any] | None], pl.DataFrame],
    instrument: InstrumentSpec,
    *,
    initial_cash: Decimal = Decimal("10000"),
    params: Mapping[str, Any] | None = None,
    pct_cash: Decimal = Decimal("1.0"),
    run_id: str | None = None,
) -> BacktestResult:
    """Execute a vectorized generate_signals(df, params) backtest using identical FillCore."""
    ordered_df = df.sort("ts") if not df.is_empty() else df
    bars = df_to_bars(ordered_df)
    cfg = dict(params or {})
    sig_df = signal_fn(ordered_df, cfg)
    signals_by_ts: dict[datetime, dict[str, Any]] = {
        row["ts"]: row for row in sig_df.iter_rows(named=True)
    }

    state = LedgerState(cash=initial_cash, initial_cash=initial_cash)
    pending_intents: list[OrderIntent] = []
    executed_events: list[ExecutionEvent] = []
    equity_points: list[tuple[datetime, Decimal, Decimal]] = []

    effective_pct = Decimal(str(cfg.get("pct_cash", pct_cash)))

    for bar in bars:
        for intent in pending_intents:
            event = _intent_to_event(intent, bar, instrument.venue_symbol)
            outcome = apply_execution_event(state, event, instrument)
            state = outcome.state
            if outcome.fill is not None:
                executed_events.append(event)
        pending_intents = []

        state, bracket_events = _process_bar_brackets(state, bar, instrument)
        executed_events.extend(bracket_events)

        close_price = _to_decimal(bar.close)
        equity = state.mark_equity({instrument.venue_symbol: close_price})
        equity_points.append((bar.ts, equity, state.cash))

        sig_row = signals_by_ts.get(bar.ts)
        if sig_row is not None:
            raw_sig = sig_row.get("signal")
            sig = int(raw_sig) if raw_sig is not None else 0
            pos = state.positions.get(instrument.venue_symbol)
            sl_val = sig_row.get("sl_price")
            tp_val = sig_row.get("tp_price")
            sl_dec = _to_decimal(sl_val) if sl_val is not None else None
            tp_dec = _to_decimal(tp_val) if tp_val is not None else None
            if sig == 1 and pos is None:
                pending_intents = [
                    OrderIntent(
                        side="BUY",
                        pct_cash=effective_pct,
                        sl_price=sl_dec,
                        tp_price=tp_dec,
                    )
                ]
            elif sig == -1 and pos is not None:
                pending_intents = [OrderIntent(side="SELL", pct_position=Decimal("1"))]

    metrics, equity_curve = compute_metrics(equity_points, state.fills, initial_cash)
    return BacktestResult(
        run_id=run_id or str(uuid.uuid4()),
        state=state,
        metrics=metrics,
        equity_curve=tuple(equity_curve),
        execution_events=tuple(executed_events),
    )
