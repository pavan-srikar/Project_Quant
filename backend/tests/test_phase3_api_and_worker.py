"""Phase 3 tests: Alembic, manifests, FastAPI routes, WS coalescing, fenced worker, & cancel."""

from __future__ import annotations

import threading
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from api.app import create_app
from api.config import AppConfig
from quant_engine.db import (
    BacktestRunRow,
    DataManifestRow,
    PythonScriptRow,
    UniverseSnapshotRow,
    session_scope,
)
from worker.queue import claim_next_job, finish_job, renew_heartbeat
from worker.supervisor import run_one_job

TEST_SA_URL = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"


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

        # PUT /api/persistence/watchlists updates Postgres authoritatively across browsers,
        # and a fresh browser's POST /api/persistence/migrate must NOT overwrite DB watchlists.
        put_res = client.put(
            "/api/persistence/watchlists",
            json={
                "watchlists": [
                    {"id": "main", "name": "Main", "symbols": ["BTCUSD", "HIVEUSDT"]},
                    {"id": "swing", "name": "Swing", "symbols": ["ETHUSD"]},
                ],
                "active_watchlist_id": "swing",
                "flagged_symbols": ["HIVEUSDT"],
            },
        )
        assert put_res.status_code == 200

        fresh_browser_migrate = client.post(
            "/api/persistence/migrate",
            json={
                "watchlists": [{"id": "main", "name": "Main", "symbols": ["BTCUSD"]}],
                "active_watchlist_id": "main",
                "flagged_symbols": [],
                "custom_symbols": [],
                "drawings": {},
                "chart_templates": [],
            },
        )
        assert fresh_browser_migrate.status_code == 200
        assert fresh_browser_migrate.json()["watchlists"] == 0

        synced = client.get("/api/persistence/state").json()
        assert [w["id"] for w in synced["watchlists"]] == ["main", "swing"]
        assert synced["watchlists"][0]["symbols"] == ["BTCUSD", "HIVEUSDT"]
        assert synced["active_watchlist_id"] == "swing"
        assert synced["flagged_symbols"] == ["HIVEUSDT"]


def test_merge_parquet_and_rest_blocks_disconnected_archive_holes() -> None:
    import polars as pl

    from api.market_cache import merge_parquet_and_rest

    old_parquet = pl.DataFrame(
        {
            "ts": [datetime(2025, 1, 1, tzinfo=UTC), datetime(2025, 3, 31, tzinfo=UTC)],
            "open": [90000.0, 82000.0],
            "high": [91000.0, 83000.0],
            "low": [89000.0, 81000.0],
            "close": [90500.0, 82500.0],
            "volume": [10.0, 12.0],
        }
    )
    recent_rest = pl.DataFrame(
        {
            "ts": [datetime(2026, 12, 14, tzinfo=UTC), datetime(2026, 12, 15, tzinfo=UTC)],
            "open": [45000.0, 45200.0],
            "high": [45500.0, 45600.0],
            "low": [44800.0, 44900.0],
            "close": [45200.0, 45300.0],
            "volume": [20.0, 22.0],
        }
    )
    last_p_ms = int(datetime(2025, 3, 31, tzinfo=UTC).timestamp() * 1000)

    merged_latest = merge_parquet_and_rest(
        old_parquet,
        recent_rest,
        interval="30m",
        last_parquet_ms=last_p_ms,
        start_ms=None,
        end_ms=None,
    )
    assert merged_latest.height == 2
    assert merged_latest.head(1).item(0, "ts").year == 2026


def test_fetch_rest_candles_paginates_large_ranges(monkeypatch: object) -> None:
    from pytest import MonkeyPatch

    from quant_engine.data import binance_rest

    mp = monkeypatch  # type: ignore[assignment]
    assert isinstance(mp, MonkeyPatch)
    t0 = 1_780_000_000_000
    calls: list[dict[str, object]] = []

    def fake_fetch_page(
        _http: object, _hosts: tuple[str, ...], params: dict[str, str | int], *, path: str = ""
    ) -> list[list[object]]:
        calls.append({"path": path, **params})
        start = int(params["startTime"])
        if start == t0:
            return [
                [
                    t0 + i * 1_800_000,
                    "10",
                    "11",
                    "9",
                    "10.5",
                    "5",
                    t0 + (i + 1) * 1_800_000 - 1,
                    "52.5",
                    12,
                ]
                for i in range(1000)
            ]
        return [
            [
                start + i * 1_800_000,
                "11",
                "12",
                "10",
                "11.5",
                "6",
                start + (i + 1) * 1_800_000 - 1,
                "69.0",
                14,
            ]
            for i in range(50)
        ]

    mp.setattr(binance_rest, "_fetch_page", fake_fetch_page)
    df = binance_rest.fetch_rest_candles(
        "BTCUSDT",
        interval="30m",
        venue="binance_spot",
        limit=None,
        start_ms=t0,
        end_ms=t0 + 2000 * 1_800_000,
    )
    assert len(calls) == 2
    assert df.height == 1050


