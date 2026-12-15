"""Seeded deterministic Monte Carlo simulations (trade reshuffle, block bootstrap, slippage)."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

import numpy as np
from numba import njit

DEFAULT_SLIPPAGE_GRID_BPS: tuple[float, ...] = (0.0, 1.0, 2.0, 5.0, 10.0, 20.0, 30.0)


@njit(cache=True)
def _eval_pnl_paths(
    pnl_matrix: np.ndarray,
    initial_cash: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute final equity, max drawdown %, and step equity matrix across PnL paths."""
    num_paths, n_steps = pnl_matrix.shape
    finals = np.empty(num_paths, dtype=np.float64)
    max_dds = np.empty(num_paths, dtype=np.float64)
    equity_paths = np.empty((num_paths, n_steps + 1), dtype=np.float64)

    for p in range(num_paths):
        eq = initial_cash
        peak = initial_cash
        worst_dd = 0.0
        equity_paths[p, 0] = eq
        for t in range(n_steps):
            eq += pnl_matrix[p, t]
            if eq < 0.0:
                eq = 0.0
            equity_paths[p, t + 1] = eq
            if eq > peak:
                peak = eq
            if peak > 0.0:
                dd = ((peak - eq) / peak) * 100.0
                if dd > worst_dd:
                    worst_dd = dd
        finals[p] = eq
        max_dds[p] = worst_dd

    return finals, max_dds, equity_paths


