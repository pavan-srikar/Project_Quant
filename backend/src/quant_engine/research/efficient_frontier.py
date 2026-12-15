"""Multi-asset DuckDB Parquet SQL join + SciPy Efficient Frontier for Spot crypto portfolios."""

from __future__ import annotations

from collections.abc import Sequence
from contextlib import ExitStack
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

import duckdb
import numpy as np
from scipy.optimize import minimize  # type: ignore[import-untyped]

from quant_engine.data import (
    CLEANER_VERSION,
    VENUE_BINANCE_SPOT,
    cleaned_month_parquet_path,
    fetch_rest_candles,
    raw_month_parquet_path,
)

CRYPTO_DAYS_PER_YEAR = 365.0


def _resolve_symbol_parquets(
    data_dir: Path,
    venue_symbol: str,
    *,
    venue: str = VENUE_BINANCE_SPOT,
) -> list[Path]:
    raw_dir = raw_month_parquet_path(data_dir, venue_symbol, "2000-01", venue=venue).parent
    if not raw_dir.exists():
        return []
    paths: list[Path] = []
    for raw_file in sorted(raw_dir.glob("*.parquet")):
        month = raw_file.stem
        cleaned = cleaned_month_parquet_path(
            data_dir, venue_symbol, month, venue=venue, cleaner_version=CLEANER_VERSION
        )
        paths.append(cleaned if cleaned.exists() else raw_file)
    return paths


def load_multi_asset_daily_returns(
    data_dir: Path,
    venue_symbols: Sequence[str],
    *,
    start_ts: datetime | None = None,
    end_ts: datetime | None = None,
    venue: str = VENUE_BINANCE_SPOT,
    allow_rest_fallback: bool = False,
) -> tuple[list[str], list[str], np.ndarray]:
    """Use DuckDB SQL INNER JOIN on UTC day across Parquet (or REST) series."""
    clean_syms = [s.strip().upper() for s in venue_symbols if s.strip()]
    if len(clean_syms) < 2:
        raise ValueError("Efficient Frontier requires at least 2 symbols")

    con = duckdb.connect(database=":memory:")
    with ExitStack() as stack:
        tmp_root = Path(stack.enter_context(TemporaryDirectory(prefix="pq_ef_rest_")))
        try:
            con.execute("SET TimeZone = 'UTC'")
            ctes: list[str] = []
            joins: list[str] = []
            select_cols: list[str] = ["s0.day AS day"]
            where_parts: list[str] = []
            if start_ts is not None:
                start_iso = start_ts.astimezone(UTC).isoformat()
                where_parts.append(f"ts >= TIMESTAMPTZ '{start_iso}'")
            if end_ts is not None:
                end_iso = end_ts.astimezone(UTC).isoformat()
                where_parts.append(f"ts <= TIMESTAMPTZ '{end_iso}'")
            where_sql = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""

            for idx, sym in enumerate(clean_syms):
                files = _resolve_symbol_parquets(data_dir, sym, venue=venue)
                if files:
                    glob_list = ", ".join(f"'{p.as_posix()}'" for p in files)
                    source_expr = f"read_parquet([{glob_list}])"
                elif allow_rest_fallback:
                    rest_df = fetch_rest_candles(
                        sym,
                        interval="1d",
                        venue=venue,
                        limit=1000,
                        start_ms=int(start_ts.timestamp() * 1000) if start_ts else None,
                        end_ms=int(end_ts.timestamp() * 1000) if end_ts else None,
                    )
                    if rest_df.is_empty():
                        raise ValueError(f"No daily candles available for {venue}:{sym}")
                    tmp_pq = tmp_root / f"rest_{idx}.parquet"
                    rest_df.write_parquet(tmp_pq)
                    source_expr = f"read_parquet(['{tmp_pq.as_posix()}'])"
                else:
                    raise ValueError(f"No Parquet candle partitions found for {venue}:{sym}")

                ctes.append(
                    f"s{idx} AS ("
                    "SELECT DATE_TRUNC('day', ts AT TIME ZONE 'UTC') AS day, "
                    "arg_max(close, ts) AS close "
                    f"FROM {source_expr} {where_sql} GROUP BY 1"
                    ")"
                )
                if idx > 0:
                    joins.append(f"INNER JOIN s{idx} ON s0.day = s{idx}.day")
                    select_cols.append(f"s{idx}.close AS close_{idx}")
                else:
                    select_cols.append("s0.close AS close_0")

            sql = (
                f"WITH {', '.join(ctes)} "
                f"SELECT {', '.join(select_cols)} FROM s0 {' '.join(joins)} ORDER BY s0.day ASC"
            )
            rows = con.execute(sql).fetchall()
        finally:
            con.close()

    if len(rows) < 3:
        raise ValueError(
            f"Need at least 3 overlapping UTC trading days across {clean_syms}; got {len(rows)}"
        )

    dates = [row[0].date().isoformat() for row in rows[1:]]
    closes = np.asarray([[float(row[i + 1]) for i in range(len(clean_syms))] for row in rows])
    returns = (closes[1:] / closes[:-1]) - 1.0
    return clean_syms, dates, returns


