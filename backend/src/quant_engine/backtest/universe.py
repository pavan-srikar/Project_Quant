"""Survivorship-aware universe snapshot checks as of backtest start date."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    UniverseSnapshotsFile,
    load_universe_snapshots,
    validate_venue_symbol,
)


class UniverseSurvivorshipError(ValueError):
    """Raised when a backtest requests a symbol absent from universe_snapshots at start_ts."""


def available_symbols_at_start(
    data_dir: Path,
    start_ts: datetime,
    *,
    venue: str = VENUE_BINANCE_SPOT,
) -> list[str]:
    """Return sorted venue symbols present in universe_snapshots for start_ts's UTC month."""
    snapshots = load_universe_snapshots(data_dir)
    month = start_ts.astimezone(UTC).strftime("%Y-%m")
    key = UniverseSnapshotsFile.key_for(month, venue)
    snap = snapshots.snapshots.get(key)
    return list(snap.venue_symbols) if snap is not None else []


def assert_symbol_in_universe_at_start(
    data_dir: Path,
    venue_symbol: str,
    start_ts: datetime,
    *,
    venue: str = VENUE_BINANCE_SPOT,
) -> None:
    """Enforce survivorship-aware universe selection as of backtest start date."""
    sym = validate_venue_symbol(venue_symbol)
    month = start_ts.astimezone(UTC).strftime("%Y-%m")
    present = available_symbols_at_start(data_dir, start_ts, venue=venue)
    if sym not in present:
        raise UniverseSurvivorshipError(
            f"Symbol '{sym}' is not present in {venue} universe snapshot for start month {month}"
        )