@njit(cache=True)
def _eval_return_paths(
    ret_matrix: np.ndarray,
    initial_cash: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute final equity, max drawdown %, and step equity matrix across return paths."""
    num_paths, n_steps = ret_matrix.shape
    finals = np.empty(num_paths, dtype=np.float64)
    max_dds = np.empty(num_paths, dtype=np.float64)
    equity_paths = np.empty((num_paths, n_steps + 1), dtype=np.float64)

    for p in range(num_paths):
        eq = initial_cash
        peak = initial_cash
        worst_dd = 0.0
        equity_paths[p, 0] = eq
        for t in range(n_steps):
            step_ret = ret_matrix[p, t]
            eq = eq * (1.0 + step_ret)
            if eq < 0.0:
                eq = 0.0
            equity_paths[p, t + 1] = eq
            if eq > peak:
                peak = eq
            if peak > 0.0:
                dd = ((peak - eq) / peak) * 100.0
                if dd > worst_dd:
                    worst_dd = dd
        finals[p] = eq
        max_dds[p] = worst_dd

    return finals, max_dds, equity_paths


def _quantiles_dict(arr: np.ndarray) -> dict[str, float]:
    if arr.size == 0:
        return {"p5": 0.0, "p25": 0.0, "p50": 0.0, "p75": 0.0, "p95": 0.0, "mean": 0.0}
    q = np.percentile(arr, [5, 25, 50, 75, 95])
    return {
        "p5": round(float(q[0]), 4),
        "p25": round(float(q[1]), 4),
        "p50": round(float(q[2]), 4),
        "p75": round(float(q[3]), 4),
        "p95": round(float(q[4]), 4),
        "mean": round(float(np.mean(arr)), 4),
    }


def _build_fan_curve(equity_paths: np.ndarray, max_points: int = 80) -> list[dict[str, float]]:
    if equity_paths.size == 0:
        return []
    n_cols = equity_paths.shape[1]
    indices = (
        np.unique(np.linspace(0, n_cols - 1, max_points, dtype=np.int64))
        if n_cols > max_points
        else np.arange(n_cols, dtype=np.int64)
    )
    sampled = equity_paths[:, indices]
    p5 = np.percentile(sampled, 5, axis=0)
    p50 = np.percentile(sampled, 50, axis=0)
    p95 = np.percentile(sampled, 95, axis=0)
    return [
        {
            "step": int(idx),
            "p5": round(float(p5[k]), 2),
            "p50": round(float(p50[k]), 2),
            "p95": round(float(p95[k]), 2),
        }
        for k, idx in enumerate(indices)
    ]


def compute_slippage_sensitivity(
    trades: Sequence[dict[str, Any]],
    *,
    initial_cash: float = 10_000.0,
    base_slippage_bps: float = 1.0,
    grid_bps: Sequence[float] = DEFAULT_SLIPPAGE_GRID_BPS,
) -> list[dict[str, float]]:
    """Evaluate strategy equity & drawdown across adverse slippage_bps scenarios."""
    out: list[dict[str, float]] = []
    if not trades:
        for bps in grid_bps:
            out.append(
                {
                    "slippage_bps": float(bps),
                    "final_equity": round(initial_cash, 2),
                    "total_return_pct": 0.0,
                    "net_pnl": 0.0,
                    "max_drawdown_pct": 0.0,
                }
            )
        return out

    for bps in grid_bps:
        delta_bps = float(bps) - base_slippage_bps
        eq = float(initial_cash)
        peak = eq
        worst_dd = 0.0
        for fill in trades:
            side = str(fill.get("side", "BUY")).upper()
            raw_price = float(fill.get("raw_price", fill.get("fill_price", 0.0)))
            qty = float(fill.get("qty", 0.0))
            fee = float(fill.get("fee", 0.0))
            realized = float(fill.get("realized_pnl", 0.0))
            extra_cost = raw_price * qty * (delta_bps / 10_000.0)
            if side == "BUY":
                # Extra entry slippage lowers equity cleanly via cost impact
                eq -= extra_cost
            else:
                eq += realized - fee - extra_cost
            if eq > peak:
                peak = eq
            if peak > 0:
                dd = ((peak - eq) / peak) * 100.0
                if dd > worst_dd:
                    worst_dd = dd

        net_pnl = eq - initial_cash
        ret_pct = (net_pnl / initial_cash) * 100.0 if initial_cash > 0 else 0.0
        out.append(
            {
                "slippage_bps": round(float(bps), 4),
                "final_equity": round(eq, 2),
                "total_return_pct": round(ret_pct, 4),
                "net_pnl": round(net_pnl, 2),
                "max_drawdown_pct": round(worst_dd, 4),
            }
        )
    return out


def run_monte_carlo(
    *,
    method: str = "trade_reshuffle",
    num_paths: int = 1000,
    seed: int = 42,
    initial_cash: float = 10_000.0,
    trade_pnls: Sequence[float] | None = None,
    period_returns: Sequence[float] | None = None,
    block_size: int = 5,
    trades: Sequence[dict[str, Any]] | None = None,
    slippage_grid_bps: Sequence[float] = DEFAULT_SLIPPAGE_GRID_BPS,
    ruin_threshold_pct: float = 50.0,
) -> dict[str, Any]:
    """Run seeded deterministic Monte Carlo simulation across 1k-10k paths."""
    if not (1 <= num_paths <= 10_000):
        raise ValueError("num_paths must be between 1 and 10000")
    if method not in ("trade_reshuffle", "block_bootstrap", "slippage_sensitivity"):
        raise ValueError(f"Unsupported Monte Carlo method '{method}'")

    rng = np.random.default_rng(seed)
    finals = np.full(num_paths, float(initial_cash), dtype=np.float64)
    max_dds = np.zeros(num_paths, dtype=np.float64)
    equity_paths = np.empty((num_paths, 1), dtype=np.float64)
    equity_paths[:, 0] = float(initial_cash)
    n_obs = 0

    if method == "trade_reshuffle":
        pnls = np.asarray(list(trade_pnls or []), dtype=np.float64)
        n_obs = int(pnls.size)
        if n_obs > 0:
            pnl_matrix = np.empty((num_paths, n_obs), dtype=np.float64)
            for p in range(num_paths):
                pnl_matrix[p] = pnls[rng.permutation(n_obs)]
            finals, max_dds, equity_paths = _eval_pnl_paths(pnl_matrix, float(initial_cash))
    elif method == "block_bootstrap":
        rets = np.asarray(list(period_returns or []), dtype=np.float64)
        n_obs = int(rets.size)
        if n_obs > 0:
            blk = max(1, min(block_size, n_obs))
            num_blocks = math.ceil(n_obs / blk)
            starts = rng.integers(0, n_obs, size=(num_paths, num_blocks))
            offsets = np.arange(blk, dtype=np.int64)
            idx = (starts[:, :, None] + offsets[None, None, :]) % n_obs
            ret_matrix = rets[idx.reshape(num_paths, num_blocks * blk)[:, :n_obs]]
            finals, max_dds, equity_paths = _eval_return_paths(ret_matrix, float(initial_cash))

    slippage_curve = (
        compute_slippage_sensitivity(
            list(trades or []),
            initial_cash=float(initial_cash),
            grid_bps=slippage_grid_bps,
        )
        if trades is not None or method == "slippage_sensitivity"
        else []
    )

    ruin_floor = float(initial_cash) * (1.0 - ruin_threshold_pct / 100.0)
    prob_loss = float(np.mean(finals < float(initial_cash)) * 100.0)
    prob_ruin = float(np.mean(np.min(equity_paths, axis=1) <= ruin_floor) * 100.0)

    return {
        "method": method,
        "seed": int(seed),
        "num_paths": int(num_paths),
        "observations": n_obs,
        "initial_cash": float(initial_cash),
        "terminal_equity": _quantiles_dict(finals),
        "max_drawdown_pct": {
            "p50": round(float(np.percentile(max_dds, 50)), 4),
            "p95": round(float(np.percentile(max_dds, 95)), 4),
            "worst": round(float(np.max(max_dds)), 4),
        },
        "prob_loss_pct": round(prob_loss, 2),
        "prob_ruin_pct": round(prob_ruin, 2),
        "fan_curve": _build_fan_curve(equity_paths),
        "slippage_curve": slippage_curve,
    }