def _portfolio_stats(
    weights: np.ndarray,
    mu: np.ndarray,
    cov: np.ndarray,
    risk_free: float,
) -> dict[str, Any]:
    ret = float(weights @ mu)
    var = max(0.0, float(weights @ cov @ weights))
    vol = float(np.sqrt(var))
    sharpe = (ret - risk_free) / vol if vol > 1e-12 else 0.0
    return {
        "expected_return_pct": round(ret * 100.0, 4),
        "volatility_pct": round(vol * 100.0, 4),
        "sharpe_ratio": round(sharpe, 4),
    }


def _solve_min_variance(
    mu: np.ndarray,
    cov: np.ndarray,
    target_ret: float | None = None,
) -> np.ndarray:
    n = mu.size
    x0 = np.full(n, 1.0 / n, dtype=np.float64)
    bounds = [(0.0, 1.0)] * n
    cons: list[dict[str, Any]] = [{"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}]
    if target_ret is not None:
        cons.append({"type": "eq", "fun": lambda w, tr=target_ret: float((w @ mu) - tr)})

    res = minimize(
        lambda w: float(w @ cov @ w),
        x0,
        method="SLSQP",
        bounds=bounds,
        constraints=cons,
        options={"ftol": 1e-12, "maxiter": 500},
    )
    w = np.asarray(res.x if res.success else x0, dtype=np.float64)
    w = np.clip(w, 0.0, 1.0)
    total = float(np.sum(w))
    return w / total if total > 0 else x0


def _solve_max_sharpe(mu: np.ndarray, cov: np.ndarray, risk_free: float) -> np.ndarray:
    n = mu.size
    x0 = np.full(n, 1.0 / n, dtype=np.float64)
    bounds = [(0.0, 1.0)] * n
    cons = [{"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}]

    def neg_sharpe(w: np.ndarray) -> float:
        vol = float(np.sqrt(max(1e-16, float(w @ cov @ w))))
        return -((float(w @ mu) - risk_free) / vol)

    res = minimize(
        neg_sharpe,
        x0,
        method="SLSQP",
        bounds=bounds,
        constraints=cons,
        options={"ftol": 1e-12, "maxiter": 500},
    )
    w = np.asarray(res.x if res.success else x0, dtype=np.float64)
    w = np.clip(w, 0.0, 1.0)
    total = float(np.sum(w))
    return w / total if total > 0 else x0


def run_efficient_frontier(
    symbols: Sequence[str],
    returns_matrix: np.ndarray,
    *,
    risk_free: float = 0.0,
    num_points: int = 25,
    num_random: int = 200,
    seed: int = 42,
    periods_per_year: float = CRYPTO_DAYS_PER_YEAR,
) -> dict[str, Any]:
    """Compute Spot long-only Efficient Frontier, Min-Var, and Max-Sharpe portfolios."""
    sym_list = [s for s in symbols]
    mat = np.asarray(returns_matrix, dtype=np.float64)
    if mat.ndim != 2 or mat.shape[1] != len(sym_list) or len(sym_list) < 2:
        raise ValueError("returns_matrix must have shape (T, N) matching symbols with N >= 2")
    if mat.shape[0] < 2:
        raise ValueError("Need at least 2 return observations for covariance estimation")

    mu = np.mean(mat, axis=0) * periods_per_year
    cov = np.cov(mat, rowvar=False, ddof=1) * periods_per_year
    cov = cov + np.eye(len(sym_list)) * 1e-12

    w_min = _solve_min_variance(mu, cov)
    w_tan = _solve_max_sharpe(mu, cov, risk_free)
    w_eq = np.full(len(sym_list), 1.0 / len(sym_list), dtype=np.float64)

    def _named_portfolio(w: np.ndarray) -> dict[str, Any]:
        return {
            **_portfolio_stats(w, mu, cov, risk_free),
            "weights": {sym_list[i]: round(float(w[i]), 6) for i in range(len(sym_list))},
        }

    min_ret = float(w_min @ mu)
    max_ret = float(np.max(mu))
    targets = np.linspace(min_ret, max_ret, max(2, num_points)) if max_ret > min_ret else [min_ret]
    frontier = []
    for tr in targets:
        wf = _solve_min_variance(mu, cov, target_ret=float(tr))
        frontier.append(_named_portfolio(wf))

    rng = np.random.default_rng(seed)
    random_samples = []
    if num_random > 0:
        w_cloud = rng.dirichlet(np.ones(len(sym_list)), size=num_random)
        for wr in w_cloud:
            random_samples.append(_portfolio_stats(wr, mu, cov, risk_free))

    return {
        "symbols": sym_list,
        "observations": int(mat.shape[0]),
        "periods_per_year": float(periods_per_year),
        "risk_free_rate": float(risk_free),
        "annualized_returns_pct": {
            sym_list[i]: round(float(mu[i] * 100.0), 4) for i in range(len(sym_list))
        },
        "annualized_cov": [[round(float(v), 8) for v in row] for row in cov],
        "min_variance": _named_portfolio(w_min),
        "max_sharpe": _named_portfolio(w_tan),
        "equal_weight": _named_portfolio(w_eq),
        "frontier_points": frontier,
        "random_portfolios": random_samples,
    }
