"""Tests for Phase 1 Download Data backend: locking, calendars, csv_import, yahoo_writer, routes."""

from __future__ import annotations

import io
import json
import threading
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import httpx
import polars as pl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api.app import create_app
from api.config import AppConfig
from quant_engine.data import (
    VENUE_CUSTOM_UPLOAD,
    DataManifestEntry,
    cleaned_month_parquet_path,
    delete_manifest_entries,
    load_data_manifest,
    load_universe_snapshots,
    record_manifest_entries,
    validate_venue_symbol,
)
from quant_engine.data.calendars import count_missing_session_gaps, trading_session_date
from quant_engine.data.csv_import import (
    UploadCommitOptions,
    build_preview_summary,
    map_upload_dataframe,
    parse_upload_bytes,
    register_custom_instrument,
    write_uploaded_candles,
)
from quant_engine.data.yahoo_writer import download_yahoo_range, ensure_yahoo_instrument
from quant_engine.db.models import Base, Instrument


def _make_sqlite_session_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def test_custom_upload_symbol_validation_and_session_date_fix():
    assert validate_venue_symbol("AAPL", venue=VENUE_CUSTOM_UPLOAD) == "AAPL"
    assert validate_venue_symbol("RELIANCE.NS", venue=VENUE_CUSTOM_UPLOAD) == "RELIANCE.NS"
    assert validate_venue_symbol("EURUSD=X", venue=VENUE_CUSTOM_UPLOAD) == "EURUSD=X"
    with pytest.raises(ValueError):
        validate_venue_symbol("bad symbol!", venue=VENUE_CUSTOM_UPLOAD)

    # 2025-01-02 00:00:00 UTC is 2025-01-01 19:00 ET intraday, but 2025-01-02 when is_daily=True
    dt = datetime(2025, 1, 2, 0, 0, 0, tzinfo=UTC)
    assert trading_session_date(dt, asset_class="equities", is_daily=True) == "2025-01-02"
    assert trading_session_date(dt, asset_class="equities", is_daily=False) == "2025-01-01"


def test_session_aware_gap_count_ignores_weekends_and_nyse_holidays():
    # Fri 2025-01-03 -> Mon 2025-01-06 (Sat/Sun closed -> 0 gaps)
    fri = int(datetime(2025, 1, 3, tzinfo=UTC).timestamp() * 1000)
    mon = int(datetime(2025, 1, 6, tzinfo=UTC).timestamp() * 1000)
    assert count_missing_session_gaps([fri, mon], profile="nyse", interval="1d") == 0

    # Mon 2025-01-06 -> Wed 2025-01-08 (Tue 2025-01-07 missing -> 1 gap)
    wed = int(datetime(2025, 1, 8, tzinfo=UTC).timestamp() * 1000)
    assert count_missing_session_gaps([mon, wed], profile="nyse", interval="1d") == 1


def test_manifest_locking_and_batch_delete(tmp_path: Path):
    errors: list[Exception] = []

    def worker(idx: int) -> None:
        try:
            entries = [
                DataManifestEntry(
                    venue=VENUE_CUSTOM_UPLOAD,
                    venue_symbol=f"SYM{idx}",
                    interval="1d",
                    month=f"2025-0{m}",
                    sha256="a" * 64,
                    first_bar_ts=1,
                    last_bar_ts=2,
                    bar_count=20,
                    gap_count=0,
                    status="ready",
                )
                for m in (1, 2, 3)
            ]
            record_manifest_entries(tmp_path, entries)
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert not errors
    manifest = load_data_manifest(tmp_path)
    assert len(manifest.entries) == 18

    removed, _, _ = delete_manifest_entries(tmp_path, VENUE_CUSTOM_UPLOAD, "SYM0")
    assert len(removed) == 3
    snaps = load_universe_snapshots(tmp_path)
    for snap in snaps.snapshots.values():
        assert "SYM0" not in snap.venue_symbols


