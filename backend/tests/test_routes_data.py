"""Offline tests for /api/data coverage + download jobs and local-only backtest guard."""

from __future__ import annotations

import hashlib
import io
import time
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from api import data_download_jobs
from api.app import create_app
from api.config import AppConfig
from conftest import TEST_SA_URL
from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    DataManifestEntry,
    atomic_write_parquet,
    download_month_archive,
    empty_candles_df,
    load_data_manifest,
    load_universe_snapshots,
    raw_month_parquet_path,
    record_manifest_entry,
)
from quant_engine.data.binance_vision import build_monthly_kline_urls, parse_kline_zip_bytes
from quant_engine.data.contracts import ArchiveNotFoundError


def _client(data_dir: Path) -> TestClient:
    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    return TestClient(app)


def _wait_job(client: TestClient, job_id: str) -> dict[str, Any]:
    job: dict[str, Any] = {}
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        job = client.get(f"/api/data/download/{job_id}").json()
        if job["status"] != "running":
            return job
        time.sleep(0.05)
    return job


def test_coverage_and_download_validation(pg_env: tuple[sessionmaker[Session], Path]) -> None:
    _factory, data_dir = pg_env
    with _client(data_dir) as client:
        cov = client.get("/api/data/coverage?symbol=BTCUSD")
        assert cov.status_code == 200
        body = cov.json()
        assert body["venue"] == VENUE_BINANCE_SPOT
        assert body["venue_symbol"] == "BTCUSDT"
        intervals = {d["interval"]: d for d in body["downloads"]}
        assert "1m" in intervals
        assert "2024-01" in intervals["1m"]["months"]

        assert client.get("/api/data/coverage?symbol=NOPE").status_code == 404

        bad_tf = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "9m",
                "start_month": "2024-01",
                "end_month": "2024-01",
            },
        )
        assert bad_tf.status_code == 400

        bad_month = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "1m",
                "start_month": "2024-13",
                "end_month": "2024-13",
            },
        )
        assert bad_month.status_code == 400

        current = datetime.now(tz=UTC).strftime("%Y-%m")
        current_req = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "1m",
                "start_month": current,
                "end_month": current,
            },
        )
        assert current_req.status_code == 400

        too_long = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "1m",
                "start_month": "2014-01",
                "end_month": "2024-12",
            },
        )
        assert too_long.status_code == 400

        assert client.get("/api/data/download/does-not-exist").status_code == 404


def test_download_job_runs_and_skips_existing(
    pg_env: tuple[sessionmaker[Session], Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    _factory, data_dir = pg_env
    calls: list[tuple[str, str]] = []

    def _fake_download(
        venue_symbol: str, month: str, *, data_dir: Path, interval: str = "1m", force: bool = False
    ) -> DataManifestEntry:
        calls.append((month, interval))
        entry = DataManifestEntry(
            venue=VENUE_BINANCE_SPOT,
            venue_symbol=venue_symbol,
            interval=interval,
            month=month,
            sha256="b" * 64,
            first_bar_ts=1735689600000,
            last_bar_ts=1735689600000 + 3_600_000,
            bar_count=42,
            gap_count=0,
            status="ready",
        )
        record_manifest_entry(data_dir, entry)
        atomic_write_parquet(
            empty_candles_df(),
            raw_month_parquet_path(
                data_dir,
                venue_symbol,
                month,
                venue=VENUE_BINANCE_SPOT,
                interval=interval,
            ),
        )
        return entry

    monkeypatch.setattr(data_download_jobs, "download_month_archive", _fake_download)

    with _client(data_dir) as client:
        resp = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "4h",
                "start_month": "2025-01",
                "end_month": "2025-02",
            },
        )
        assert resp.status_code == 202
        assert resp.json()["total"] == 2
        job = _wait_job(client, resp.json()["job_id"])
        assert job["status"] == "succeeded", job
        assert job["done"] == 2
        assert job["failed"] == 0
        assert [m["status"] for m in job["months"]] == ["ready", "ready"]

        cov = client.get("/api/data/coverage?symbol=BTCUSD").json()
        intervals = {d["interval"]: d for d in cov["downloads"]}
        assert "4h" in intervals
        assert intervals["4h"]["months"] == ["2025-01", "2025-02"]

        # Second run without force skips already-downloaded months
        resp2 = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "4h",
                "start_month": "2025-01",
                "end_month": "2025-01",
            },
        )
        assert resp2.status_code == 202
        job2 = _wait_job(client, resp2.json()["job_id"])
        assert job2["status"] == "succeeded"
        assert job2["skipped"] == 1
        assert job2["done"] == 0
        assert calls == [("2025-01", "4h"), ("2025-02", "4h")]


