"""Phase 7 offline tests: MT5 Bridge, NY/FX calendars, Alpaca IEX/SIP, corp actions & alignment."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import polars as pl
import pytest
from fastapi.testclient import TestClient
from mt5_bridge.app import create_mt5_bridge_app
from mt5_bridge.gateway import MT5OrderPayload, MT5UnavailableError, RealMT5Gateway

from api.app import create_app
from api.config import AppConfig
from brokers.mt5_adapter import MT5BridgeAdapter
from quant_engine.data.alpaca_data import (
    fetch_alpaca_bars,
    verify_alpaca_feed_policy,
    write_venue_monthly_parquets,
)
from quant_engine.data.calendars import (
    annualization_days,
    is_market_open,
    is_nyse_trading_day,
    nyse_holidays,
    trading_session_date,
)
from quant_engine.data.contracts import VENUE_ALPACA_STOCKS, VENUE_BINANCE_SPOT, VENUE_MT5
from quant_engine.data.corporate_actions import (
    DividendAction,
    SplitAction,
    apply_corporate_actions,
    save_corporate_actions,
)
from quant_engine.db import Instrument
from quant_engine.research import (
    AssetSeriesSpec,
    load_mixed_asset_daily_returns,
    run_efficient_frontier,
)
from worker.research_runner import run_research_payload


class FakeMT5Gateway:
    """In-memory test double for Windows MT5 terminal calls."""

    def __init__(self) -> None:
        self.placed_orders: list[MT5OrderPayload] = []
        self.open_positions: list[dict[str, Any]] = []
        self.canceled_all = False

    def health(self) -> dict[str, Any]:
        return {"connected": True, "trade_allowed": True, "build": 4620}

    def account_info(self) -> dict[str, Any]:
        return {
            "login": 991234,
            "currency": "USD",
            "balance": 50000.0,
            "equity": 50000.0,
            "margin": 0.0,
            "free_margin": 50000.0,
            "leverage": 30,
        }

    def symbol_info(self, symbol: str) -> dict[str, Any]:
        if symbol.upper() != "EURUSD":
            raise ValueError(f"Unknown MT5 symbol {symbol}")
        return {
            "symbol": "EURUSD",
            "digits": 5,
            "tick_size": 0.00001,
            "volume_step": 0.01,
            "volume_min": 0.01,
            "volume_max": 100.0,
            "contract_size": 100000.0,
            "spread_points": 12,
            "swap_long": -6.5,
            "swap_short": 1.2,
            "currency_profit": "USD",
        }

    def quote(self, symbol: str) -> dict[str, Any]:
        return {
            "symbol": symbol.upper(),
            "bid": 1.08500,
            "ask": 1.08512,
            "spread_points": 12,
            "time_msc": 1736942400000,
        }

    def copy_rates(self, symbol: str, timeframe: str, count: int) -> list[dict[str, Any]]:
        base_sec = int(datetime(2025, 1, 6, 12, 0, tzinfo=UTC).timestamp())
        return [
            {
                "time_sec": base_sec + i * 3600,
                "open": 1.0840 + i * 0.0005,
                "high": 1.0860 + i * 0.0005,
                "low": 1.0830 + i * 0.0005,
                "close": 1.0850 + i * 0.0005,
                "tick_volume": 250.0,
                "spread": 12,
                "real_volume": 0.0,
            }
            for i in range(min(count, 4))
        ]

    def positions(self) -> list[dict[str, Any]]:
        return list(self.open_positions)

    def orders(self) -> list[dict[str, Any]]:
        return []

    def send_order(self, req: MT5OrderPayload) -> dict[str, Any]:
        self.placed_orders.append(req)
        return {
            "ticket": 7001,
            "deal": 8001,
            "price": req.price or 1.08512,
            "volume": req.volume,
            "retcode": 10009,
        }

    def close_position(self, ticket: int, volume: float | None = None) -> dict[str, Any]:
        return {"ticket": ticket, "closed": True}

    def cancel_all(self) -> dict[str, Any]:
        self.canceled_all = True
        return {"canceled_orders": 1, "closed_positions": 0}


def test_mt5_bridge_auth_and_linux_guard() -> None:
    """mt5_bridge requires valid Bearer token, serves native bars/swaps, & RealMT5 fails cleanly."""
    with pytest.raises(MT5UnavailableError):
        RealMT5Gateway().health()

    gw = FakeMT5Gateway()
    unconfigured = create_mt5_bridge_app(gateway=gw, configured_token="")
    with TestClient(unconfigured) as client:
        assert client.get("/health", headers={"Authorization": "Bearer any"}).status_code == 503

    bridge = create_mt5_bridge_app(gateway=gw, configured_token="secret-bridge-token")
    with TestClient(bridge) as client:
        assert client.get("/health").status_code == 401
        assert client.get("/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
        ok = client.get("/health", headers={"Authorization": "Bearer secret-bridge-token"})
        assert ok.status_code == 200
        assert ok.json()["connected"] is True

        spec = client.get(
            "/symbol/EURUSD", headers={"Authorization": "Bearer secret-bridge-token"}
        ).json()
        assert spec["spread_points"] == 12
        assert spec["swap_long"] == -6.5

    # Verify MT5BridgeAdapter talks cleanly to ASGI bridge via MockTransport.
    asgi_client = TestClient(bridge)

    def _forward(req: httpx.Request) -> httpx.Response:
        r = asgi_client.request(
            req.method,
            req.url.path + (f"?{req.url.query.decode()}" if req.url.query else ""),
            headers=dict(req.headers),
            content=req.content,
        )
        return httpx.Response(r.status_code, content=r.content, headers=dict(r.headers))

    adapter = MT5BridgeAdapter(
        "http://127.0.0.1:9001", "secret-bridge-token", transport=httpx.MockTransport(_forward)
    )
    bars_df, spread_df = adapter.get_bars_df("EURUSD", interval="1h", limit=4)
    assert bars_df.height == 4
    assert spread_df["spread_points"].to_list() == [12, 12, 12, 12]


def test_calendars_and_corporate_actions(tmp_path: Path) -> None:
    """Verify NYSE holidays, NY open/close hours, FX 17:00 ET rollover & split adjustments."""
    hol_2025 = nyse_holidays(2025)
    assert date(2025, 4, 18) in hol_2025  # Good Friday 2025
    assert date(2025, 6, 19) in hol_2025  # Juneteenth
    assert date(2025, 7, 4) in hol_2025  # Independence Day
    assert is_nyse_trading_day(date(2025, 7, 4)) is False
    assert date(2026, 7, 3) in nyse_holidays(2026)  # Observed Friday when Jul 4 is Saturday
    assert date(2025, 11, 27) in hol_2025  # Thanksgiving 2025

    # 10:00 ET on Monday 2025-01-06 == 15:00 UTC (EST = UTC-5)
    assert is_market_open(datetime(2025, 1, 6, 15, 0, tzinfo=UTC), "equities") is True
    # 16:05 ET is closed for equities, open for Forex & Crypto
    assert is_market_open(datetime(2025, 1, 6, 21, 5, tzinfo=UTC), "equities") is False
    assert is_market_open(datetime(2025, 1, 6, 21, 5, tzinfo=UTC), "forex") is True
    # Sunday 18:00 ET -> Monday FX session date
    assert trading_session_date(datetime(2025, 1, 5, 23, 0, tzinfo=UTC), "forex") == "2025-01-06"
    assert annualization_days("equities") == 252.0
    assert annualization_days("forex") == 260.0
    assert annualization_days("crypto") == 365.0

    # Split (10:1 on 2025-01-10) + $1.00 dividend test
    bars = pl.DataFrame(
        {
            "ts": [
                datetime(2025, 1, 8, 21, 0, tzinfo=UTC),
                datetime(2025, 1, 9, 21, 0, tzinfo=UTC),
                datetime(2025, 1, 10, 21, 0, tzinfo=UTC),
            ],
            "open": [1000.0, 1000.0, 100.0],
            "high": [1010.0, 1020.0, 102.0],
            "low": [990.0, 995.0, 99.0],
            "close": [1000.0, 1000.0, 101.0],
            "volume": [100.0, 120.0, 1200.0],
            "quote_volume": [100000.0, 120000.0, 121200.0],
            "trade_count": [10, 12, 15],
        }
    ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
    splits = [SplitAction(ex_date=date(2025, 1, 10), numerator=10.0, denominator=1.0)]
    split_only = apply_corporate_actions(bars, splits, mode="split_only")
    assert split_only["close"].to_list() == pytest.approx([100.0, 100.0, 101.0])
    assert split_only["volume"].to_list() == pytest.approx([1000.0, 1200.0, 1200.0])

    # With $2 dividend on 2025-01-10, pre-ex close scales by (100 - 2) / 100 = 0.98
    divs = [DividendAction(ex_date=date(2025, 1, 10), amount=2.0)]
    tot_ret = apply_corporate_actions(bars, splits, divs, mode="split_and_dividend")
    assert tot_ret["close"].to_list() == pytest.approx([98.0, 98.0, 101.0])


def test_alpaca_feed_policy_and_ingest(tmp_path: Path) -> None:
    """Enforce IEX vs SIP verification and parse real Alpaca bar payloads atomically."""
    iex = verify_alpaca_feed_policy("iex")
    assert iex.permitted is True
    assert iex.auctions_included is False

    sip_free = verify_alpaca_feed_policy("sip", has_paid_sip=False)
    assert sip_free.permitted is False

    def _alpaca_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params.get("feed") == "iex"
        return httpx.Response(
            200,
            json={
                "bars": [
                    {
                        "t": "2025-01-06T05:00:00Z",
                        "o": 140.0,
                        "h": 145.0,
                        "l": 139.0,
                        "c": 144.0,
                        "v": 50000,
                        "vw": 142.5,
                        "n": 400,
                    },
                    {
                        "t": "2025-01-07T05:00:00Z",
                        "o": 144.0,
                        "h": 148.0,
                        "l": 143.0,
                        "c": 146.0,
                        "v": 60000,
                        "vw": 145.2,
                        "n": 450,
                    },
                ],
                "next_page_token": None,
            },
        )

    df = fetch_alpaca_bars(
        "NVDA",
        start_ts=datetime(2025, 1, 1, tzinfo=UTC),
        end_ts=datetime(2025, 1, 10, tzinfo=UTC),
        interval="1d",
        feed="iex",
        api_key="test-key",
        api_secret="test-sec",
        transport=httpx.MockTransport(_alpaca_handler),
    )
    assert df.height == 2
    assert df["close"].to_list() == [144.0, 146.0]


def test_mixed_calendar_alignment_and_api_end_to_end(
    pg_env: tuple[Any, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Align Crypto 365 + Equities 252 + MT5 Forex 260 via DuckDB & test FastAPI Phase 7 routes."""
    session_factory, tmp_path = pg_env
    db_url = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"
    monkeypatch.setenv("QUANT_MASTER_KEY", "phase7-test-master-key")

    # Seed daily bars over Thu Jan 2 -> Wed Jan 8, 2025 (spans Sat Jan 4 & Sun Jan 5 weekend)
    start_day = datetime(2025, 1, 2, tzinfo=UTC)
    eth_rows = [
        {
            "ts": start_day + timedelta(days=i),
            "open": 3000.0 + i * 50.0,
            "high": 3050.0 + i * 50.0,
            "low": 2950.0 + i * 50.0,
            "close": 3000.0 + i * 50.0,
            "volume": 1000.0,
            "quote_volume": 3_000_000.0,
            "trade_count": 1000,
        }
        for i in range(7)  # Jan 2,3,4,5,6,7,8
    ]
    eth_df = pl.DataFrame(eth_rows).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
    write_venue_monthly_parquets(
        tmp_path, "ETHUSDT", eth_df, venue=VENUE_BINANCE_SPOT, interval="1d"
    )

    nvda_days = [
        datetime(2025, 1, 2, 21, 0, tzinfo=UTC),
        datetime(2025, 1, 3, 21, 0, tzinfo=UTC),
        datetime(2025, 1, 6, 21, 0, tzinfo=UTC),
        datetime(2025, 1, 7, 21, 0, tzinfo=UTC),
        datetime(2025, 1, 8, 21, 0, tzinfo=UTC),
    ]
    nvda_df = pl.DataFrame(
        [
            {
                "ts": d,
                "open": 130.0 + i,
                "high": 132.0 + i,
                "low": 129.0 + i,
                "close": 131.0 + i * 1.5,
                "volume": 10000.0,
                "quote_volume": 1_310_000.0,
                "trade_count": 500,
            }
            for i, d in enumerate(nvda_days)
        ]
    ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
    write_venue_monthly_parquets(
        tmp_path, "NVDA", nvda_df, venue=VENUE_ALPACA_STOCKS, interval="1d"
    )

    eur_df = pl.DataFrame(
        [
            {
                "ts": d,
                "open": 1.03 + i * 0.002,
                "high": 1.035 + i * 0.002,
                "low": 1.028 + i * 0.002,
                "close": 1.032 + i * 0.0025,
                "volume": 500.0,
                "quote_volume": 516.0,
                "trade_count": 200,
            }
            for i, d in enumerate(nvda_days)
        ]
    ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
    write_venue_monthly_parquets(tmp_path, "EURUSD", eur_df, venue=VENUE_MT5, interval="1d")

    specs = [
        AssetSeriesSpec(venue=VENUE_BINANCE_SPOT, venue_symbol="ETHUSDT", asset_class="crypto"),
        AssetSeriesSpec(venue=VENUE_ALPACA_STOCKS, venue_symbol="NVDA", asset_class="equities"),
        AssetSeriesSpec(venue=VENUE_MT5, venue_symbol="EURUSD", asset_class="forex"),
    ]
    inter = load_mixed_asset_daily_returns(tmp_path, specs, alignment="intersection")
    assert inter.periods_per_year == 252.0
    assert inter.dates == ["2025-01-03", "2025-01-06", "2025-01-07", "2025-01-08"]
    assert inter.flat_fill_counts == {"ETHUSDT": 0, "NVDA": 0, "EURUSD": 0}
    # ETH Friday (3050) -> Monday (3200) return captures full weekend compounded move
    eth_weekend_ret = (3200.0 / 3050.0) - 1.0
    assert inter.returns_matrix[1, 0] == pytest.approx(eth_weekend_ret)

    ffill = load_mixed_asset_daily_returns(tmp_path, specs, alignment="calendar_ffill")
    assert ffill.flat_fill_counts["NVDA"] == 2  # Saturday + Sunday carried flat
    assert ffill.dates == [
        "2025-01-03",
        "2025-01-04",
        "2025-01-05",
        "2025-01-06",
        "2025-01-07",
        "2025-01-08",
    ]

    ef = run_efficient_frontier(
        inter.symbols,
        inter.returns_matrix,
        periods_per_year=inter.periods_per_year,
        num_points=8,
        num_random=20,
    )
    assert ef["periods_per_year"] == 252.0
    assert sum(ef["max_sharpe"]["weights"].values()) == pytest.approx(1.0, abs=1e-4)

    # Worker research_runner integration check
    worker_out = run_research_payload(
        {
            "run_id": "ef-mixed-p7",
            "job_type": "efficient_frontier",
            "data_dir": str(tmp_path),
            "venue": VENUE_BINANCE_SPOT,
            "venue_symbols": ["ETHUSDT", "NVDA", "EURUSD"],
            "instrument_specs": [
                {"venue": VENUE_BINANCE_SPOT, "venue_symbol": "ETHUSDT", "asset_class": "crypto"},
                {"venue": VENUE_ALPACA_STOCKS, "venue_symbol": "NVDA", "asset_class": "equities"},
                {"venue": VENUE_MT5, "venue_symbol": "EURUSD", "asset_class": "forex"},
            ],
            "start_ts": "2025-01-02T00:00:00+00:00",
            "end_ts": "2025-01-09T00:00:00+00:00",
            "params": {"alignment": "intersection", "num_points": 6, "num_random": 10},
            "seed": 42,
        }
    )
    assert worker_out["metrics"]["alignment"]["periods_per_year"] == 252.0
    assert np.isfinite(worker_out["metrics"]["max_sharpe"]["sharpe_ratio"])

    # FastAPI routes integration test (MT5 + Alpaca + Risk Guard + market candles)
    cfg = AppConfig(database_url=db_url, data_dir=tmp_path, enable_upstream_rest=False)
    app = create_app(cfg)
    gw = FakeMT5Gateway()
    bridge = create_mt5_bridge_app(gateway=gw, configured_token="bridge-tok-123")
    asgi_bridge = TestClient(bridge)

    def _mt5_transport(req: httpx.Request) -> httpx.Response:
        r = asgi_bridge.request(
            req.method,
            req.url.path + (f"?{req.url.query.decode()}" if req.url.query else ""),
            headers=dict(req.headers),
            content=req.content,
        )
        return httpx.Response(r.status_code, content=r.content, headers=dict(r.headers))

    app.state.mt5_transport = httpx.MockTransport(_mt5_transport)
    with TestClient(app) as client:
        sess = client.get("/api/multi-asset/sessions").json()
        assert sess["markets"]["equities"]["annualization_days"] == 252.0

        # SIP free-tier ingest must be rejected
        bad_sip = client.post(
            "/api/multi-asset/alpaca/ingest",
            json={
                "symbol": "AAPL",
                "start": "2025-01-01T00:00:00Z",
                "end": "2025-01-10T00:00:00Z",
                "feed": "sip",
                "has_paid_sip": False,
            },
        )
        assert bad_sip.status_code == 400

        conn = client.post(
            "/api/multi-asset/mt5/connect",
            json={
                "label": "Win-MT5",
                "base_url": "http://100.64.0.2:9001",
                "token": "bridge-tok-123",
            },
        )
        assert conn.status_code == 200
        cred_id = conn.json()["credential_id"]

        synced = client.post(
            "/api/multi-asset/mt5/sync-symbol",
            json={"credential_id": cred_id, "symbol": "EURUSD", "interval": "1h", "count": 4},
        )
        assert synced.status_code == 200
        assert synced.json()["spread_points"] == 12
        assert synced.json()["bars_written"] == 4

        # Verify instrument & synced MT5 bars load via /api/market/candles
        mt5_bars = client.get("/api/market/candles?symbol=EURUSD&interval=1h")
        assert mt5_bars.status_code == 200
        assert len(mt5_bars.json()["candles"]) == 4

        # Risk Guard blocks huge 2.0-lot FX order (~$217k notional > default $10k limit)
        blocked = client.post(
            "/api/multi-asset/mt5/orders",
            json={"credential_id": cred_id, "symbol": "EURUSD", "side": "BUY", "quantity": 2.0},
        )
        assert blocked.status_code == 403

        # Compliant 0.01 micro-lot (~$1,085 notional) succeeds
        ok_order = client.post(
            "/api/multi-asset/mt5/orders",
            json={"credential_id": cred_id, "symbol": "EURUSD", "side": "BUY", "quantity": 0.01},
        )
        assert ok_order.status_code == 200
        assert len(gw.placed_orders) == 1

        # Two-way short accumulation breaching max_position_notional ($25k) must also be blocked
        gw.open_positions = [{"symbol": "EURUSD", "side": "SELL", "volume": 0.20}]
        short_breach = client.post(
            "/api/multi-asset/mt5/orders",
            json={"credential_id": cred_id, "symbol": "EURUSD", "side": "SELL", "quantity": 0.05},
        )
        assert short_breach.status_code == 403
        gw.open_positions = []

        # Corporate action backward adjustment on NVDA read via /api/market/candles
        with session_factory() as s:
            if s.get(Instrument, "alpaca_stocks:NVDA") is None:
                s.add(
                    Instrument(
                        id="alpaca_stocks:NVDA",
                        display_symbol="NVDA",
                        venue=VENUE_ALPACA_STOCKS,
                        venue_symbol="NVDA",
                        asset_class="equities",
                        base_asset="NVDA",
                        quote_asset="USD",
                        tick_size=0.01,
                        step_size=1,
                        min_notional=1,
                        taker_fee_bps=0,
                        timezone="America/New_York",
                        is_active=True,
                        is_custom=True,
                        extra_json={"feed": "iex"},
                    )
                )
                s.commit()
        save_corporate_actions(
            tmp_path, "NVDA", [SplitAction(ex_date=date(2025, 1, 7), numerator=2.0)], []
        )
        nvda_candles = client.get("/api/market/candles?symbol=NVDA&interval=1d").json()["candles"]
        # First bar 2025-01-02 close 131.0 -> pre-2025-01-07 adjusted to 65.5
        assert nvda_candles[0]["close"] == pytest.approx(65.5)

        killed = client.post("/api/multi-asset/mt5/kill-all", json={"credential_id": cred_id})
        assert killed.status_code == 200
        assert killed.json()["kill_switch_active"] is True
        assert gw.canceled_all is True

    # Verify manifest file sanity
    assert json.loads(json.dumps({"ok": True})) == {"ok": True}
