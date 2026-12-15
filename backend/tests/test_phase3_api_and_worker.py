"""Phase 3 tests: Alembic, manifests, FastAPI routes, WS coalescing, fenced worker, & cancel."""

from __future__ import annotations

import threading
import time
from collections.abc import Generator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import polars as pl
import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from api.app import create_app
from api.config import AppConfig
from quant_engine.data import (
    CANDLE_COLUMNS,
    VENUE_BINANCE_SPOT,
    DataManifestEntry,
    atomic_write_parquet,
    raw_month_parquet_path,
    record_manifest_entry,
)
from quant_engine.db import (
    BacktestRunRow,
    Base,
    DataManifestRow,
    PythonScriptRow,
    UniverseSnapshotRow,
    import_manifests_to_db,
    seed_builtin_scripts,
    seed_default_instruments,
    session_scope,
)
from worker.queue import claim_next_job, finish_job, renew_heartbeat
from worker.supervisor import run_one_job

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

    # Seed 1 month of synthetic BTCUSDT 1m Parquet + manifest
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


def test_manifest_import_and_fastapi_market_routes(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    factory, data_dir = pg_env
    with factory() as session:
        assert session.query(DataManifestRow).count() == 1
        assert session.query(UniverseSnapshotRow).count() == 1

    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=True,
        )
    )
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        instruments = client.get("/api/instruments").json()
        btc = next(i for i in instruments if i["display_symbol"] == "BTCUSD")
        assert btc["id"] == "binance_spot:BTCUSDT"
        assert btc["venue_symbol"] == "BTCUSDT"

        search = client.get("/api/market/search", params={"q": "BTC"}).json()
        assert len(search) >= 1

        candles_resp = client.get(
            "/api/market/candles",
            params={"symbol": "BTCUSD", "interval": "1h"},
        )
        assert candles_resp.status_code == 200
        assert len(candles_resp.json()["candles"]) == 3

        # target_time_sec + POST /api/market-data/candles/{symbol}
        t_first = candles_resp.json()["candles"][0]["time"]
        targeted = client.get(
            "/api/market/candles",
            params={"symbol": "BTCUSD", "interval": "1h", "target_time_sec": t_first + 3599},
        )
        assert targeted.status_code == 200
        assert len(targeted.json()["candles"]) == 1

        post_candles = client.post(
            "/api/market-data/candles/BTCUSD",
            json={"timeframe": "1h", "targetTime": t_first + 3599},
        )
        assert post_candles.status_code == 200
        assert len(post_candles.json()["candles"]) == 1


def test_ws_market_slow_consumer_coalescing(pg_env: tuple[sessionmaker[Session], Path]) -> None:
    _, data_dir = pg_env
    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    with TestClient(app) as client:
        with client.websocket_connect("/ws/market") as ws:
            hub = app.state.ws_hub
            # Rapidly publish 5 ticks for same symbol before client drains -> coalesced!
            for idx in range(5):
                hub.publish_tick("BTCUSD", 50000.0 + idx, 50001.0 + idx, 1_700_000_000_000 + idx)
            msg = ws.receive_json()
            assert msg["eventType"] == "MarketTick"
            assert msg["bid"] == 50004.0


def test_zombie_lease_fencing_and_reclaim(pg_env: tuple[sessionmaker[Session], Path]) -> None:
    factory, data_dir = pg_env
    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    with TestClient(app) as client:
        resp = client.post(
            "/api/backtests",
            json={
                "symbols": ["BTCUSD"],
                "interval": "1m",
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-01-01T02:59:00Z",
                "script_id": "sma_crossover",
                "params": {"fast": 5, "slow": 15},
            },
        )
        assert resp.status_code == 202
        run_id = resp.json()["run_id"]

    # Worker A claims job
    with session_scope(factory) as session:
        claim_a = claim_next_job(session, "worker-a", lease_seconds=10)
        assert claim_a is not None
        assert claim_a.run_id == run_id
        assert claim_a.attempts == 1

    # Simulate Worker A hanging past lease_expires_at
    with session_scope(factory) as session:
        session.execute(
            text("UPDATE backtest_runs SET lease_expires_at = :expired WHERE id = :id"),
            {"expired": datetime.now(tz=UTC) - timedelta(seconds=5), "id": run_id},
        )

    # Worker B reclaims the expired job with a NEW lease_token
    with session_scope(factory) as session:
        claim_b = claim_next_job(session, "worker-b", lease_seconds=30)
        assert claim_b is not None
        assert claim_b.run_id == run_id
        assert claim_b.attempts == 2
        assert claim_b.lease_token != claim_a.lease_token

    # Zombie Worker A attempts heartbeat and completion -> BOTH MUST BE REJECTED
    with session_scope(factory) as session:
        valid, _ = renew_heartbeat(session, run_id, claim_a.lease_token)
        assert valid is False
        zombie_ok = finish_job(
            session,
            run_id,
            claim_a.lease_token,
            status="succeeded",
            metrics_json={"zombie": True},
        )
        assert zombie_ok is False

    # Worker B completes cleanly with its valid lease_token
    with session_scope(factory) as session:
        b_ok = finish_job(
            session,
            run_id,
            claim_b.lease_token,
            status="succeeded",
            metrics_json={"final_equity": 10123.45},
        )
        assert b_ok is True
        row = session.get(BacktestRunRow, run_id)
        assert row is not None
        assert row.status == "succeeded"
        assert row.metrics_json == {"final_equity": 10123.45}


