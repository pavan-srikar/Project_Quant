"""Offline tests for the NSE bhavcopy CSV + Groww quote India fallbacks."""

from __future__ import annotations

from datetime import UTC, datetime

import httpx
import pytest

from quant_engine.data.groww_quote import fetch_groww_quote
from quant_engine.data.nse_bhavcopy import (
    fetch_bhavcopy_bars,
    parse_bhavcopy,
    reset_bhavcopy_cache,
)

_CSV = (
    "\ufeffSYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, "
    "LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, "
    "DELIV_PER, DELIV_QTY\n"
    "RELIANCE, EQ, 18-Dec-2026, 2890.0, 2890.0, 2925.0, 2880.0, 2910.0, 2910.0, "
    "2900.0, 1000000, 500.0, 12345, 50.0, 500000\n"
    "TCS, EQ, 18-Dec-2026, 4000.0, 4010.0, 4050.0, 3990.0, 4040.0, 4040.0, "
    "4020.0, 500000, 200.0, 5000, 40.0, 200000\n"
)


@pytest.fixture(autouse=True)
def _clear_cache() -> None:
    reset_bhavcopy_cache()


def test_parse_bhavcopy_picks_symbol() -> None:
    row = parse_bhavcopy(_CSV, "RELIANCE")
    assert row is not None
    assert row["open"] == pytest.approx(2890.0)
    assert row["high"] == pytest.approx(2925.0)
    assert row["low"] == pytest.approx(2880.0)
    assert row["close"] == pytest.approx(2910.0)
    assert row["volume"] == pytest.approx(1000000.0)
    assert parse_bhavcopy(_CSV, "INFY") is None


def test_fetch_bhavcopy_bars_daily_and_weekly() -> None:
    requested: list[str] = []

    def _handler(req: httpx.Request) -> httpx.Response:
        requested.append(req.url.path)
        if "sec_bhavdata_full_18122026" in req.url.path:
            return httpx.Response(200, text=_CSV)
        return httpx.Response(404, text="no file")

    tr = httpx.MockTransport(_handler)
    end_ms = int(datetime(2026, 12, 18, 12, tzinfo=UTC).timestamp() * 1000)
    start_ms = int(datetime(2026, 12, 17, tzinfo=UTC).timestamp() * 1000)
    df = fetch_bhavcopy_bars(
        "RELIANCE.NS", interval="1d", start_ms=start_ms, end_ms=end_ms, transport=tr
    )
    assert df.height == 1
    assert df.item(0, "ts") == datetime(2026, 12, 18, tzinfo=UTC)
    assert df.item(0, "close") == pytest.approx(2910.0)
    assert df.item(0, "volume") == pytest.approx(1000000.0)
    assert len(requested) == 2  # Dec 18 (hit) + Dec 17 (404)

    weekly = fetch_bhavcopy_bars(
        "RELIANCE.NS", interval="1w", start_ms=start_ms, end_ms=end_ms, transport=tr
    )
    assert weekly.height == 1
    # the 18-Dec rows are cached, so the second call hits only the 17-Dec 404 again
    assert len(requested) == 3


def test_bhavcopy_ignores_non_ns_symbols() -> None:
    def _boom(_req: httpx.Request) -> httpx.Response:
        raise AssertionError("network must not be called")

    assert fetch_bhavcopy_bars("TCS.BO", transport=httpx.MockTransport(_boom)).is_empty()
    assert fetch_bhavcopy_bars("RELIANCE.NS", interval="5m").is_empty()


def test_fetch_groww_quote() -> None:
    def _handler(req: httpx.Request) -> httpx.Response:
        assert "RELIANCE" in req.url.path
        assert "NSE" in req.url.path
        return httpx.Response(200, json={"ltp": 1246.0, "dayChangePerc": 0.1607, "close": 1244.0})

    quote = fetch_groww_quote("RELIANCE.NS", transport=httpx.MockTransport(_handler))
    assert quote is not None
    assert quote["price"] == pytest.approx(1246.0)
    assert quote["change24h"] == pytest.approx(0.1607)
    assert fetch_groww_quote("TCS.BO") is None
