"""Offline tests for the NSE India fallback source (quotes + bars)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest

from quant_engine.data.nse_india import (
    fetch_nse_bars,
    fetch_nse_quote,
    nse_symbol,
    reset_nse_cookies,
)

_BASE_MS = 1_766_000_100_000  # 5-minute-aligned epoch ms


def test_nse_symbol_mapping() -> None:
    assert nse_symbol("RELIANCE.NS") == "RELIANCE"
    assert nse_symbol("tcs.ns") == "TCS"
    assert nse_symbol("TCS.BO") is None
    assert nse_symbol("AAPL") is None


def test_fetch_nse_quote() -> None:
    reset_nse_cookies()

    def _handler(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/api/quote-equity"
        assert req.url.params["symbol"] == "RELIANCE"
        return httpx.Response(
            200,
            json={
                "priceInfo": {
                    "lastPrice": 2915.5,
                    "previousClose": 2900.0,
                    "pChange": 0.53,
                }
            },
        )

    quote = fetch_nse_quote("RELIANCE.NS", transport=httpx.MockTransport(_handler))
    assert quote is not None
    assert quote["price"] == pytest.approx(2915.5)
    assert quote["change24h"] == pytest.approx(0.53)


def test_quote_refreshes_cookie_after_403() -> None:
    reset_nse_cookies()
    calls: list[str] = []

    def _handler(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        if req.url.path == "/":
            return httpx.Response(
                200, text="<html>home</html>", headers={"set-cookie": "nseappid=abc; Path=/"}
            )
        assert req.url.path == "/api/quote-equity"
        if not req.headers.get("cookie", "").count("nseappid=abc"):
            return httpx.Response(403, json={"error": "forbidden"})
        return httpx.Response(
            200, json={"priceInfo": {"lastPrice": 100.0, "previousClose": 90.0, "pChange": 11.11}}
        )

    quote = fetch_nse_quote("TCS.NS", transport=httpx.MockTransport(_handler))
    assert quote is not None
    assert calls == ["/api/quote-equity", "/", "/api/quote-equity"]
    reset_nse_cookies()


def test_fetch_nse_intraday_bars_and_resample() -> None:
    reset_nse_cookies()
    points = [
        [_BASE_MS, 100.0],
        [_BASE_MS + 60_000, 101.0],
        [_BASE_MS + 60_001, 102.0],
    ]

    def _handler(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/api/chart-databyindex"
        assert req.url.params["index"] == "RELIANCE"
        return httpx.Response(200, json={"grapthData": points})

    tr = httpx.MockTransport(_handler)
    df = fetch_nse_bars("RELIANCE.NS", interval="1m", transport=tr)
    assert df.height == 2
    assert df.item(0, "open") == pytest.approx(100.0)
    assert df.item(1, "open") == pytest.approx(101.0)
    assert df.item(1, "high") == pytest.approx(102.0)
    assert df.item(1, "low") == pytest.approx(101.0)
    assert df.item(1, "close") == pytest.approx(102.0)
    assert df.item(1, "ts") == datetime.fromtimestamp((_BASE_MS + 60_000) / 1000.0, tz=UTC)

    resampled = fetch_nse_bars("RELIANCE.NS", interval="5m", transport=tr)
    assert resampled.height == 1
    assert resampled.item(0, "high") == pytest.approx(102.0)


def test_fetch_nse_daily_history() -> None:
    reset_nse_cookies()

    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/":
            return httpx.Response(200, text="ok")
        assert req.url.path == "/api/historical/cm/equity"
        assert req.url.params["symbol"] == "RELIANCE"
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "CH_TIMESTAMP": "2026-12-18",
                        "CH_OPENING_PRICE": "2890.0",
                        "CH_TRADE_HIGH_PRICE": "2925.0",
                        "CH_TRADE_LOW_PRICE": "2880.0",
                        "CH_CLOSING_PRICE": "2910.0",
                        "CH_TOT_TRADED_QTY": "1000000",
                    },
                    {
                        "CH_TIMESTAMP": "2026-12-19",
                        "CH_OPENING_PRICE": 2910,
                        "CH_TRADE_HIGH_PRICE": 2930,
                        "CH_TRADE_LOW_PRICE": 2905,
                        "CH_CLOSING_PRICE": 2920,
                        "CH_TOT_TRADED_QTY": 900000,
                    },
                ]
            },
        )

    end_ms = int(datetime.now(tz=UTC).timestamp() * 1000)
    start_ms = int((datetime.now(tz=UTC) - timedelta(days=10)).timestamp() * 1000)
    df = fetch_nse_bars(
        "RELIANCE.NS",
        interval="1d",
        start_ms=start_ms,
        end_ms=end_ms,
        transport=httpx.MockTransport(_handler),
    )
    assert df.height == 2
    assert df.item(0, "open") == pytest.approx(2890.0)
    assert df.item(0, "close") == pytest.approx(2910.0)
    assert df.item(1, "open") == pytest.approx(2910.0)
    assert df.item(1, "close") == pytest.approx(2920.0)
    assert df.item(1, "volume") == pytest.approx(900000.0)

    # start_ms narrows the daily window
    dec19_ms = int(datetime(2026, 12, 19, tzinfo=UTC).timestamp() * 1000)
    narrowed = fetch_nse_bars(
        "RELIANCE.NS",
        interval="1d",
        start_ms=dec19_ms,
        end_ms=dec19_ms + 86_400_000,
        transport=httpx.MockTransport(_handler),
    )
    assert narrowed.height == 1
    assert narrowed.item(0, "close") == pytest.approx(2920.0)