def test_csv_import_histdata_fixed_utc_minus_5_and_zip(tmp_path: Path):
    # HistData format: headerless semicolon, fixed UTC-5 (no DST even in July!)
    csv_text = (
        "20250105 170000;1.0300;1.0310;1.0295;1.0305;10\n"
        "20250706 170000;1.1700;1.1710;1.1690;1.1702;12\n"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("DAT_ASCII_EURUSD_M1_2025.csv", csv_text)

    eff_name, raw_df, headerless = parse_upload_bytes(
        "DAT_ASCII_EURUSD_M1_2025.zip", buf.getvalue()
    )
    assert eff_name == "DAT_ASCII_EURUSD_M1_2025.csv"
    assert headerless is True
    summary = build_preview_summary(eff_name, raw_df, was_headerless=headerless)
    assert summary["detected_timezone"] == "FIXED_UTC_MINUS_5"

    mapped, stats = map_upload_dataframe(
        raw_df,
        summary["suggested_mapping"],
        source_tz="FIXED_UTC_MINUS_5",
        interval="1m",
    )
    assert stats["valid_rows"] == 2
    ts_list = mapped.get_column("ts").to_list()
    # Fixed UTC-5 means 17:00 -> 22:00 UTC in BOTH January and July!
    assert ts_list[0].hour == 22
    assert ts_list[1].hour == 22

    opts = UploadCommitOptions(
        symbol="EURUSD",
        interval="1m",
        asset_class="forex",
        calendar_profile="forex",
        price_adjustment="raw",
        conflict_policy="merge",
        source_file=eff_name,
    )
    written = write_uploaded_candles(mapped, data_dir=tmp_path, opts=opts)
    assert len(written) == 2

    sf = _make_sqlite_session_factory()
    with sf() as session:
        inst = register_custom_instrument(session, opts)
        session.commit()
        assert inst.is_custom is True
        assert inst.quote_asset == "USD"
        assert inst.extra_json["price_adjustment"] == "raw"


def test_yahoo_writer_drops_forming_bar_and_marks_partial(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if "getcrumb" in str(request.url):
            return httpx.Response(200, text="testcrumb")
        # Include 2 closed daily bars in Jan 2025 + 1 partial bar in current month (Dec 2026)
        t1 = int(datetime(2025, 1, 2, tzinfo=UTC).timestamp())
        t2 = int(datetime(2025, 1, 3, tzinfo=UTC).timestamp())
        t3 = int(datetime(2026, 12, 22, tzinfo=UTC).timestamp())
        t_forming = int(datetime(2026, 12, 23, 15, 0, tzinfo=UTC).timestamp())
        payload = {
            "chart": {
                "result": [
                    {
                        "meta": {"instrumentType": "EQUITY", "symbol": "AAPL"},
                        "timestamp": [t1, t2, t3, t_forming],
                        "indicators": {
                            "quote": [
                                {
                                    "open": [240.0, 241.0, 250.0, 251.0],
                                    "high": [242.0, 243.0, 252.0, 253.0],
                                    "low": [239.0, 240.0, 249.0, 250.0],
                                    "close": [241.0, 242.5, 251.0, 252.0],
                                    "volume": [1000, 1100, 900, 50],
                                }
                            ]
                        },
                    }
                ]
            }
        }
        return httpx.Response(200, json=payload)

    now = datetime(2026, 12, 23, 16, 0, 0, tzinfo=UTC)  # NYSE open right now -> Dec 23 is forming
    with pytest.raises(ValueError, match="Unsupported timeframe"):
        download_yahoo_range("AAPL", "3m", "2025-01", "2025-01", data_dir=tmp_path)
    with pytest.raises(ValueError, match="Yahoo downloads support"):
        download_yahoo_range("AAPL", "4h", "2025-01", "2025-01", data_dir=tmp_path)

    written, _ = download_yahoo_range(
        "AAPL",
        "1d",
        "2025-01",
        "2026-12",
        data_dir=tmp_path,
        transport=httpx.MockTransport(handler),
        now=now,
    )
    by_month = {e.month: e for e in written}
    assert by_month["2025-01"].status == "ready"
    assert by_month["2025-01"].bar_count == 2
    assert by_month["2026-12"].status == "partial"
    assert by_month["2026-12"].bar_count == 1  # forming bar dropped!

    sf = _make_sqlite_session_factory()
    with sf() as session:
        inst = ensure_yahoo_instrument(session, "AAPL")
        session.commit()
        assert inst.extra_json["price_adjustment"] == "split_adjusted"


def test_upload_preview_inventory_and_delete_preserves_instrument(tmp_path: Path):
    db_path = tmp_path / "test.db"
    cfg = AppConfig(
        database_url=f"sqlite:///{db_path}",
        data_dir=tmp_path / "data",
        seed_on_startup=False,
        enable_upstream_ws=False,
    )
    app = create_app(cfg)
    Base.metadata.create_all(app.state.engine)

    csv_payload = (
        b"date,time,open,high,low,close,volume\n"
        b"2025-01-02,09:30:00,200,202,199,201,500\n"
        b"2025-01-02,09:31:00,201,203,200,202,600\n"
    )

    with TestClient(app) as client:
        prev = client.post(
            "/api/data/upload/preview?filename=AAPL_mt5.csv",
            content=csv_payload,
            headers={"Content-Type": "application/octet-stream"},
        )
        assert prev.status_code == 200
        pdata = prev.json()
        assert pdata["suggested_mapping"]["date"] == "date"
        assert pdata["suggested_mapping"]["time"] == "time"

        val = client.post(
            "/api/data/upload/validate",
            json={
                "upload_id": pdata["upload_id"],
                "interval": "1m",
                "mapping": pdata["suggested_mapping"],
                "source_tz": "America/New_York",
            },
        )
        assert val.status_code == 200
        assert val.json()["stats"]["valid_rows"] == 2
        assert val.json()["preview_rows"][0]["ts_utc"].startswith("2025-01-02T14:30:00")

        commit = client.post(
            "/api/data/upload",
            json={
                "upload_id": pdata["upload_id"],
                "symbol": "AAPL",
                "interval": "1m",
                "mapping": pdata["suggested_mapping"],
                "source_tz": "America/New_York",
                "asset_class": "equities",
                "price_adjustment": "split_adjusted",
                "conflict_policy": "merge",
            },
        )
        assert commit.status_code == 201
        assert commit.json()["bar_count"] == 2

        # Create a fake cleaned cache file to verify delete purges it
        cleaned_file = cleaned_month_parquet_path(
            cfg.data_dir, "AAPL", "2025-01", venue=VENUE_CUSTOM_UPLOAD, interval="1m"
        )
        cleaned_file.parent.mkdir(parents=True, exist_ok=True)
        pl.DataFrame({"a": [1]}).write_parquet(cleaned_file)

        inv = client.get("/api/data/inventory?search=AAPL")
        assert inv.status_code == 200
        items = inv.json()["items"]
        assert len(items) == 1
        assert items[0]["key"] == "custom_upload:AAPL"
        assert items[0]["source_label"] == "Custom Upload"

        prev_chart = client.get(
            f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=AAPL&interval=1m&limit=100"
        )
        assert prev_chart.status_code == 200
        pc = prev_chart.json()
        assert pc["total_bars"] == 2
        assert pc["returned_bars"] == 2
        assert pc["has_more"] is False
        assert pc["candles"][0]["open"] == 200.0

        # Strict before_ts filter returns only bars strictly older than newest bar
        older = client.get(
            f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=AAPL"
            f"&interval=1m&limit=100&before_ts={pc['candles'][-1]['time']}"
        )
        assert older.status_code == 200
        oc = older.json()
        assert oc["returned_bars"] == 1
        assert oc["candles"][0]["time"] < pc["candles"][-1]["time"]
        assert oc["has_more"] is False
        assert (
            client.get(
                f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=AAPL&before_ts=-1"
            ).status_code
            == 400
        )
        # Millisecond timestamp overflow returns 400 (never 500!)
        assert (
            client.get(
                f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=AAPL"
                "&before_ts=1735776000000000"
            ).status_code
            == 400
        )
        # Non-existent dataset returns empty 200 payload cleanly
        empty_res = client.get(
            f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=MISSING&interval=1d"
        )
        assert empty_res.status_code == 200
        assert empty_res.json()["candles"] == []
        assert empty_res.json()["has_more"] is False
        # Invalid venue/interval return 400
        assert client.get("/api/data/preview?venue=bad&venue_symbol=AAPL").status_code == 400
        assert (
            client.get(
                f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=AAPL&interval=9m"
            ).status_code
            == 400
        )

        # Multi-page has_more=True + NaN sanitization check
        nan_csv = b"ts,open,high,low,close,volume\n"
        base_s = 1735776000
        rows_b = [f"{base_s + i * 60},100,101,99,100.5,10\n".encode() for i in range(60)]
        rows_b.append(f"{base_s + 60 * 60},nan,101,99,100.5,10\n".encode())
        prev_nan = client.post(
            "/api/data/upload/preview?filename=PAGETEST.csv",
            content=nan_csv + b"".join(rows_b),
            headers={"Content-Type": "application/octet-stream"},
        )
        assert prev_nan.status_code == 200
        pid = prev_nan.json()["upload_id"]
        pmap = prev_nan.json()["suggested_mapping"]
        client.post(
            "/api/data/upload",
            json={
                "upload_id": pid,
                "symbol": "PAGETEST",
                "interval": "1m",
                "mapping": pmap,
                "source_tz": "UTC",
                "asset_class": "crypto",
            },
        )
        p1 = client.get(
            f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=PAGETEST&interval=1m&limit=50"
        ).json()
        assert p1["total_bars"] == 60
        assert p1["returned_bars"] == 50
        assert p1["has_more"] is True
        assert p1["has_newer"] is False
        p2 = client.get(
            f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=PAGETEST"
            f"&interval=1m&limit=50&before_ts={p1['candles'][0]['time']}"
        ).json()
        assert p2["returned_bars"] == 10
        assert p2["has_more"] is False
        assert p2["has_newer"] is True
        assert p2["candles"][-1]["time"] < p1["candles"][0]["time"]

        # Bidirectional forward loading via after_ts returns strictly newer bars
        p_fwd = client.get(
            f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=PAGETEST"
            f"&interval=1m&limit=50&after_ts={p2['candles'][-1]['time']}"
        ).json()
        assert p_fwd["returned_bars"] == 50
        assert p_fwd["has_more"] is True
        assert p_fwd["has_newer"] is False
        assert p_fwd["candles"][0]["time"] > p2["candles"][-1]["time"]

        # Reject conflicting or invalid pagination cursors
        assert (
            client.get(
                f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=PAGETEST"
                f"&before_ts={p1['candles'][0]['time']}&after_ts={p2['candles'][0]['time']}"
            ).status_code
            == 400
        )
        assert (
            client.get(
                f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=PAGETEST&after_ts=-1"
            ).status_code
            == 400
        )
        assert (
            client.get(
                f"/api/data/preview?venue={VENUE_CUSTOM_UPLOAD}&venue_symbol=PAGETEST"
                "&after_ts=1735776000000000"
            ).status_code
            == 400
        )

        deleted = client.delete(f"/api/data/{VENUE_CUSTOM_UPLOAD}/AAPL")
        assert deleted.status_code == 200
        assert deleted.json()["instrument_deactivated"] is True
        assert not cleaned_file.exists()
        assert client.delete(f"/api/data/{VENUE_CUSTOM_UPLOAD}/PAGETEST").status_code == 200

        # Invalid/unknown venue rejected cleanly (blocks path traversal attempts)
        assert client.delete("/api/data/unknown_venue/AAPL").status_code == 400
        assert client.delete(f"/api/data/{VENUE_CUSTOM_UPLOAD}/AAPL?interval=9m").status_code == 400

        # Verify Instrument row stays in DB with is_active=False (Option B)
        with app.state.session_factory() as session:
            inst = session.get(Instrument, f"{VENUE_CUSTOM_UPLOAD}:AAPL")
            assert inst is not None
            assert inst.is_active is False

        inv_after = client.get("/api/data/inventory")
        assert inv_after.json()["total"] == 0
        # Ensure manifest JSON is clean and empty
        raw_manifest = json.loads(
            (cfg.data_dir / "manifests" / "data_manifest.json").read_text(encoding="utf-8")
        )
        assert raw_manifest["entries"] == {}
