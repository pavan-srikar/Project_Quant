"""Golden fixtures and Hypothesis property tests for pure Decimal FillCore & metrics."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import cast

import polars as pl
from hypothesis import given, settings
from hypothesis import strategies as st

from quant_engine.backtest import run_on_bar_backtest
from quant_engine.execution import (
    ExecutionEvent,
    InstrumentSpec,
    LedgerState,
    OrderSide,
    apply_execution_event,
)
from quant_engine.metrics import compute_daily_sharpe, compute_drawdown_series, compute_metrics
from quant_sdk.context import BarContext
from quant_sdk.strategy import OrderIntent, Strategy

SPEC = InstrumentSpec(
    venue="binance_spot",
    venue_symbol="BTCUSDT",
    tick_size=Decimal("0.01"),
    step_size=Decimal("0.01"),
    min_notional=Decimal("10.00"),
    taker_fee_bps=Decimal("10"),
    slippage_bps=Decimal("1"),
)


def test_golden_standard_entry_and_exit_exact_decimal() -> None:
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=1)
    state = LedgerState(cash=Decimal("10000.00"), initial_cash=Decimal("10000.00"))

    # Entry: 10.00 units at raw 100.00 -> 1 bp adverse slippage = 100.01
    # Notional = 1000.10, fee (10 bps) = 1.0001, cash_after = 8998.8999
    buy_ev = ExecutionEvent(
        venue_symbol="BTCUSDT",
        side="BUY",
        price=Decimal("100.00"),
        time=t0,
        source="bar_open",
        qty=Decimal("10.00"),
    )
    out1 = apply_execution_event(state, buy_ev, SPEC)
    assert out1.rejected_reason is None
    assert out1.fill is not None
    assert out1.fill.fill_price == Decimal("100.01")
    assert out1.fill.notional == Decimal("1000.10000000")
    assert out1.fill.fee == Decimal("1.00010000")
    assert out1.state.cash == Decimal("8998.89990000")

    # Exit: 10.00 units at raw 200.00 -> 1 bp adverse slippage = 199.98
    # Notional = 1999.80, fee = 1.9998, realized_pnl = (199.98 - 100.01)*10 = 999.70
    # Cash after = 8998.8999 + 1999.80 - 1.9998 = 10996.7001
    sell_ev = ExecutionEvent(
        venue_symbol="BTCUSDT",
        side="SELL",
        price=Decimal("200.00"),
        time=t1,
        source="bar_open",
        qty=Decimal("10.00"),
    )
    out2 = apply_execution_event(out1.state, sell_ev, SPEC)
    assert out2.rejected_reason is None
    assert out2.fill is not None
    assert out2.fill.fill_price == Decimal("199.98")
    assert out2.fill.notional == Decimal("1999.80000000")
    assert out2.fill.fee == Decimal("1.99980000")
    assert out2.fill.realized_pnl == Decimal("999.70000000")
    assert out2.state.cash == Decimal("10996.70010000")
    assert out2.state.positions == {}


def test_golden_partial_close_preserves_avg_entry_and_sl_tp() -> None:
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=1)
    state = LedgerState(cash=Decimal("10000.00"), initial_cash=Decimal("10000.00"))

    entry_ev = ExecutionEvent(
        venue_symbol="BTCUSDT",
        side="BUY",
        price=Decimal("100.00"),
        time=t0,
        source="bar_open",
        qty=Decimal("10.00"),
        sl_price=Decimal("90.00"),
        tp_price=Decimal("150.00"),
    )
    out1 = apply_execution_event(state, entry_ev, SPEC)
    assert out1.fill is not None
    assert out1.state.positions["BTCUSDT"].avg_entry == Decimal("100.01")

    # Partial close 40% (4.00 units) at raw 120.00 -> 120*0.9999 = 119.988 -> floor tick 119.98
    partial_ev = ExecutionEvent(
        venue_symbol="BTCUSDT",
        side="SELL",
        price=Decimal("120.00"),
        time=t1,
        source="manual_market",
        pct_position=Decimal("0.40"),
    )
    out2 = apply_execution_event(out1.state, partial_ev, SPEC)
    assert out2.rejected_reason is None
    assert out2.fill is not None
    assert out2.fill.qty == Decimal("4.00")
    assert out2.fill.fill_price == Decimal("119.98")
    assert out2.fill.realized_pnl == Decimal("79.88000000")  # (119.98 - 100.01) * 4
    assert out2.fill.fee == Decimal("0.47992000")  # (119.98 * 4) * 0.001

    rem_pos = out2.state.positions["BTCUSDT"]
    assert rem_pos.qty == Decimal("6.00")
    assert rem_pos.avg_entry == Decimal("100.01")
    assert rem_pos.sl_price == Decimal("90.00")
    assert rem_pos.tp_price == Decimal("150.00")


def test_filters_step_size_min_notional_and_spot_long_only_guards() -> None:
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    state = LedgerState(cash=Decimal("100.00"), initial_cash=Decimal("100.00"))

    # Short disabled when flat
    short_out = apply_execution_event(
        state,
        ExecutionEvent("BTCUSDT", "SELL", Decimal("100.00"), t0, "bar_open", qty=Decimal("1.00")),
        SPEC,
    )
    assert short_out.fill is None
    assert short_out.rejected_reason is not None

    # Below MIN_NOTIONAL (< 10.00)
    small_out = apply_execution_event(
        state,
        ExecutionEvent("BTCUSDT", "BUY", Decimal("100.00"), t0, "bar_open", qty=Decimal("0.05")),
        SPEC,
    )
    assert small_out.fill is None
    assert "MIN_NOTIONAL" in (small_out.rejected_reason or "")

    # step_size ROUND_DOWN: 0.509 -> 0.50
    round_out = apply_execution_event(
        state,
        ExecutionEvent("BTCUSDT", "BUY", Decimal("100.00"), t0, "bar_open", qty=Decimal("0.509")),
        SPEC,
    )
    assert round_out.fill is not None
    assert round_out.fill.qty == Decimal("0.50")


class _EnterWithSlTpOnce(Strategy):
    def on_bar(self, ctx: BarContext) -> OrderIntent | None:
        if ctx.bar_index == 0:
            return OrderIntent(
                side="BUY",
                qty=Decimal("1.00"),
                sl_price=Decimal("95.00"),
                tp_price=Decimal("110.00"),
            )
        return None


def test_same_bar_sl_tp_ambiguity_resolves_sl_first() -> None:
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    # Bar 0 emits entry; Bar 1 opens at 100, rises, hits BOTH low=94 (SL) and high=115 (TP)
    df = pl.DataFrame(
        {
            "ts": [t0, t0 + timedelta(hours=1)],
            "open": [100.0, 100.0],
            "high": [101.0, 115.0],
            "low": [99.0, 94.0],
            "close": [100.5, 108.0],
            "volume": [10.0, 10.0],
            "quote_volume": [1000.0, 1080.0],
            "trade_count": [10, 10],
        }
    ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))

    res = run_on_bar_backtest(df, _EnterWithSlTpOnce(), SPEC, initial_cash=Decimal("1000.00"))
    assert len(res.state.fills) == 2
    assert res.state.fills[0].source == "bar_open"
    assert res.state.fills[1].source == "sl_hit"
    assert res.state.fills[1].raw_price == Decimal("95.00")


def test_sharpe_uses_sqrt_365_on_daily_utc_returns() -> None:
    t0 = datetime(2024, 1, 1, 23, 0, tzinfo=UTC)
    pts = [
        (t0, Decimal("100.0"), Decimal("100.0")),
        (t0 + timedelta(days=1), Decimal("102.0"), Decimal("102.0")),
        (t0 + timedelta(days=2), Decimal("103.02"), Decimal("103.02")),
        (t0 + timedelta(days=3), Decimal("106.1106"), Decimal("106.1106")),
    ]
    curve = compute_drawdown_series(pts)
    sharpe = compute_daily_sharpe(curve)
    # Daily returns: 0.02, 0.01, 0.03 -> mean=0.02, sample std=0.01 -> 2 * sqrt(365)
    assert abs(sharpe - 2.0 * (365.0**0.5)) < 1e-6


def test_metrics_profit_factor_zero_loss_is_json_safe() -> None:
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    state = LedgerState(cash=Decimal("10000.00"), initial_cash=Decimal("10000.00"))
    out1 = apply_execution_event(
        state,
        ExecutionEvent("BTCUSDT", "BUY", Decimal("100.00"), t0, "bar_open", qty=Decimal("10.00")),
        SPEC,
    )
    out2 = apply_execution_event(
        out1.state,
        ExecutionEvent(
            "BTCUSDT",
            "SELL",
            Decimal("200.00"),
            t0 + timedelta(days=1),
            "bar_open",
            qty=Decimal("10.00"),
        ),
        SPEC,
    )
    metrics, _ = compute_metrics(
        [
            (t0, Decimal("10000"), Decimal("10000")),
            (t0 + timedelta(days=1), out2.state.cash, out2.state.cash),
        ],
        out2.state.fills,
        Decimal("10000"),
    )
    assert metrics.profit_factor is None


@given(
    events=st.lists(
        st.tuples(
            st.sampled_from(["BUY", "SELL"]),
            st.decimals(min_value=Decimal("10"), max_value=Decimal("500"), places=2),
            st.decimals(min_value=Decimal("0.10"), max_value=Decimal("2.00"), places=2),
        ),
        min_size=1,
        max_size=30,
    )
)
@settings(max_examples=40)
def test_hypothesis_fill_core_cash_conservation_and_rounding(
    events: list[tuple[str, Decimal, Decimal]],
) -> None:
    initial_cash = Decimal("5000.00000000")
    state = LedgerState(cash=initial_cash, initial_cash=initial_cash)
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)

    for idx, (side, price, qty) in enumerate(events):
        ev = ExecutionEvent(
            venue_symbol="BTCUSDT",
            side=cast(OrderSide, side),
            price=price,
            time=t0 + timedelta(minutes=idx),
            source="bar_open",
            qty=qty,
        )
        outcome = apply_execution_event(state, ev, SPEC)
        state = outcome.state

        assert state.cash >= Decimal("0")
        if outcome.fill is not None:
            assert outcome.fill.qty % SPEC.step_size == Decimal("0")
            assert outcome.fill.fill_price % SPEC.tick_size == Decimal("0")

    buy_notional = sum((f.notional for f in state.fills if f.side == "BUY"), start=Decimal("0"))
    sell_notional = sum((f.notional for f in state.fills if f.side == "SELL"), start=Decimal("0"))
    fees = sum((f.fee for f in state.fills), start=Decimal("0"))
    assert state.cash == initial_cash - buy_notional + sell_notional - fees