def test_download_marks_missing_archive_as_failed_month(
    pg_env: tuple[sessionmaker[Session], Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    _factory, data_dir = pg_env

    def _missing(
        venue_symbol: str, month: str, *, data_dir: Path, interval: str = "1m", force: bool = False
    ) -> DataManifestEntry:
        raise ArchiveNotFoundError(f"Archive not found: {venue_symbol}-{interval}-{month}")

    monkeypatch.setattr(data_download_jobs, "download_month_archive", _missing)

    with _client(data_dir) as client:
        resp = client.post(
            "/api/data/download",
            json={
                "symbol": "BTCUSD",
                "interval": "1d",
                "start_month": "2023-01",
                "end_month": "2023-01",
            },
        )
        assert resp.status_code == 202
        job = _wait_job(client, resp.json()["job_id"])
        assert job["status"] == "failed"
        assert job["failed"] == 1
        assert "Archive not found" in (job["months"][0]["error"] or "")


def test_backtest_submit_rejects_missing_local_data(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    _factory, data_dir = pg_env
    with _client(data_dir) as client:
        missing = client.post(
            "/api/backtests",
            json={
                "symbols": ["BTCUSD"],
                "interval": "1h",
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-03-31T23:00:00Z",
                "script_id": "sma_crossover",
                "params": {},
            },
        )
        assert missing.status_code == 409
        detail = missing.json()["detail"]
        assert detail["code"] == "NO_LOCAL_DATA"
        assert detail["missing_months"] == ["2024-02", "2024-03"]

        ok = client.post(
            "/api/backtests",
            json={
                "symbols": ["BTCUSD"],
                "interval": "1h",
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-01-01T02:00:00Z",
                "script_id": "sma_crossover",
                "params": {},
            },
        )
        assert ok.status_code == 202


def test_binance_vision_interval_urls_and_direct_interval_download(tmp_path: Path) -> None:
    zip_url, checksum_url = build_monthly_kline_urls("BTCUSDT", "2025-01", interval="4h")
    assert "/BTCUSDT/4h/BTCUSDT-4h-2025-01.zip" in zip_url
    assert checksum_url.endswith(".zip.CHECKSUM")

    base_ms = int(datetime(2025, 1, 1, 0, 0, tzinfo=UTC).timestamp() * 1000)
    csv_row = f"{base_ms},42000,42100,41900,42050,10,{base_ms + 14_399_999},420500,42,5,210250,0"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("BTCUSDT-4h-2025-01.csv", csv_row + "\n")
    zip_bytes = buf.getvalue()
    digest = hashlib.sha256(zip_bytes).hexdigest()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith(".CHECKSUM"):
            return httpx.Response(200, text=f"{digest}  BTCUSDT-4h-2025-01.zip\n")
        return httpx.Response(200, content=zip_bytes)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        entry = download_month_archive(
            "BTCUSDT", "2025-01", data_dir=tmp_path, client=client, interval="4h"
        )
    assert entry.interval == "4h"
    assert entry.bar_count == 1
    assert entry.gap_count == 0
    df, _ = parse_kline_zip_bytes(zip_bytes, venue_symbol="BTCUSDT", month="2025-01", interval="4h")
    assert df.height == 1
    manifest = load_data_manifest(tmp_path)
    assert "binance_spot:BTCUSDT:4h:2025-01" in manifest.entries
    snaps = load_universe_snapshots(tmp_path)
    assert "BTCUSDT" in snaps.snapshots["2025-01:binance_spot"].venue_symbols


def test_worker_job_runner_never_falls_back_to_live_rest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from worker.job_runner import _run_payload

    monkeypatch.setattr("worker.job_runner.validate_strategy_ast", lambda _code: None)

    def _boom(*_a: object, **_k: object) -> None:
        raise AssertionError("live REST fallback must never be called by backtests")

    monkeypatch.setattr("quant_engine.data.binance_rest.fetch_rest_candles", _boom)

    payload = {
        "run_id": "local-only-test",
        "data_dir": str(tmp_path),
        "script_id": "sma_crossover",
        "source_code": "x",
        "venue": "binance_spot",
        "venue_symbol": "BTCUSDT",
        "interval": "1h",
        "start_ts": "2025-01-01T00:00:00+00:00",
        "end_ts": "2025-01-02T00:00:00+00:00",
        "params": {"fast": 5, "slow": 15},
        "tick_size": "0.01",
        "step_size": "0.0001",
        "min_notional": "10",
        "enforce_universe": False,
    }
    with pytest.raises(ValueError, match="No local candles"):
        _run_payload(payload)
