"""Phase 2 tests: NSE holidays, Yahoo intraday chunking, Alpaca writer, Dukascopy .bi5, remove."""

from __future__ import annotations

import lzma
import struct
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api.app import create_app
from api.config import AppConfig
from quant_engine.data import VENUE_CUSTOM_UPLOAD, VENUE_DUKASCOPY, validate_venue_symbol
from quant_engine.data.alpaca_writer import download_alpaca_range, ensure_alpaca_instrument
from quant_engine.data.calendars import (
    count_missing_session_gaps,
    is_nse_trading_day,
    nse_holidays,
)
from quant_engine.data.dukascopy_data import (
    build_dukascopy_day_url,
    decode_bi5_candles,
    download_dukascopy_month,
    ensure_dukascopy_instrument,
)
from quant_engine.data.yahoo_writer import download_yahoo_range
from quant_engine.db.models import Base, Instrument


def _sqlite_sf():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def test_nse_holidays_and_session_gap_check():
    hols_2025 = nse_holidays(2025)
    assert date(2025, 1, 26) in hols_2025  # Republic Day
    assert date(2025, 8, 15) in hols_2025  # Independence Day
    assert date(2025, 10, 21) in hols_2025  # Diwali Laxmi Pujan (curated)
    assert is_nse_trading_day(date(2025, 8, 15)) is False
    assert is_nse_trading_day(date(2025, 8, 14)) is True

    # Thu 2025-08-14 -> Mon 2025-08-18 (Fri Aug 15 holiday + Sat/Sun -> 0 gaps!)
    thu = int(datetime(2025, 8, 14, tzinfo=UTC).timestamp() * 1000)
    mon = int(datetime(2025, 8, 18, tzinfo=UTC).timestamp() * 1000)
    assert count_missing_session_gaps([thu, mon], profile="nse", interval="1d") == 0


def test_yahoo_short_intraday_chunking_and_forming_bar(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if "getcrumb" in str(request.url):
            return httpx.Response(200, text="crumb")
        # 5m bars: one closed (10:00), one forming (10:58 when now=11:00)
        t1 = int(datetime(2026, 12, 22, 10, 0, tzinfo=UTC).timestamp())
        t2 = int(datetime(2026, 12, 22, 10, 58, tzinfo=UTC).timestamp())
        return httpx.Response(
            200,
            json={
                "chart": {
                    "result": [
                        {
                            "meta": {"instrumentType": "EQUITY", "symbol": "AAPL"},
                            "timestamp": [t1, t2],
                            "indicators": {
                                "quote": [
                                    {
                                        "open": [250.0, 251.0],
                                        "high": [250.5, 251.2],
                                        "low": [249.8, 250.9],
                                        "close": [250.2, 251.1],
                                        "volume": [100, 20],
                                    }
                                ]
                            },
                        }
                    ]
                }
            },
        )

    now = datetime(2026, 12, 22, 11, 0, tzinfo=UTC)
    written, _ = download_yahoo_range(
        "AAPL",
        "5m",
        "2026-12",
        "2026-12",
        data_dir=tmp_path,
        transport=httpx.MockTransport(handler),
        now=now,
    )
    assert len(written) == 1
    assert written[0].status == "partial"
    assert written[0].bar_count == 1  # forming 10:58 bar dropped


def test_alpaca_writer_and_instrument(tmp_path: Path):
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "bars": [
                    {
                        "t": "2025-01-02T05:00:00Z",
                        "o": 240.0,
                        "h": 242.0,
                        "l": 239.0,
                        "c": 241.0,
                        "v": 1000,
                        "vw": 240.8,
                        "n": 50,
                    }
                ],
                "next_page_token": None,
            },
        )

    written, skipped = download_alpaca_range(
        "AAPL",
        "1d",
        "2025-01",
        "2025-01",
        data_dir=tmp_path,
        api_key="test-key",
        api_secret="test-secret",
        transport=httpx.MockTransport(handler),
        now=datetime(2026, 12, 23, tzinfo=UTC),
    )
    assert skipped == 0
    assert len(written) == 1
    assert written[0].status == "ready"
    assert written[0].bar_count == 1

    sf = _sqlite_sf()
    with sf() as session:
        inst = ensure_alpaca_instrument(session, "AAPL")
        session.commit()
        assert inst.extra_json["price_adjustment"] == "split_adjusted"