def test_query_candles_backfills_left_before_first_parquet(monkeypatch: object) -> None:
    from types import SimpleNamespace

    import polars as pl
    from pytest import MonkeyPatch

    from api import routes_market

    mp = monkeypatch  # type: ignore[assignment]
    assert isinstance(mp, MonkeyPatch)

    t_p1 = datetime(2025, 1, 1, 0, tzinfo=UTC)
    t_p2 = datetime(2025, 1, 1, 4, tzinfo=UTC)
    parquet_df = pl.DataFrame(
        {
            "ts": [t_p1, t_p2],
            "open": [93000.0, 93500.0],
            "high": [93600.0, 94000.0],
            "low": [92800.0, 93200.0],
            "close": [93500.0, 93800.0],
            "volume": [10.0, 12.0],
        }
    )
    t_2024 = datetime(2024, 12, 31, 20, tzinfo=UTC)
    rest_calls: list[tuple[int | None, int | None, int | None]] = []

    def fake_rest(
        _sym: str,
        *,
        interval: str = "4h",
        venue: str = "binance_spot",
        limit: int | None = 1000,
        start_ms: int | None = None,
        end_ms: int | None = None,
    ) -> pl.DataFrame:
        rest_calls.append((limit, start_ms, end_ms))
        return pl.DataFrame(
            {
                "ts": [t_2024],
                "open": [92500.0],
                "high": [93100.0],
                "low": [92400.0],
                "close": [93000.0],
                "volume": [8.0],
            }
        )

    class _DummySession:
        def __enter__(self) -> object:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    fake_req = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(
                session_factory=lambda: _DummySession(),
                config=SimpleNamespace(data_dir=".", enable_upstream_rest=True),
            )
        )
    )
    mp.setattr(routes_market, "resolve_instrument", lambda *_a, **_k: None)
    mp.setattr(routes_market, "cached_load_candles", lambda *_a, **_k: parquet_df)
    mp.setattr(routes_market, "fetch_rest_candles", fake_rest)
    mp.setattr(routes_market, "cached_rest_candles", lambda _k, _ttl, fn: fn())

    first_p_ms = int(t_p1.timestamp() * 1000)
    res = routes_market._query_candles_payload(
        fake_req,  # type: ignore[arg-type]
        "BTCUSD",
        "4h",
        start_ms=int(t_2024.timestamp() * 1000) - 3_600_000,
        end_ms=first_p_ms,
    )
    assert len(rest_calls) == 1
    assert rest_calls[0][2] == first_p_ms - 1
    assert [c["time"] for c in res["candles"]] == [int(t_2024.timestamp()), int(t_p1.timestamp())]

    # Target-time jump inside Parquet with fewer bars than `limit` also backfills left of Parquet
    rest_calls.clear()
    res_target = routes_market._query_candles_payload(
        fake_req,  # type: ignore[arg-type]
        "BTCUSD",
        "4h",
        limit=10,
        end_ms=int(t_p2.timestamp() * 1000),
    )
    assert len(rest_calls) == 1
    assert [c["time"] for c in res_target["candles"]] == [
        int(t_2024.timestamp()),
        int(t_p1.timestamp()),
        int(t_p2.timestamp()),
    ]


def test_concurrent_put_watchlists_no_unique_violation(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    """Concurrent PUT /api/persistence/watchlists calls serialize without PK collisions."""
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
        "watchlists": [
            {"id": "main", "name": "Main", "symbols": ["BTCUSD", "ETHUSD"]},
            {"id": "wl_1", "name": "Custom", "symbols": ["SOLUSD"]},
            {"id": "main", "name": "Main Dup", "symbols": ["BTCUSD"]},
        ],
        "active_watchlist_id": "main",
        "flagged_symbols": ["BTCUSD"],
    }
    statuses: list[int] = []
    errors: list[Exception] = []

    with TestClient(app) as client:
        barrier = threading.Barrier(4)

        def _worker() -> None:
            try:
                barrier.wait(timeout=5)
                resp = client.put("/api/persistence/watchlists", json=payload)
                statuses.append(resp.status_code)
            except Exception as exc:  # pragma: no cover
                errors.append(exc)

        threads = [threading.Thread(target=_worker) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)

        assert not errors
        assert statuses == [200, 200, 200, 200]
        state = client.get("/api/persistence/state").json()
        assert [w["id"] for w in state["watchlists"]] == ["main", "wl_1"]
