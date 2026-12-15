"""Backtest performance metrics (sqrt(365) crypto Sharpe, drawdown, win rate, profit factor)."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal

import numpy as np

from quant_engine.execution.types import FillRecord


@dataclass(frozen=True)
class EquityPoint:
    """Equity & drawdown snapshot at a single bar close."""

    ts: datetime
    equity: Decimal
    cash: Decimal
    drawdown_pct: float


@dataclass(frozen=True)
class BacktestMetrics:
    """Summary metrics computed from equity curve and fills."""

    initial_cash: float
    final_equity: float
    total_return_pct: float
    net_pnl: float
    total_fees: float
    max_drawdown_pct: float
    sharpe_ratio: float
    total_fills: int
    closed_trades: int
    win_rate_pct: float
    profit_factor: float | None


def compute_drawdown_series(points: list[tuple[datetime, Decimal, Decimal]]) -> list[EquityPoint]:
    """Compute equity curve with running peak drawdown percentage."""
    peak = Decimal("0")
    out: list[EquityPoint] = []
    for ts, equity, cash in points:
        if equity > peak:
            peak = equity
        dd_pct = float((peak - equity) / peak * Decimal("100")) if peak > Decimal("0") else 0.0
        out.append(EquityPoint(ts=ts, equity=equity, cash=cash, drawdown_pct=dd_pct))
    return out


def compute_daily_sharpe(equity_curve: list[EquityPoint]) -> float:
    """Compute annualized Sharpe ratio using sqrt(365) on daily UTC returns (risk_free=0)."""
    if len(equity_curve) < 2:
        return 0.0

    daily_equity: dict[date, float] = {}
    for pt in equity_curve:
        day = pt.ts.astimezone(UTC).date()
        daily_equity[day] = float(pt.equity)

    sorted_days = sorted(daily_equity)
    if len(sorted_days) < 2:
        return 0.0

    values = np.array([daily_equity[d] for d in sorted_days], dtype=np.float64)
    prev = values[:-1]
    valid = prev > 0.0
    if not np.all(valid):
        return 0.0

    returns = (values[1:] - prev) / prev
    if returns.size < 2:
        return 0.0
    std = float(np.std(returns, ddof=1))
    if std <= 0.0 or not math.isfinite(std):
        return 0.0
    mean = float(np.mean(returns))
    return (mean / std) * math.sqrt(365.0)


def compute_metrics(
    points: list[tuple[datetime, Decimal, Decimal]],
    fills: tuple[FillRecord, ...],
    initial_cash: Decimal,
) -> tuple[BacktestMetrics, list[EquityPoint]]:
    """Compute summary metrics and drawdown series from bar-close equity points and fills."""
    equity_curve = compute_drawdown_series(points)
    final_equity = float(equity_curve[-1].equity) if equity_curve else float(initial_cash)
    init_f = float(initial_cash)
    net_pnl = final_equity - init_f
    total_return_pct = (net_pnl / init_f * 100.0) if init_f > 0.0 else 0.0
    max_dd = max((pt.drawdown_pct for pt in equity_curve), default=0.0)
    total_fees = float(sum((f.fee for f in fills), start=Decimal("0")))

    sell_fills = [f for f in fills if f.side == "SELL"]
    closed_trades = len(sell_fills)
    # Net trade PnL on sell fills (realized gross PnL minus exit fee)
    net_sells = [float(f.realized_pnl - f.fee) for f in sell_fills]
    wins = [p for p in net_sells if p > 0.0]
    losses = [-p for p in net_sells if p < 0.0]
    win_rate_pct = (len(wins) / closed_trades * 100.0) if closed_trades > 0 else 0.0
    gross_win = sum(wins)
    gross_loss = sum(losses)
    if gross_loss > 0.0:
        profit_factor: float | None = gross_win / gross_loss
    elif gross_win > 0.0:
        profit_factor = None
    else:
        profit_factor = 0.0

    metrics = BacktestMetrics(
        initial_cash=init_f,
        final_equity=final_equity,
        total_return_pct=total_return_pct,
        net_pnl=net_pnl,
        total_fees=total_fees,
        max_drawdown_pct=max_dd,
        sharpe_ratio=compute_daily_sharpe(equity_curve),
        total_fills=len(fills),
        closed_trades=closed_trades,
        win_rate_pct=win_rate_pct,
        profit_factor=profit_factor,
    )
    return metrics, equity_curve