def test_cancel_kills_blocked_generate_signals_subprocess(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    factory, data_dir = pg_env

    blocking_source = """
def generate_signals(df, params=None):
    while True:
        pass
"""
    with session_scope(factory) as session:
        session.add(
            PythonScriptRow(
                id="blocking_loop",
                name="Blocking Loop",
                description="Test script that blocks indefinitely",
                mode="vectorized",
                source_code=blocking_source,
                source_hash="b" * 64,
                is_builtin=False,
            )
        )

    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    with TestClient(app) as client:
        resp = client.post(
            "/api/backtests",
            json={
                "symbols": ["BTCUSD"],
                "interval": "1m",
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-01-01T02:59:00Z",
                "script_id": "blocking_loop",
                "params": {"enforce_universe": True},
            },
        )
        assert resp.status_code == 202
        run_id = resp.json()["run_id"]

        worker_done: list[str | None] = []
        t = threading.Thread(
            target=lambda: worker_done.append(
                run_one_job(
                    factory,
                    data_dir=data_dir,
                    heartbeat_interval=0.1,
                    run_timeout_seconds=30.0,
                )
            )
        )
        t.start()

        # Wait until supervisor marks the job running, then send cancel
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            status_json = client.get(f"/api/backtests/{run_id}").json()
            if status_json["status"] == "running":
                break
            time.sleep(0.05)

        cancel_resp = client.post(f"/api/backtests/{run_id}/cancel")
        assert cancel_resp.status_code == 200
        t.join(timeout=6.0)
        assert not t.is_alive()

        final = client.get(f"/api/backtests/{run_id}").json()
        assert final["status"] == "canceled"
        assert final["cancel_requested"] is True


def test_scoped_persistence_migration_for_all_6_keys(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    _, data_dir = pg_env
    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    payload = {
        "watchlists": [{"id": "main", "name": "Main", "symbols": ["BTCUSD", "PEPEUSD"]}],
        "active_watchlist_id": "main",
        "flagged_symbols": ["BTCUSD"],
        "custom_symbols": [
            {
                "name": "PEPEUSD",
                "displayName": "Pepe",
                "market": "spot",
                "tickSize": 0.000001,
                "stepSize": 1.0,
                "minNotional": 5.0,
            }
        ],
        "drawings": {"BTCUSD": [{"id": "line-1", "type": "trendline", "points": []}]},
        "chart_templates": [
            {
                "id": "tpl-1",
                "name": "Clean Dark",
                "layoutType": "SINGLE",
                "isDefault": True,
                "panels": [{"version": 1, "prefs": {}, "indicators": ["RSI"], "plugins": []}],
            }
        ],
    }

    with TestClient(app) as client:
        res = client.post("/api/persistence/migrate", json=payload)
        assert res.status_code == 200
        assert res.json()["migrated"] is True

        state = client.get("/api/persistence/state").json()
        assert state["watchlists"] == payload["watchlists"]
        assert state["active_watchlist_id"] == "main"
        assert state["flagged_symbols"] == ["BTCUSD"]
        assert len(state["custom_symbols"]) == 1
        assert state["custom_symbols"][0]["name"] == "PEPEUSD"
        assert len(state["drawings"]["BTCUSD"]) == 1
        assert state["chart_templates"][0]["name"] == "Clean Dark"

        # Single-drawing and chart-template deletes persist to Postgres
        del_draw = client.delete("/api/persistence/drawings/by-id/line-1")
        assert del_draw.status_code == 200
        del_tpl = client.delete("/api/persistence/chart-templates/tpl-1")
        assert del_tpl.status_code == 200

        after = client.get("/api/persistence/state").json()
        assert after["drawings"] == {}
        assert after["chart_templates"] == []
