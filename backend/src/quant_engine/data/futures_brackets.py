"""USDⓈ-M Futures maintenance-margin bracket tiers and prerequisite checks."""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

from quant_engine.data.contracts import validate_venue_symbol
from quant_engine.data.futures_models import FuturesDataMissingError, MarginBracket

DEFAULT_UM_BRACKETS: tuple[MarginBracket, ...] = (
    MarginBracket(1, 50, Decimal("0"), Decimal("50000"), Decimal("0.005"), Decimal("0")),
    MarginBracket(2, 25, Decimal("50000"), Decimal("250000"), Decimal("0.010"), Decimal("250")),
    MarginBracket(3, 10, Decimal("250000"), Decimal("1000000"), Decimal("0.025"), Decimal("4000")),
    MarginBracket(4, 5, Decimal("1000000"), Decimal("5000000"), Decimal("0.050"), Decimal("29000")),
    MarginBracket(
        5, 2, Decimal("5000000"), Decimal("50000000"), Decimal("0.100"), Decimal("279000")
    ),
)


def futures_symbol_dir(data_dir: Path, venue_symbol: str) -> Path:
    return data_dir / "futures" / "um" / validate_venue_symbol(venue_symbol)


def load_futures_brackets(data_dir: Path, venue_symbol: str) -> list[MarginBracket]:
    path = futures_symbol_dir(data_dir, venue_symbol) / "brackets.json"
    if not path.exists():
        raise FuturesDataMissingError(f"Missing USDⓈ-M margin brackets for {venue_symbol}")
    raw = json.loads(path.read_text(encoding="utf-8"))
    return [
        MarginBracket(
            bracket=int(r["bracket"]),
            initial_leverage=int(r["initial_leverage"]),
            notional_floor=Decimal(str(r["notional_floor"])),
            notional_cap=Decimal(str(r["notional_cap"])),
            maint_margin_ratio=Decimal(str(r["maint_margin_ratio"])),
            cum=Decimal(str(r["cum"])),
        )
        for r in raw
    ]


def assert_futures_prerequisites(data_dir: Path, venue_symbol: str) -> dict[str, Path]:
    """Require funding rates, mark/premium index data, and margin brackets before backtesting."""
    sym_dir = futures_symbol_dir(data_dir, venue_symbol)
    required = {
        "funding": sym_dir / "funding.parquet",
        "mark_candles": sym_dir / "mark_candles.parquet",
        "premium_candles": sym_dir / "premium_candles.parquet",
        "brackets": sym_dir / "brackets.json",
    }
    missing = [name for name, path in required.items() if not path.exists()]
    if missing:
        raise FuturesDataMissingError(
            f"USDⓈ-M Futures prerequisites missing for {venue_symbol}: {', '.join(missing)}"
        )
    return required


def compute_maintenance_margin(
    brackets: list[MarginBracket], notional: Decimal
) -> tuple[Decimal, Decimal, int]:
    """Return (maintenance_margin, maint_margin_ratio, initial_leverage) for position notional."""
    abs_notional = abs(notional)
    if abs_notional <= Decimal("0") or not brackets:
        return Decimal("0"), Decimal("0"), 1
    ordered = sorted(brackets, key=lambda b: b.notional_floor)
    chosen = ordered[-1]
    for b in ordered:
        if b.notional_floor <= abs_notional <= b.notional_cap:
            chosen = b
            break
    mm = max(Decimal("0"), abs_notional * chosen.maint_margin_ratio - chosen.cum)
    return mm, chosen.maint_margin_ratio, chosen.initial_leverage
