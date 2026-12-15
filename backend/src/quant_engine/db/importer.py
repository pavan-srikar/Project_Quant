"""Idempotent importers for Phase 1 JSON manifests, default Spot instruments, and scripts."""

from __future__ import annotations

import hashlib
import inspect
from decimal import Decimal
from pathlib import Path

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from quant_engine.data import VENUE_BINANCE_SPOT, load_data_manifest, load_universe_snapshots
from quant_engine.db.models import (
    DataManifestRow,
    Instrument,
    PythonScriptRow,
    UniverseSnapshotRow,
)
from quant_sdk.strategies import sma_crossover

DEFAULT_SPOT_INSTRUMENTS: tuple[dict[str, str], ...] = (
    {
        "display_symbol": "BTCUSD",
        "venue_symbol": "BTCUSDT",
        "base_asset": "BTC",
        "display_name": "Bitcoin",
        "tick_size": "0.01",
        "step_size": "0.00001",
        "min_notional": "10.00",
    },
    {
        "display_symbol": "ETHUSD",
        "venue_symbol": "ETHUSDT",
        "base_asset": "ETH",
        "display_name": "Ethereum",
        "tick_size": "0.01",
        "step_size": "0.0001",
        "min_notional": "10.00",
    },
    {
        "display_symbol": "SOLUSD",
        "venue_symbol": "SOLUSDT",
        "base_asset": "SOL",
        "display_name": "Solana",
        "tick_size": "0.01",
        "step_size": "0.001",
        "min_notional": "10.00",
    },
    {
        "display_symbol": "BNBUSD",
        "venue_symbol": "BNBUSDT",
        "base_asset": "BNB",
        "display_name": "BNB",
        "tick_size": "0.01",
        "step_size": "0.001",
        "min_notional": "10.00",
    },
    {
        "display_symbol": "XRPUSD",
        "venue_symbol": "XRPUSDT",
        "base_asset": "XRP",
        "display_name": "XRP",
        "tick_size": "0.0001",
        "step_size": "0.1",
        "min_notional": "10.00",
    },
    {
        "display_symbol": "ADAUSD",
        "venue_symbol": "ADAUSDT",
        "base_asset": "ADA",
        "display_name": "Cardano",
        "tick_size": "0.0001",
        "step_size": "0.1",
        "min_notional": "10.00",
    },
)


def seed_default_instruments(session: Session) -> int:
    """Upsert default Binance Spot instruments cleanly."""
    count = 0
    for spec in DEFAULT_SPOT_INSTRUMENTS:
        inst_id = f"{VENUE_BINANCE_SPOT}:{spec['venue_symbol']}"
        existing = session.get(Instrument, inst_id)
        if existing is None:
            session.add(
                Instrument(
                    id=inst_id,
                    display_symbol=spec["display_symbol"],
                    venue=VENUE_BINANCE_SPOT,
                    venue_symbol=spec["venue_symbol"],
                    asset_class="crypto",
                    base_asset=spec["base_asset"],
                    quote_asset="USDT",
                    tick_size=Decimal(spec["tick_size"]),
                    step_size=Decimal(spec["step_size"]),
                    min_notional=Decimal(spec["min_notional"]),
                    taker_fee_bps=Decimal("10"),
                    timezone="UTC",
                    is_active=True,
                    is_custom=False,
                    extra_json={"displayName": spec["display_name"], "market": "spot"},
                )
            )
            count += 1
    session.flush()
    return count


def seed_builtin_scripts(session: Session) -> int:
    """Upsert built-in vetted Python strategy scripts."""
    src_file = inspect.getsourcefile(sma_crossover)
    if src_file is None:
        return 0
    source_code = Path(src_file).read_text(encoding="utf-8")
    source_hash = hashlib.sha256(source_code.encode("utf-8")).hexdigest()
    existing = session.get(PythonScriptRow, "sma_crossover")
    if existing is None:
        session.add(
            PythonScriptRow(
                id="sma_crossover",
                name="SMA Crossover",
                description="Causal dual-mode Spot long-only SMA crossover strategy.",
                mode="on_bar",
                source_code=source_code,
                source_hash=source_hash,
                is_builtin=True,
            )
        )
        session.flush()
        return 1
    if existing.source_hash != source_hash:
        existing.source_code = source_code
        existing.source_hash = source_hash
        session.flush()
    return 0


def import_manifests_to_db(session: Session, data_dir: Path) -> tuple[int, int]:
    """Import data_manifest.json and universe_snapshots.json idempotently into Postgres."""
    manifest = load_data_manifest(data_dir)
    snapshots = load_universe_snapshots(data_dir)
    dialect = session.bind.dialect.name if session.bind is not None else ""

    manifest_count = 0
    for entry in manifest.entries.values():
        if dialect == "postgresql":
            stmt = pg_insert(DataManifestRow).values(
                venue=entry.venue,
                venue_symbol=entry.venue_symbol,
                interval=entry.interval,
                month=entry.month,
                sha256=entry.sha256,
                first_bar_ts=entry.first_bar_ts,
                last_bar_ts=entry.last_bar_ts,
                bar_count=entry.bar_count,
                gap_count=entry.gap_count,
                status=entry.status,
            )
            stmt = stmt.on_conflict_do_update(
                index_elements=["venue", "venue_symbol", "interval", "month"],
                set_={
                    "sha256": stmt.excluded.sha256,
                    "first_bar_ts": stmt.excluded.first_bar_ts,
                    "last_bar_ts": stmt.excluded.last_bar_ts,
                    "bar_count": stmt.excluded.bar_count,
                    "gap_count": stmt.excluded.gap_count,
                    "status": stmt.excluded.status,
                },
            )
            session.execute(stmt)
        else:
            session.merge(
                DataManifestRow(
                    venue=entry.venue,
                    venue_symbol=entry.venue_symbol,
                    interval=entry.interval,
                    month=entry.month,
                    sha256=entry.sha256,
                    first_bar_ts=entry.first_bar_ts,
                    last_bar_ts=entry.last_bar_ts,
                    bar_count=entry.bar_count,
                    gap_count=entry.gap_count,
                    status=entry.status,
                )
            )
        manifest_count += 1

    snap_count = 0
    for snap in snapshots.snapshots.values():
        for sym in snap.venue_symbols:
            if dialect == "postgresql":
                snap_stmt = pg_insert(UniverseSnapshotRow).values(
                    month=snap.month, venue=snap.venue, venue_symbol=sym
                )
                snap_stmt = snap_stmt.on_conflict_do_nothing(
                    index_elements=["month", "venue", "venue_symbol"]
                )
                session.execute(snap_stmt)
            else:
                session.merge(
                    UniverseSnapshotRow(month=snap.month, venue=snap.venue, venue_symbol=sym)
                )
            snap_count += 1

    session.flush()
    return manifest_count, snap_count
