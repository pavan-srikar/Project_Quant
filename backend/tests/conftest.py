"""Shared pytest fixtures for Phase 3 & Phase 4 Postgres integration tests."""

from __future__ import annotations

from collections.abc import Generator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import polars as pl
import psycopg
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from quant_engine.data import (
    CANDLE_COLUMNS,
    VENUE_BINANCE_SPOT,
    DataManifestEntry,
    atomic_write_parquet,
    raw_month_parquet_path,
    record_manifest_entry,
)
from quant_engine.db import (
    Base,
    import_manifests_to_db,
    seed_builtin_scripts,
    seed_default_instruments,
    session_scope,
)

TEST_DB_NAME = "project_quant_test"
ADMIN_DSN = "postgresql://quant:quant_local_dev@127.0.0.1:5433/project_quant"
TEST_SA_URL = f"postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/{TEST_DB_NAME}"


def _ensure_test_db() -> bool:
    try:
        with psycopg.connect(ADMIN_DSN, autocommit=True, connect_timeout=2) as conn:
            exists = conn.execute(
                "SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DB_NAME,)
            ).fetchone()
            if not exists:
                conn.execute(f"CREATE DATABASE {TEST_DB_NAME}")
        return True
    except Exception:
        return False


@pytest.fixture()
def pg_env(tmp_path: Path) -> Generator[tuple[sessionmaker[Session], Path], None, None]:
    if not _ensure_test_db():
        pytest.skip("Local Postgres 16 container is not running on 127.0.0.1:5433")

    engine = create_engine(TEST_SA_URL, future=True)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    df = (
        pl.DataFrame(
            {
                "ts": [t0 + timedelta(minutes=i) for i in range(180)],
                "open": [42000.0 + i for i in range(180)],
                "high": [42010.0 + i for i in range(180)],
                "low": [41990.0 + i for i in range(180)],
                "close": [42005.0 + i for i in range(180)],
                "volume": [2.0 for _ in range(180)],
                "quote_volume": [84010.0 for _ in range(180)],
                "trade_count": [10 for _ in range(180)],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )
    atomic_write_parquet(df, raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01"))
    record_manifest_entry(
        tmp_path,
        DataManifestEntry(
            venue=VENUE_BINANCE_SPOT,
            venue_symbol="BTCUSDT",
            interval="1m",
            month="2024-01",
            sha256="a" * 64,
            first_bar_ts=int(t0.timestamp() * 1000),
            last_bar_ts=int((t0 + timedelta(minutes=179)).timestamp() * 1000),
            bar_count=180,
            gap_count=0,
        ),
    )

    with session_scope(factory) as session:
        seed_default_instruments(session)
        seed_builtin_scripts(session)
        import_manifests_to_db(session, tmp_path)

    yield factory, tmp_path
    engine.dispose()
