"""USDⓈ-M Futures backtest engine with funding settlements, mark price, & margin brackets."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import ROUND_DOWN, Decimal
from typing import Any

import polars as pl

from quant_engine.backtest.engine import BacktestResult, df_to_bars
from quant_engine.data.futures_data import MarginBracket, compute_maintenance_margin
from quant_engine.execution import (
    ExecutionEvent,
    ExecutionSource,
    FillRecord,
    InstrumentSpec,
    LedgerState,
    OrderSide,
)
from quant_engine.metrics import compute_metrics
from quant_sdk.context import BarContext, History, PositionSnapshot
from quant_sdk.strategy import OrderIntent, Strategy

USDT_QUANT = Decimal("0.00000001")


def _d(v: float | str | Decimal) -> Decimal:
    return v if isinstance(v, Decimal) else Decimal(str(v))


def run_futures_backtest(
    df: pl.DataFrame,
    strategy: Strategy,
    instrument: InstrumentSpec,
    *,
    funding_df: pl.DataFrame,
    mark_df: pl.DataFrame,
    brackets: list[MarginBracket],
    leverage: int = 5,
    initial_cash: Decimal = Decimal("10000"),
    params: dict[str, Any] | None = None,
    lookback_window: int = 2048,
    run_id: str | None = None,
) -> BacktestResult:
    """Run causal USDⓈ-M Futures simulation with 8h funding and mark-price liquidation."""
    rid = run_id or str(uuid.uuid4())
    bars = df_to_bars(df)
    if not bars:
        raise ValueError("Cannot run futures backtest on empty DataFrame")

    max_lev = brackets[0].initial_leverage if brackets else 20
    if leverage < 1 or leverage > max_lev:
        raise ValueError(f"Requested leverage {leverage}x exceeds tier maximum {max_lev}x")

    funding_map: dict[datetime, Decimal] = {}
    if not funding_df.is_empty():
        for row in funding_df.iter_rows(named=True):
            funding_map[row["ts"]] = _d(row["funding_rate"])

    mark_map: dict[datetime, Decimal] = {}
    if not mark_df.is_empty():
        for row in mark_df.iter_rows(named=True):
            mark_map[row["ts"]] = _d(row["close"])

    cash = _d(initial_cash)
    signed_qty = Decimal("0")  # >0 LONG, <0 SHORT
    entry_price = Decimal("0")
    fee_rate = instrument.taker_fee_bps / Decimal("10000")
    slip_rate = instrument.slippage_bps / Decimal("10000")

    raw_points: list[tuple[datetime, Decimal, Decimal]] = []
    events: list[ExecutionEvent] = []
    fills: list[FillRecord] = []
    pending_side: OrderSide | None = None
    pending_qty: Decimal | None = None
    history = History(lookback_window=lookback_window)

    def _exec(
        side: OrderSide, raw_price: Decimal, ts: datetime, qty: Decimal, source: ExecutionSource
    ) -> None:
        nonlocal cash, signed_qty, entry_price
        fill_p = (
            raw_price * (Decimal("1") + slip_rate)
            if side == "BUY"
            else raw_price * (Decimal("1") - slip_rate)
        )
        fill_p = (fill_p / instrument.tick_size).quantize(
            Decimal("1"), rounding=ROUND_DOWN
        ) * instrument.tick_size
        q = (qty / instrument.step_size).quantize(
            Decimal("1"), rounding=ROUND_DOWN
        ) * instrument.step_size
        if q <= Decimal("0"):
            return

        notional = (q * fill_p).quantize(USDT_QUANT, rounding=ROUND_DOWN)
        fee = (notional * fee_rate).quantize(USDT_QUANT, rounding=ROUND_DOWN)
        realized = Decimal("0")
        delta = q if side == "BUY" else -q
        if (
            signed_qty == Decimal("0")
            or (signed_qty > 0 and delta > 0)
            or (signed_qty < 0 and delta < 0)
        ):
            total_abs = abs(signed_qty) + q
            entry_price = (
                (abs(signed_qty) * entry_price + q * fill_p) / total_abs
                if total_abs > 0
                else fill_p
            )
            signed_qty += delta
        else:
            prev_sign = 1 if signed_qty > Decimal("0") else -1
            close_q = min(abs(signed_qty), q)
            realized = (
                (fill_p - entry_price) * close_q
                if signed_qty > 0
                else (entry_price - fill_p) * close_q
            ).quantize(USDT_QUANT, rounding=ROUND_DOWN)
            new_qty = signed_qty + delta
            if new_qty == Decimal("0"):
                entry_price = Decimal("0")
            elif (prev_sign > 0 and new_qty < Decimal("0")) or (
                prev_sign < 0 and new_qty > Decimal("0")
            ):
                entry_price = fill_p
            signed_qty = new_qty

        cash = (cash + realized - fee).quantize(USDT_QUANT)
        ev = ExecutionEvent(
            venue_symbol=instrument.venue_symbol,
            side=side,
            price=raw_price,
            time=ts,
            source=source,
            qty=q,
        )
        events.append(ev)
        fills.append(
            FillRecord(
                fill_id=len(fills) + 1,
                venue_symbol=instrument.venue_symbol,
                side=side,
                source=source,
                time=ts,
                raw_price=raw_price,
                fill_price=fill_p,
                qty=q,
                notional=notional,
                fee=fee,
                realized_pnl=realized,
                position_qty_after=abs(signed_qty),
                avg_entry_after=entry_price if signed_qty != Decimal("0") else None,
                cash_after=cash,
            )
        )

    for idx, bar in enumerate(bars):
        if pending_side is not None:
            open_p = _d(bar.open)
            target_q = pending_qty or ((cash * _d(leverage) * Decimal("0.95")) / open_p)
            if pending_qty is None and (
                (pending_side == "SELL" and signed_qty > Decimal("0"))
                or (pending_side == "BUY" and signed_qty < Decimal("0"))
            ):
                target_q = abs(signed_qty)
            _exec(pending_side, open_p, bar.ts, target_q, "bar_open")
            pending_side = None
            pending_qty = None

        mark_p = mark_map.get(bar.ts, _d(bar.close))

        if signed_qty != Decimal("0") and bar.ts in funding_map:
            fr = funding_map[bar.ts]
            cash = (cash + (-signed_qty * mark_p * fr).quantize(USDT_QUANT)).quantize(USDT_QUANT)

        if signed_qty != Decimal("0"):
            upnl = (
                (mark_p - entry_price) * signed_qty
                if signed_qty > 0
                else (entry_price - mark_p) * abs(signed_qty)
            )
            mm, _, _ = compute_maintenance_margin(brackets, abs(signed_qty) * mark_p)
            if (cash + upnl) <= mm:
                liq_side: OrderSide = "SELL" if signed_qty > 0 else "BUY"
                _exec(liq_side, mark_p, bar.ts, abs(signed_qty), "liquidation")

        upnl_after = (
            Decimal("0")
            if signed_qty == Decimal("0")
            else (
                (mark_p - entry_price) * signed_qty
                if signed_qty > 0
                else (entry_price - mark_p) * abs(signed_qty)
            )
        )
        eq_now = cash + upnl_after
        raw_points.append((bar.ts, eq_now, cash))

        history._append(bar)
        pos_snap = (
            PositionSnapshot(
                venue_symbol=instrument.venue_symbol,
                qty=abs(signed_qty),
                avg_entry=entry_price,
                sl_price=None,
                tp_price=None,
            )
            if signed_qty != Decimal("0")
            else None
        )
        ctx = BarContext(
            bar=bar,
            history=history,
            position=pos_snap,
            cash=cash,
            equity=eq_now,
            params=dict(params or {}),
            bar_index=idx,
        )
        emitted = strategy.on_bar(ctx)
        first: OrderIntent | None = (
            emitted
            if isinstance(emitted, OrderIntent)
            else (emitted[0] if isinstance(emitted, list) and emitted else None)
        )
        if first is not None:
            pending_side = first.side
            pending_qty = _d(first.qty) if first.qty is not None else None

    fills_tuple = tuple(fills)
    metrics, equity_curve = compute_metrics(raw_points, fills_tuple, _d(initial_cash))
    return BacktestResult(
        run_id=rid,
        state=LedgerState(cash=cash, initial_cash=_d(initial_cash), fills=fills_tuple),
        metrics=metrics,
        equity_curve=tuple(equity_curve),
        execution_events=tuple(events),
    )
