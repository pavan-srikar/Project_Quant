"""Mixed-calendar DuckDB session alignment for Crypto (365d), Equities (252d NY), & Forex (260d)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Literal

import duckdb
import numpy as np
import polars as pl

from quant_engine.data.binance_rest import fetch_rest_candles
from quant_engine.data.calendars import annualization_days, trading_session_date
from quant_engine.data.corporate_actions import apply_corporate_actions, load_corporate_actions
from quant_engine.data.reader import load_candles


@dataclass(frozen=True, slots=True)
class AssetSeriesSpec:
    """Identifies an asset across heterogeneous trading calendars."""

    venue: str
    venue_symbol: str
    asset_class: str = "crypto"


@dataclass(frozen=True, slots=True)
class MixedAlignmentResult:
    """Aligned daily returns across heterogeneous session calendars with diagnostics."""

    symbols: list[str]
    dates: list[str]
    returns_matrix: np.ndarray
    periods_per_year: float
    alignment_mode: str
    flat_fill_counts: dict[str, int]
    asset_classes: dict[str, str]


def _load_asset_session_df(
    data_dir: Path,
    spec: AssetSeriesSpec,
    *,
    start_ts: datetime | None,
    end_ts: datetime | None,
    allow_rest_fallback: bool,
) -> pl.DataFrame:
    df = load_candles(
        data_dir,
        spec.venue_symbol,
        interval="1d",
        venue=spec.venue,
        start_ts=start_ts,
        end_ts=end_ts,
    )
    if df.is_empty() and allow_rest_fallback and spec.venue in ("binance_spot", "binance_futures"):
        df = fetch_rest_candles(
            spec.venue_symbol,
            interval="1d",
            venue=spec.venue,
            limit=1000,
            start_ms=int(start_ts.timestamp() * 1000) if start_ts else None,
            end_ms=int(end_ts.timestamp() * 1000) if end_ts else None,
        )
    if df.is_empty() and allow_rest_fallback and spec.venue == "yahoo":
        from quant_engine.data.yahoo_data import fetch_yahoo_bars

        y_res = fetch_yahoo_bars(
            spec.venue_symbol,
            interval="1d",
            start_ms=int(start_ts.timestamp() * 1000) if start_ts else None,
            end_ms=int(end_ts.timestamp() * 1000) if end_ts else None,
        )
        df = y_res.df
    if df.is_empty():
        raise ValueError(f"No daily candles available for {spec.venue}:{spec.venue_symbol}")

    if spec.asset_class.lower() in ("equities", "equity", "stock", "stocks", "etf"):
        splits, divs = load_corporate_actions(data_dir, spec.venue_symbol)
        if splits or divs:
            df = apply_corporate_actions(df, splits, divs, mode="split_and_dividend")

    rows = []
    for row in df.iter_rows(named=True):
        ts = row["ts"]
        ts_utc = ts.astimezone(UTC) if isinstance(ts, datetime) and ts.tzinfo else ts
        s_date = trading_session_date(ts_utc, spec.asset_class)
        rows.append({"session_date": s_date, "ts": ts_utc, "close": float(row["close"])})

    return (
        pl.DataFrame(rows)
        .sort("ts")
        .group_by("session_date", maintain_order=True)
        .agg(pl.col("close").last().alias("close"))
        .sort("session_date")
    )


def load_mixed_asset_daily_returns(
    data_dir: Path,
    specs: Sequence[AssetSeriesSpec],
    *,
    start_ts: datetime | None = None,
    end_ts: datetime | None = None,
    alignment: Literal["intersection", "calendar_ffill"] = "intersection",
    allow_rest_fallback: bool = False,
) -> MixedAlignmentResult:
    """Align multi-venue assets onto session dates via DuckDB without lookahead."""
    if len(specs) < 2:
        raise ValueError("Mixed-calendar alignment requires at least 2 assets")
    if alignment not in ("intersection", "calendar_ffill"):
        raise ValueError(f"Unsupported alignment mode '{alignment}'")

    labels = [s.venue_symbol.strip().upper() for s in specs]
    session_tables = [
        _load_asset_session_df(
            data_dir, s, start_ts=start_ts, end_ts=end_ts, allow_rest_fallback=allow_rest_fallback
        )
        for s in specs
    ]

    con = duckdb.connect(database=":memory:")
    with TemporaryDirectory(prefix="pq_mixed_align_") as tmp_dir:
        try:
            con.execute("SET TimeZone = 'UTC'")
            tmp_root = Path(tmp_dir)
            for idx, tbl in enumerate(session_tables):
                pq_path = tmp_root / f"asset_{idx}.parquet"
                tbl.write_parquet(pq_path)
                con.execute(
                    f"CREATE VIEW asset_{idx} AS "
                    f"SELECT * FROM read_parquet(['{pq_path.as_posix()}'])"
                )

            if alignment == "intersection":
                joins = " ".join(
                    f"INNER JOIN asset_{i} ON asset_0.session_date = asset_{i}.session_date"
                    for i in range(1, len(specs))
                )
                cols = ", ".join(f"asset_{i}.close AS close_{i}" for i in range(len(specs)))
                sql = (
                    f"SELECT asset_0.session_date AS session_date, {cols} "
                    f"FROM asset_0 {joins} ORDER BY asset_0.session_date ASC"
                )
                rows = con.execute(sql).fetchall()
                if len(rows) < 3:
                    raise ValueError(
                        f"Need at least 3 overlapping session dates across {labels}; "
                        f"got {len(rows)}"
                    )
                flat_fill_counts = {lbl: 0 for lbl in labels}
                aligned_dates = [str(r[0]) for r in rows]
                closes = np.asarray(
                    [[float(r[i + 1]) for i in range(len(specs))] for r in rows], dtype=np.float64
                )
                periods = min(annualization_days(s.asset_class) for s in specs)
            else:
                union_q = " UNION ".join(
                    f"SELECT session_date FROM asset_{i}" for i in range(len(specs))
                )
                all_dates = [
                    str(r[0])
                    for r in con.execute(
                        f"SELECT DISTINCT session_date FROM ({union_q}) ORDER BY 1"
                    ).fetchall()
                ]
                # Strict causal prior-close forward fill on Python/DuckDB map after shared start.
                maps: list[dict[str, float]] = []
                for idx in range(len(specs)):
                    q_rows = con.execute(f"SELECT session_date, close FROM asset_{idx}").fetchall()
                    maps.append({str(d): float(c) for d, c in q_rows})

                first_dates = [min(m.keys()) for m in maps]
                shared_start = max(first_dates)
                active_dates = [d for d in all_dates if d >= shared_start]
                if len(active_dates) < 3:
                    raise ValueError(f"Need at least 3 aligned calendar dates across {labels}")

                flat_fill_counts = {lbl: 0 for lbl in labels}
                last_px: list[float] = []
                for m in maps:
                    last_px.append(
                        m[shared_start]
                        if shared_start in m
                        else m[max(k for k in m if k <= shared_start)]
                    )

                filled_rows: list[list[float]] = []
                for d in active_dates:
                    row_vals: list[float] = []
                    for idx, m in enumerate(maps):
                        if d in m:
                            last_px[idx] = m[d]
                        else:
                            flat_fill_counts[labels[idx]] += 1
                        row_vals.append(last_px[idx])
                    filled_rows.append(row_vals)
                aligned_dates = active_dates
                closes = np.asarray(filled_rows, dtype=np.float64)
                periods = max(annualization_days(s.asset_class) for s in specs)
        finally:
            con.close()

    returns = (closes[1:] / closes[:-1]) - 1.0
    return MixedAlignmentResult(
        symbols=labels,
        dates=aligned_dates[1:],
        returns_matrix=returns,
        periods_per_year=periods,
        alignment_mode=alignment,
        flat_fill_counts=flat_fill_counts,
        asset_classes={labels[i]: specs[i].asset_class for i in range(len(specs))},
    )


def build_alignment_metadata(res: MixedAlignmentResult) -> dict[str, Any]:
    return {
        "alignment_mode": res.alignment_mode,
        "periods_per_year": res.periods_per_year,
        "flat_fill_counts": res.flat_fill_counts,
        "asset_classes": res.asset_classes,
    }