def test_dukascopy_bi5_decode_and_download(tmp_path: Path):
    assert validate_venue_symbol("EURUSD", venue=VENUE_DUKASCOPY) == "EURUSD"
    with pytest.raises(ValueError):
        validate_venue_symbol("BTCUSD!", venue=VENUE_DUKASCOPY)

    url = build_dukascopy_day_url("EURUSD", date(2025, 1, 2))
    assert url.startswith("http://")
    assert "/EURUSD/2025/00/02/BID_candles_min_1.bi5" in url

    raw_recs = struct.pack(">IIIIIf", 0, 103000, 103050, 102950, 103100, 12.5)
    bi5_bytes = lzma.compress(raw_recs)
    rows = decode_bi5_candles(bi5_bytes, date(2025, 1, 2), "EURUSD")
    assert len(rows) == 1
    assert rows[0]["open"] == pytest.approx(1.03000)
    assert rows[0]["high"] == pytest.approx(1.03100)

    # JPY divisor = 1000
    jpy_recs = struct.pack(">IIIIIf", 60, 155000, 155100, 154900, 155200, 5.0)
    jpy_rows = decode_bi5_candles(lzma.compress(jpy_recs), date(2025, 1, 2), "USDJPY")
    assert jpy_rows[0]["open"] == pytest.approx(155.0)

    def handler(request: httpx.Request) -> httpx.Response:
        if "/2025/00/02/" in str(request.url):
            return httpx.Response(200, content=bi5_bytes)
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        entry = download_dukascopy_month(
            "EURUSD",
            "2025-01",
            data_dir=tmp_path,
            interval="1m",
            client=client,
            now=datetime(2026, 12, 23, tzinfo=UTC),
        )
    assert entry is not None
    assert entry.bar_count == 1
    assert entry.status == "ready"

    sf = _sqlite_sf()
    with sf() as session:
        inst = ensure_dukascopy_instrument(session, "USDJPY")
        session.commit()
        assert inst.tick_size == Decimal("0.001")


def test_explicit_remove_custom_instrument_guards(tmp_path: Path):
    cfg = AppConfig(
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        data_dir=tmp_path / "data",
        seed_on_startup=False,
        enable_upstream_ws=False,
    )
    app = create_app(cfg)
    Base.metadata.create_all(app.state.engine)
    with app.state.session_factory() as session:
        session.add(
            Instrument(
                id=f"{VENUE_CUSTOM_UPLOAD}:MYFX",
                display_symbol="MYFX",
                venue=VENUE_CUSTOM_UPLOAD,
                venue_symbol="MYFX",
                asset_class="forex",
                base_asset="MYF",
                quote_asset="USD",
                tick_size=Decimal("0.0001"),
                step_size=Decimal("1"),
                min_notional=Decimal("0"),
                is_custom=True,
                is_active=False,
            )
        )
        session.add(
            Instrument(
                id="binance_spot:BTCUSDT",
                display_symbol="BTCUSD",
                venue="binance_spot",
                venue_symbol="BTCUSDT",
                asset_class="crypto",
                base_asset="BTC",
                quote_asset="USDT",
                tick_size=Decimal("0.01"),
                step_size=Decimal("0.00001"),
                min_notional=Decimal("10"),
                is_custom=False,
                is_active=True,
            )
        )
        session.commit()

    with TestClient(app) as client:
        # Built-in symbol refused
        assert client.delete("/api/data/instruments/binance_spot/BTCUSDT").status_code == 400
        # Unused custom symbol removed cleanly
        ok = client.delete(f"/api/data/instruments/{VENUE_CUSTOM_UPLOAD}/MYFX")
        assert ok.status_code == 200
        assert ok.json()["removed_instrument_id"] == f"{VENUE_CUSTOM_UPLOAD}:MYFX"
