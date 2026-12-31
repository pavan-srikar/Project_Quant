"""Survivorship guard: universe snapshot lookups used by the backtester start-date check."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest

from quant_engine.backtest.universe import (
    UniverseSurvivorshipError,
    assert_symbol_in_universe_at_start,
    available_symbols_at_start,
)
from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    UniverseSnapshot,
    UniverseSnapshotsFile,
)
from quant_engine.data.manifests import save_universe_snapshots


def _write_snapshot(data_dir: Path, month: str, symbols: list[str]) -> None:
    snapshots = UniverseSnapshotsFile()
    snapshots.snapshots[UniverseSnapshotsFile.key_for(month, VENUE_BINANCE_SPOT)] = (
        UniverseSnapshot(month=month, venue=VENUE_BINANCE_SPOT, venue_symbols=symbols)
    )
    save_universe_snapshots(data_dir, snapshots)


def test_available_symbols_at_start_reads_the_start_month_snapshot(tmp_path: Path) -> None:
    _write_snapshot(tmp_path, "2024-01", ["BTCUSDT", "ETHUSDT"])

    assert sorted(available_symbols_at_start(tmp_path, datetime(2024, 1, 15, tzinfo=UTC))) == [
        "BTCUSDT",
        "ETHUSDT",
    ]
    assert available_symbols_at_start(tmp_path, datetime(2024, 2, 1, tzinfo=UTC)) == []

    # 2024-02-01 in UTC+14 is still January in UTC — the month lookup must use UTC.
    feb_local = datetime(2024, 2, 1, 8, tzinfo=timezone(timedelta(hours=14)))
    assert sorted(available_symbols_at_start(tmp_path, feb_local)) == ["BTCUSDT", "ETHUSDT"]


def test_assert_symbol_in_universe_rejects_missing_symbol_and_other_month(tmp_path: Path) -> None:
    _write_snapshot(tmp_path, "2024-01", ["BTCUSDT"])

    assert_symbol_in_universe_at_start(tmp_path, "BTCUSDT", datetime(2024, 1, 5, tzinfo=UTC))
    with pytest.raises(UniverseSurvivorshipError):
        assert_symbol_in_universe_at_start(tmp_path, "ETHUSDT", datetime(2024, 1, 5, tzinfo=UTC))
    with pytest.raises(UniverseSurvivorshipError):
        assert_symbol_in_universe_at_start(tmp_path, "BTCUSDT", datetime(2024, 2, 5, tzinfo=UTC))
