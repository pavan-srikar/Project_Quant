"""Offline tests for the Sina FX fallback source (quotes + bars)."""

from __future__ import annotations

from datetime import UTC, datetime

import httpx
import pytest

from quant_engine.data.sina_fx import (
    fetch_sina_fx_bars,
    fetch_sina_fx_quote,
    parse_sina_fx_quotes,
    sina_fx_code,
)


def _quote_line(
    code: str = "fx_seurusd",
    prev: str = "1.0800",
    last: str = "1.0860",
    pct: str = "",
) -> str:
    fields = ["2026-12-19 10:00:00", "0", "0", prev, "0", "0", "0", "0", last, "name", pct]
    fields += ["0"] * 7
    return f'var hq_str_{code}="{",".join(fields)}";'


def test_sina_fx_code_mapping() -> None:
    assert sina_fx_code("EURUSD=X") == "eurusd"
    assert sina_fx_code("eurusd") == "eurusd"
    assert sina_fx_code("USDINR=X") == "usdinr"
    assert sina_fx_code("RELIANCE.NS") is None
    assert sina_fx_code("BTCUSDT") is None


def test_parse_sina_fx_quotes() -> None:
    text = "\n".join(
        [
            _quote_line(),
            _quote_line("fx_susdinr", prev="83.00", last="83.50", pct="-0.42"),
            'var hq_str_fx_shk="too,short";',
        ]
    )
    quotes = parse_sina_fx_quotes(text)
    assert set(quotes) == {"fx_seurusd", "fx_susdinr"}
    assert quotes["fx_seurusd"]["price"] == pytest.approx(1.086)
    assert quotes["fx_seurusd"]["change24h"] == pytest.approx((1.086 - 1.08) / 1.08 * 100, abs=1e-3)
    assert quotes["fx_susdinr"]["price"] == pytest.approx(83.5)
    # an explicit pct field (live Sina layout) wins over the prev-close math
    assert quotes["fx_susdinr"]["change24h"] == pytest.approx(-0.42)


def test_fetch_minutes_jsonp_and_beijing_timestamp() -> None:
    body = (
        "/* passed */ var _x=(["
        '{"d":"2026-12-19 15:00:00","o":"1.08","h":"1.09","l":"1.07","c":"1.085"},'
        '{"d":"2026-12-19 15:15:00","o":"1.085","h":"1.088","l":"1.082","c":"1.086"}'
        "]);"
    )

    def _handler(req: httpx.Request) -> httpx.Response:
        assert req.url.params["symbol"] == "fx_seurusd"
        assert req.url.params["scale"] == "15"
        return httpx.Response(200, text=body)

    df = fetch_sina_fx_bars("EURUSD=X", interval="15m", transport=httpx.MockTransport(_handler))
    assert df.height == 2
    first_ts = df.item(0, "ts")
    assert isinstance(first_ts, datetime)
    assert first_ts.astimezone(UTC) == datetime(2026, 12, 19, 6, 45, tzinfo=UTC)
    assert df.item(0, "high") == pytest.approx(1.09)
    assert df.item(0, "low") == pytest.approx(1.07)
    assert df.item(0, "volume") == 0.0


def test_fetch_days_dayline_format_and_filter() -> None:
    body = 'var _x=("2026-12-18,1.08,1.07,1.09,1.085,|2026-12-19,1.085,1.08,1.10,1.095,");'

    def _handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=body)

    tr = httpx.MockTransport(_handler)
    df = fetch_sina_fx_bars("EURUSD=X", interval="1d", transport=tr)
    assert df.height == 2
    assert df.item(0, "ts") == datetime(2026, 12, 18, tzinfo=UTC)
    # day lines are date,open,low,high,close
    assert df.item(0, "open") == pytest.approx(1.08)
    assert df.item(0, "low") == pytest.approx(1.07)
    assert df.item(0, "high") == pytest.approx(1.09)
    assert df.item(0, "close") == pytest.approx(1.085)

    start_ms = int(datetime(2026, 12, 19, tzinfo=UTC).timestamp() * 1000)
    filtered = fetch_sina_fx_bars("EURUSD=X", interval="1d", start_ms=start_ms, transport=tr)
    assert filtered.height == 1
    assert filtered.item(0, "close") == pytest.approx(1.095)


def test_unsupported_interval_and_symbol_do_not_hit_network() -> None:
    def _boom(_req: httpx.Request) -> httpx.Response:
        raise AssertionError("network must not be called")

    tr = httpx.MockTransport(_boom)
    assert fetch_sina_fx_bars("EURUSD=X", interval="1m", transport=tr).is_empty()
    assert fetch_sina_fx_bars("RELIANCE.NS", interval="1d", transport=tr).is_empty()


def test_fetch_sina_fx_quote_decodes_gbk() -> None:
    def _handler(req: httpx.Request) -> httpx.Response:
        assert "fx_seurusd" in req.url.path
        return httpx.Response(200, content=_quote_line().encode("gbk"))

    quote = fetch_sina_fx_quote("EURUSD=X", transport=httpx.MockTransport(_handler))
    assert quote is not None
    assert quote["price"] == pytest.approx(1.086)
    assert fetch_sina_fx_quote("RELIANCE.NS") is None
