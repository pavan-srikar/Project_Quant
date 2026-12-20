"""Offline tests for Yahoo 429 failover to Sina FX / NSE India backups."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest

from api.yahoo_failover import (
    clear_yahoo_cooldown,
    fetch_quote_with_backup,
    fetch_yahoo_bars_with_backup,
    yahoo_cooldown_remaining,
)
from quant_engine.data.contracts import RateLimitExceededError
from quant_engine.data.nse_india import reset_nse_cookies

_FX_DAY_BODY = 'var _x=("2026-12-18,1.08,1.07,1.09,1.085,");'


def _fx_quote_line() -> bytes:
    fields = [
        "05:59:32",
        "1.0665",
        "1.0667",
        "1.0800",
        "83",
        "1.0719",
        "1.0745",
        "1.0662",
        "1.0860",
    ]
    fields += ["name", "", "0", "0", "", "0", "0", "", "2026-12-19"]
    return f'var hq_str_fx_seurusd="{",".join(fields)}";'.encode()


@pytest.fixture(autouse=True)
def _reset_state() -> None:
    clear_yahoo_cooldown()
    reset_nse_cookies()


def test_fx_bars_failover_marks_cooldown_and_skips_yahoo() -> None:
    yahoo_calls: list[str] = []

    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            yahoo_calls.append(req.url.path)
            return httpx.Response(429, headers={"Retry-After": "30"})
        if "sina" in req.url.host:
            return httpx.Response(200, text=_FX_DAY_BODY)
        return httpx.Response(404)

    tr = httpx.MockTransport(_handler)
    res = fetch_yahoo_bars_with_backup(
        "EURUSD=X", interval="1d", start_ms=None, end_ms=None, transport=tr
    )
    assert res.source == "sina_fx"
    assert res.exchange == "SINA_FX"
    assert res.df.height == 1
    assert res.df.item(0, "close") == pytest.approx(1.085)
    assert len(yahoo_calls) == 1
    assert yahoo_cooldown_remaining() > 0

    # Inside the cooldown Yahoo is skipped entirely and the backup serves directly.
    res2 = fetch_yahoo_bars_with_backup(
        "EURUSD=X", interval="1d", start_ms=None, end_ms=None, transport=tr
    )
    assert res2.source == "sina_fx"
    assert len(yahoo_calls) == 1


def test_failover_raises_original_429_when_backup_fails() -> None:
    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "25"})
        return httpx.Response(500, text="backup down")

    with pytest.raises(RateLimitExceededError) as exc_info:
        fetch_yahoo_bars_with_backup(
            "EURUSD=X",
            interval="1d",
            start_ms=None,
            end_ms=None,
            transport=httpx.MockTransport(_handler),
        )
    assert exc_info.value.retry_after_sec == 25
    assert yahoo_cooldown_remaining() > 0


def test_no_backup_symbol_still_raises_429() -> None:
    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "15"})
        raise AssertionError(f"unexpected request: {req.url}")

    with pytest.raises(RateLimitExceededError):
        fetch_yahoo_bars_with_backup(
            "^NSEI",
            interval="1d",
            start_ms=None,
            end_ms=None,
            transport=httpx.MockTransport(_handler),
        )


def test_ns_bars_failover_to_nse_history() -> None:
    now = datetime.now(tz=UTC)

    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "20"})
        if req.url.path == "/api/historical/cm/equity":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "CH_TIMESTAMP": (now - timedelta(days=1)).strftime("%Y-%m-%d"),
                            "CH_OPENING_PRICE": "2890.0",
                            "CH_TRADE_HIGH_PRICE": "2925.0",
                            "CH_TRADE_LOW_PRICE": "2880.0",
                            "CH_CLOSING_PRICE": "2910.0",
                            "CH_TOT_TRADED_QTY": "1000000",
                        }
                    ]
                },
            )
        return httpx.Response(200, text="ok")

    start_ms = int((now - timedelta(days=5)).timestamp() * 1000)
    end_ms = int(now.timestamp() * 1000)
    res = fetch_yahoo_bars_with_backup(
        "RELIANCE.NS",
        interval="1d",
        start_ms=start_ms,
        end_ms=end_ms,
        transport=httpx.MockTransport(_handler),
    )
    assert res.source == "nse"
    assert res.exchange == "NSE"
    assert res.df.height == 1
    assert res.df.item(0, "close") == pytest.approx(2910.0)


def test_ns_bars_failover_falls_back_to_bhavcopy_when_nse_blocked() -> None:
    now = datetime(2026, 12, 18, 12, tzinfo=UTC)

    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "20"})
        if req.url.host == "nsearchives.nseindia.com":
            day = (now - timedelta(days=1)).strftime("%d%m%Y")
            if day in req.url.path:
                return httpx.Response(
                    200,
                    text=(
                        "SYMBOL,SERIES,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,CLOSE_PRICE,"
                        "TTL_TRD_QNTY,TURNOVER_LACS\n"
                        "RELIANCE,EQ,2900,2930,2895,2915,1200000,600\n"
                    ),
                )
            return httpx.Response(404)
        return httpx.Response(503, text="blocked")

    start_ms = int((now - timedelta(days=3)).timestamp() * 1000)
    end_ms = int(now.timestamp() * 1000)
    res = fetch_yahoo_bars_with_backup(
        "RELIANCE.NS",
        interval="1d",
        start_ms=start_ms,
        end_ms=end_ms,
        transport=httpx.MockTransport(_handler),
    )
    assert res.source == "nse_bhavcopy"
    assert res.exchange == "NSE"
    assert res.df.height >= 1
    assert res.df.tail(1).item(0, "close") == pytest.approx(2915.0)


def test_quote_failover_fx_and_india() -> None:
    now_ms = int(datetime.now(tz=UTC).timestamp() * 1000)

    def _fx_handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "30"})
        if "sina" in req.url.host:
            return httpx.Response(200, content=_fx_quote_line())
        return httpx.Response(404)

    q = fetch_quote_with_backup("EURUSD=X", now_ms, httpx.MockTransport(_fx_handler))
    assert q is not None
    assert q["price"] == pytest.approx(1.086)
    assert q["change24h"] == pytest.approx((1.086 - 1.08) / 1.08 * 100, abs=1e-2)
    assert yahoo_cooldown_remaining() > 0

    clear_yahoo_cooldown()

    def _nse_handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "30"})
        if req.url.path == "/api/quote-equity":
            return httpx.Response(
                200,
                json={"priceInfo": {"lastPrice": 2915.5, "previousClose": 2900.0, "pChange": 0.53}},
            )
        return httpx.Response(200, text="ok")

    q2 = fetch_quote_with_backup("RELIANCE.NS", now_ms, httpx.MockTransport(_nse_handler))
    assert q2 is not None
    assert q2["price"] == pytest.approx(2915.5)

    clear_yahoo_cooldown()

    def _groww_handler(req: httpx.Request) -> httpx.Response:
        if req.url.host.endswith("yahoo.com"):
            return httpx.Response(429, headers={"Retry-After": "30"})
        if req.url.host == "groww.in":
            return httpx.Response(200, json={"ltp": 1246.0, "dayChangePerc": 0.16})
        return httpx.Response(503, text="blocked")

    q3 = fetch_quote_with_backup("RELIANCE.NS", now_ms, httpx.MockTransport(_groww_handler))
    assert q3 is not None
    assert q3["price"] == pytest.approx(1246.0)
    assert q3["change24h"] == pytest.approx(0.16)
