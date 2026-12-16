"""Deterministic corporate actions (splits & cash dividends) store and price adjustment."""

from __future__ import annotations

import json
import os
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from datetime import date
from pathlib import Path
from typing import Literal

import polars as pl


@dataclass(frozen=True, slots=True)
class SplitAction:
    """Stock split effective on ex_date (e.g. 10:1 forward split -> numerator=10, denominator=1)."""

    ex_date: date
    numerator: float
    denominator: float = 1.0

    @property
    def factor(self) -> float:
        if self.numerator <= 0 or self.denominator <= 0:
            raise ValueError("Split ratio numerator and denominator must be positive")
        return float(self.numerator) / float(self.denominator)


@dataclass(frozen=True, slots=True)
class DividendAction:
    """Cash dividend effective on ex_date."""

    ex_date: date
    amount: float


def corporate_actions_path(data_dir: Path, symbol: str) -> Path:
    return data_dir / "corporate_actions" / f"{symbol.strip().upper()}.json"


def save_corporate_actions(
    data_dir: Path,
    symbol: str,
    splits: Sequence[SplitAction],
    dividends: Sequence[DividendAction],
) -> Path:
    path = corporate_actions_path(data_dir, symbol)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "symbol": symbol.strip().upper(),
        "splits": [
            {**asdict(s), "ex_date": s.ex_date.isoformat()}
            for s in sorted(splits, key=lambda x: x.ex_date)
        ],
        "dividends": [
            {**asdict(d), "ex_date": d.ex_date.isoformat()}
            for d in sorted(dividends, key=lambda x: x.ex_date)
        ],
    }
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, path)
    return path


def load_corporate_actions(
    data_dir: Path, symbol: str
) -> tuple[list[SplitAction], list[DividendAction]]:
    path = corporate_actions_path(data_dir, symbol)
    if not path.exists():
        return [], []
    raw = json.loads(path.read_text(encoding="utf-8"))
    splits = [
        SplitAction(
            ex_date=date.fromisoformat(s["ex_date"]),
            numerator=float(s["numerator"]),
            denominator=float(s.get("denominator", 1.0)),
        )
        for s in raw.get("splits", [])
    ]
    dividends = [
        DividendAction(ex_date=date.fromisoformat(d["ex_date"]), amount=float(d["amount"]))
        for d in raw.get("dividends", [])
    ]
    return splits, dividends


def apply_corporate_actions(
    df: pl.DataFrame,
    splits: Sequence[SplitAction],
    dividends: Sequence[DividendAction] = (),
    *,
    mode: Literal["split_only", "split_and_dividend", "raw"] = "split_and_dividend",
) -> pl.DataFrame:
    """Backward-adjust OHLCV bars for splits (prices / factor, volume * factor) & dividends."""
    if df.is_empty() or mode == "raw":
        return df

    work = df.sort("ts")
    ts_dates = [t.date() for t in work["ts"].to_list()]
    opens = work["open"].to_list()
    highs = work["high"].to_list()
    lows = work["low"].to_list()
    closes = work["close"].to_list()
    vols = work["volume"].to_list()

    n = len(ts_dates)
    price_mult = [1.0] * n
    vol_mult = [1.0] * n

    for sp in splits:
        fac = sp.factor
        for i, d in enumerate(ts_dates):
            if d < sp.ex_date:
                price_mult[i] /= fac
                vol_mult[i] *= fac

    if mode == "split_and_dividend" and dividends:
        # Backward proportional adjustment across sorted ex-dates (descending).
        for div in sorted(dividends, key=lambda x: x.ex_date, reverse=True):
            if div.amount <= 0:
                continue
            pre_idx = [i for i, d in enumerate(ts_dates) if d < div.ex_date]
            if not pre_idx:
                continue
            last_pre = pre_idx[-1]
            # Scale using the split-adjusted pre-ex close.
            adj_close = float(closes[last_pre]) * price_mult[last_pre]
            if adj_close <= div.amount or adj_close <= 0:
                continue
            div_ratio = (adj_close - float(div.amount)) / adj_close
            for i in pre_idx:
                price_mult[i] *= div_ratio

    return work.with_columns(
        [
            pl.Series(
                "open", [float(opens[i]) * price_mult[i] for i in range(n)], dtype=pl.Float64()
            ),
            pl.Series(
                "high", [float(highs[i]) * price_mult[i] for i in range(n)], dtype=pl.Float64()
            ),
            pl.Series(
                "low", [float(lows[i]) * price_mult[i] for i in range(n)], dtype=pl.Float64()
            ),
            pl.Series(
                "close", [float(closes[i]) * price_mult[i] for i in range(n)], dtype=pl.Float64()
            ),
            pl.Series(
                "volume", [float(vols[i]) * vol_mult[i] for i in range(n)], dtype=pl.Float64()
            ),
        ]
    )
