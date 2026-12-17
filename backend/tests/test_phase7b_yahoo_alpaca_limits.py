"""Offline tests for Phase 7b: Yahoo FX/India/Stocks, MT5->Yahoo FX priority, delayed SIP & 429."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from api.config import AppConfig
from api.multi_asset_helpers import infer_non_binance_route
from brokers.credentials import store_broker_credential
from quant_engine.data.alpaca_data import fetch_alpaca_bars
from quant_engine.data.calendars import get_symbol_session_metadata
from quant_engine.data.contracts import VENUE_ALPACA_STOCKS, RateLimitExceededError
from quant_engine.data.resampler import resample_candles
from quant_engine.data.yahoo_auth import append_crumb
from quant_engine.data.yahoo_data import fetch_yahoo_bars, yahoo_search


def test_yahoo_search_cleanup_depth_cap_and_429() -> None:
    """Yahoo search parses India/US/FX, cleans 0-vol & FX bars, notes depth & catches 429."""
    now_sec = int(datetime.now(tz=UTC).timestamp())
    t1 = now_sec - 86400 * 3
    t2 = now_sec - 86400 * 2

    def _handler(req: httpx.Request) -> httpx.Response:
        if "/v1/finance/search" in req.url.path:
            return httpx.Response(
                200,
                json={
                    "quotes": [
                        {
                            "symbol": "RELIANCE.NS",
                            "shortname": "Reliance Industries",
                            "exchDisp": "NSE",
                            "quoteType": "EQUITY",
                        },
                        {
                            "symbol": "EURUSD=X",
                            "shortname": "EUR/USD",
                            "exchDisp": "CCY",
                            "quoteType": "CURRENCY",
                        },
                    ]
                },
            )
        if "RATELIMIT" in req.url.path:
            return httpx.Response(429, headers={"Retry-After": "95"})
        if "EURUSD=X" in req.url.path:
            # Daily FX with close == open -> fixed to next open
            return httpx.Response(
                200,
                json={
                    "chart": {
                        "result": [
                            {
                                "meta": {
                                    "symbol": "EURUSD=X",
                                    "instrumentType": "CURRENCY",
                                    "exchangeName": "CCY",
                                    "exchangeTimezoneName": "Europe/London",
                                    "exchangeDataDelayedBy": 0,
                                },
                                "timestamp": [t1, t2],
                                "indicators": {
                                    "quote": [
                                        {
                                            "open": [1.0800, 1.0850],
                                            "high": [1.0840, 1.0890],
                                            "low": [1.0790, 1.0820],
                                            "close": [1.0800, 1.0850],
                                            "volume": [0, 0],
                                        }
                                    ]
                                },
                            }
                        ]
                    }
                },
            )
        return httpx.Response(
            200,
            json={
                "chart": {
                    "result": [
                        {
                            "meta": {
                                "symbol": "RELIANCE.NS",
                                "instrumentType": "EQUITY",
                                "exchangeName": "NSI",
                                "exchangeTimezoneName": "Asia/Kolkata",
                                "exchangeDataDelayedBy": 15,
                            },
                            "timestamp": [now_sec - 3600, now_sec - 1800],
                            "indicators": {
                                "quote": [
                                    {
                                        "open": [2900.0, 2915.0],
                                        "high": [2920.0, 2915.0],
                                        "low": [2895.0, 2915.0],
                                        "close": [2910.0, 2915.0],
                                        "volume": [10000, 0],  # zero-vol official close folded
                                    }
                                ]
                            },
                        }
                    ]
                }
            },
        )

    tr = httpx.MockTransport(_handler)
    items = yahoo_search("RELIANCE", transport=tr)
    assert [i["symbol"] for i in items] == ["RELIANCE.NS", "EURUSD=X"]
    assert items[0]["assetClass"] == "equities"
    assert items[1]["assetClass"] == "forex"

    fx = fetch_yahoo_bars("EURUSD=X", interval="1d", transport=tr)
    assert fx.asset_class == "forex"
    assert fx.df["close"].to_list()[0] == pytest.approx(1.0850)

    old_start = int((datetime.now(tz=UTC) - timedelta(days=90)).timestamp() * 1000)
    nse = fetch_yahoo_bars("RELIANCE.NS", interval="1m", start_ms=old_start, transport=tr)
    assert nse.df.height == 1  # zero-volume close folded cleanly
    assert nse.df["close"].to_list()[0] == pytest.approx(2915.0)
    assert nse.delayed_minutes == 15
    assert nse.depth_note is not None and "Yahoo Finance 1m history" in nse.depth_note

    with pytest.raises(RateLimitExceededError) as exc_info:
        fetch_yahoo_bars("RATELIMIT.NS", interval="1d", transport=tr)
    assert exc_info.value.retry_after_sec == 95


def test_alpaca_delayed_sip_and_rate_limit() -> None:
    """Free-tier Alpaca SIP clamps end to now-16m and parses X-RateLimit-Reset 429 headers."""
    seen_ends: list[str] = []

    def _alp_handler(req: httpx.Request) -> httpx.Response:
        if "429" in req.url.path:
            reset_epoch = int(datetime.now(tz=UTC).timestamp()) + 125
            return httpx.Response(429, headers={"X-RateLimit-Reset": str(reset_epoch)})
        seen_ends.append(str(req.url.params.get("end")))
        assert req.url.params.get("feed") == "sip"
        return httpx.Response(
            200,
            json={
                "bars": [
                    {
                        "t": "2025-02-01T15:00:00Z",
                        "o": 150.0,
                        "h": 152.0,
                        "l": 149.0,
                        "c": 151.0,
                        "v": 9000,
                    }
                ],
                "next_page_token": None,
            },
        )

    now = datetime.now(tz=UTC)
    df = fetch_alpaca_bars(
        "NVDA",
        start_ts=now - timedelta(days=10),
        end_ts=now,
        interval="1d",
        feed="sip",
        allow_delayed_sip=True,
        api_key="PKTEST",
        api_secret="SECTEST",
        transport=httpx.MockTransport(_alp_handler),
    )
    assert df.height == 1
    assert len(seen_ends) == 1
    parsed_end = datetime.fromisoformat(seen_ends[0])
    assert (now - parsed_end) >= timedelta(minutes=15, seconds=50)

    with pytest.raises(RateLimitExceededError) as exc:
        fetch_alpaca_bars(
            "TEST429",
            start_ts=now - timedelta(days=5),
            end_ts=now - timedelta(days=1),
            feed="iex",
            api_key="PKTEST",
            api_secret="SECTEST",
            transport=httpx.MockTransport(_alp_handler),
        )
    assert exc.value.provider == "alpaca"
    assert 120 <= exc.value.retry_after_sec <= 126


def test_fx_mt5_first_yahoo_fallback_and_stored_alpaca_routes(
    pg_env: tuple[Any, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify MT5 -> Yahoo FX priority, stored Postgres Alpaca key, & 429 HTTP JSON payload."""
    session_factory, tmp_path = pg_env
    monkeypatch.setenv("QUANT_MASTER_KEY", "phase7b-test-master-key")
    monkeypatch.delenv("APCA_API_KEY_ID", raising=False)
    monkeypatch.delenv("APCA_API_SECRET_KEY", raising=False)

    with session_factory() as s:
        store_broker_credential(
            s,
            venue=VENUE_ALPACA_STOCKS,
            label="Saved Free Alpaca",
            api_key="PKSTORED1234",
            api_secret="SECSTORED5678",
        )

    t_fx = int(datetime(2025, 2, 3, tzinfo=UTC).timestamp())

    def _yahoo_tr(req: httpx.Request) -> httpx.Response:
        if "/v1/finance/search" in req.url.path:
            return httpx.Response(
                200,
                json={
                    "quotes": [
                        {
                            "symbol": "TCS.NS",
                            "shortname": "Tata Consultancy Services",
                            "exchDisp": "NSE",
                            "quoteType": "EQUITY",
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json={
                "chart": {
                    "result": [
                        {
                            "meta": {
                                "symbol": "EURUSD=X",
                                "instrumentType": "CURRENCY",
                                "exchangeName": "CCY",
                                "exchangeTimezoneName": "UTC",
                                "exchangeDataDelayedBy": 0,
                            },
                            "timestamp": [t_fx, t_fx + 86400],
                            "indicators": {
                                "quote": [
                                    {
                                        "open": [1.04, 1.05],
                                        "high": [1.05, 1.06],
                                        "low": [1.03, 1.04],
                                        "close": [1.045, 1.055],
                                        "volume": [0, 0],
                                    }
                                ]
                            },
                        }
                    ]
                }
            },
        )

    def _alp_tr(req: httpx.Request) -> httpx.Response:
        assert req.headers.get("apca-api-key-id") == "PKSTORED1234"
        if "AAPL429" in req.url.path:
            return httpx.Response(429, headers={"Retry-After": "42"})
        assert req.url.params.get("feed") == "sip"
        return httpx.Response(
            200,
            json={
                "bars": [
                    {
                        "t": "2025-02-03T05:00:00Z",
                        "o": 230.0,
                        "h": 235.0,
                        "l": 229.0,
                        "c": 234.0,
                        "v": 10000,
                    }
                ]
            },
        )

    db_url = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"
    app = create_app(AppConfig(database_url=db_url, data_dir=tmp_path, enable_upstream_rest=True))
    app.state.yahoo_transport = httpx.MockTransport(_yahoo_tr)
    app.state.alpaca_transport = httpx.MockTransport(_alp_tr)

    with TestClient(app) as client:
        # 1. FX with no MT5 connected falls back cleanly to Yahoo FX
        fx_res = client.get("/api/market/candles?symbol=EURUSD&interval=1d").json()
        assert fx_res["metadata"]["provider"] == "yahoo"
        assert fx_res["metadata"]["feedLabel"] == "Yahoo FX (MT5 fallback)"
        assert len(fx_res["candles"]) == 2

        # 2. Register AAPL -> routes to Alpaca using saved Postgres key & honors SIP toggle
        reg = client.post(
            "/api/instruments/register",
            json={"symbol": "AAPL", "market": "equities", "venue": "alpaca_stocks"},
        )
        assert reg.status_code == 200
        sip_bars = client.get("/api/market/candles?symbol=AAPL&interval=1d&alpaca_feed=sip").json()
        assert sip_bars["metadata"]["provider"] == "alpaca_stocks"
        assert sip_bars["metadata"]["delayedMinutes"] == 15
        assert sip_bars["candles"][0]["close"] == pytest.approx(234.0)

        # 3. Multi-asset search returns Indian .NS stock cleanly
        sr = client.get("/api/multi-asset/search?q=TCS").json()
        assert sr["results"][0]["symbol"] == "TCS.NS"
        assert sr["results"][0]["venue"] == "yahoo"

        # 4. Rate limit surfaces structured 429 JSON
        client.post(
            "/api/instruments/register",
            json={"symbol": "AAPL429", "market": "equities", "venue": "alpaca_stocks"},
        )
        rl = client.get("/api/market/candles?symbol=AAPL429&interval=1d&alpaca_feed=iex")
        assert rl.status_code == 429
        detail = rl.json()["detail"]
        assert detail["error"] == "rate_limit"
        assert detail["retry_after_sec"] == 42

    assert json.loads(json.dumps({"ok": True})) == {"ok": True}


def test_yahoo_crumb_helper_and_crypto_exclusion() -> None:
    """Verify crumb query attachment and that Yahoo search excludes CRYPTOCURRENCY items."""
    assert (
        append_crumb("/v1/finance/search?q=tata&quotesCount=20", "abc/123")
        == "/v1/finance/search?q=tata&quotesCount=20&crumb=abc%2F123"
    )
    assert append_crumb("/v1/finance/search?q=tata", "") == "/v1/finance/search?q=tata"

    def _tr(req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "quotes": [
                    {
                        "symbol": "BTC-USD",
                        "shortname": "Bitcoin USD",
                        "exchDisp": "CCC",
                        "quoteType": "CRYPTOCURRENCY",
                    },
                    {
                        "symbol": "TATAMOTORS.NS",
                        "shortname": "Tata Motors Ltd",
                        "exchDisp": "NSE",
                        "quoteType": "EQUITY",
                    },
                ]
            },
        )

    items = yahoo_search("tata", transport=httpx.MockTransport(_tr))
    assert [i["symbol"] for i in items] == ["TATAMOTORS.NS"]


def test_yahoo_old_intraday_cutoff_and_multi_asset_quotes(tmp_path: Any) -> None:
    """Windows older than Yahoo intraday retention return empty cleanly; /quotes seeds ticks."""
    called = 0

    def _tr_should_not_run(req: httpx.Request) -> httpx.Response:
        nonlocal called
        called += 1
        return httpx.Response(422)

    old_end_ms = int((datetime.now(tz=UTC) - timedelta(days=740)).timestamp() * 1000)
    res_old = fetch_yahoo_bars(
        "TATACOMM.NS",
        interval="4h",
        start_ms=old_end_ms - 86400_000 * 30,
        end_ms=old_end_ms,
        transport=httpx.MockTransport(_tr_should_not_run),
    )
    assert res_old.df.is_empty()
    assert res_old.depth_note is not None
    assert called == 0

    # Yahoo 422 on boundary range degrades cleanly to empty instead of HTTP 500
    recent_end_ms = int((datetime.now(tz=UTC) - timedelta(days=1)).timestamp() * 1000)
    res_422 = fetch_yahoo_bars(
        "TATACOMM.NS",
        interval="4h",
        start_ms=recent_end_ms - 86400_000 * 30,
        end_ms=recent_end_ms,
        transport=httpx.MockTransport(_tr_should_not_run),
    )
    assert res_422.df.is_empty()

    # /api/multi-asset/quotes returns price + change24h and seeds ws_hub tick
    now_sec = int(datetime.now(tz=UTC).timestamp())

    def _tr_quote(req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "chart": {
                    "result": [
                        {
                            "meta": {
                                "symbol": "TATACOMM.NS",
                                "instrumentType": "EQUITY",
                                "exchangeName": "NSI",
                                "exchangeTimezoneName": "Asia/Kolkata",
                                "regularMarketPrice": 1810.0,
                            },
                            "timestamp": [now_sec - 86400 * 2, now_sec - 3600],
                            "indicators": {
                                "quote": [
                                    {
                                        "open": [1800.0, 1805.0],
                                        "high": [1805.0, 1815.0],
                                        "low": [1795.0, 1800.0],
                                        "close": [1800.0, 1810.0],
                                        "volume": [1000, 1200],
                                    }
                                ]
                            },
                        }
                    ]
                }
            },
        )

    db_url = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"
    app = create_app(
        AppConfig(
            database_url=db_url,
            data_dir=tmp_path,
            enable_upstream_rest=True,
        )
    )
    app.state.yahoo_transport = httpx.MockTransport(_tr_quote)
    with TestClient(app) as client:
        qr = client.get("/api/multi-asset/quotes?symbols=TATACOMM.NS")
        assert qr.status_code == 200
        q = qr.json()["quotes"]["TATACOMM.NS"]
        assert q["price"] == 1810.0
        assert q["change24h"] > 0
        tk = client.get("/api/market-data/ticks/TATACOMM.NS")
        assert tk.status_code == 200
        assert tk.json()["bid"] == 1810.0


def test_session_aligned_resampling_and_unregistered_us_stock_routing() -> None:
    """Verify NSE/NYSE/Forex 4h session alignment, delayed NSE metadata, and AAPL routing."""
    import polars as pl

    # NSE 09:15 IST (03:45 UTC) & 13:15 IST (07:45 UTC)
    df_nse = pl.DataFrame(
        {
            "ts": [
                datetime(2026, 12, 17, 3, 45, tzinfo=UTC),
                datetime(2026, 12, 17, 4, 45, tzinfo=UTC),
                datetime(2026, 12, 17, 7, 45, tzinfo=UTC),
            ],
            "open": [100.0, 102.0, 105.0],
            "high": [103.0, 104.0, 108.0],
            "low": [99.0, 101.0, 104.0],
            "close": [102.0, 103.0, 107.0],
            "volume": [10.0, 10.0, 10.0],
            "quote_volume": [1000.0, 1000.0, 1000.0],
            "trade_count": [1, 1, 1],
        }
    ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
    out_nse = resample_candles(df_nse, "4h", exchange_profile="nse")
    assert out_nse["ts"].to_list() == [
        datetime(2026, 12, 17, 3, 45, tzinfo=UTC),
        datetime(2026, 12, 17, 7, 45, tzinfo=UTC),
    ]

    # FX 17:00 ET rollover across EST and EDT
    df_fx = pl.DataFrame(
        {
            "ts": [
                datetime(2026, 1, 15, 22, 0, tzinfo=UTC),
                datetime(2026, 7, 15, 21, 0, tzinfo=UTC),
            ],
            "open": [1.08, 1.09],
            "high": [1.085, 1.095],
            "low": [1.075, 1.085],
            "close": [1.082, 1.092],
            "volume": [0.0, 0.0],
            "quote_volume": [0.0, 0.0],
            "trade_count": [0, 0],
        }
    ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
    out_fx = resample_candles(df_fx, "4h", exchange_profile="forex")
    assert out_fx["ts"].to_list() == [
        datetime(2026, 1, 15, 22, 0, tzinfo=UTC),
        datetime(2026, 7, 15, 21, 0, tzinfo=UTC),
    ]

    # Delayed NSE session metadata at 15:38 IST (delayed 15m = 15:23 IST -> open!)
    meta = get_symbol_session_metadata(
        "TATACOMM.NS",
        asset_class="equities",
        venue="yahoo",
        delayed_minutes=15,
        has_live_stream=False,
        now=datetime(2026, 12, 17, 10, 8, 43, tzinfo=UTC),
    )
    assert meta["exchange"] == "nse"
    assert meta["marketOpen"] is True
    assert meta["realMarketOpen"] is False

    # Unregistered US equity routes to alpaca_stocks/yahoo fallback instead of binance_spot
    route = infer_non_binance_route("AAPL", None)
    assert route == (VENUE_ALPACA_STOCKS, "AAPL", "equities")
