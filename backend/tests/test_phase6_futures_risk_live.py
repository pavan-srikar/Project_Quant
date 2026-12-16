"""Phase 6 tests: USDⓈ-M Futures, Risk Guard, encrypted keys, reconciliation & Kill-All."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
import polars as pl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from api.app import create_app
from api.config import AppConfig
from brokers.binance_ws_user import parse_user_data_event
from brokers.risk_guard import RiskViolationError, assert_live_script_allowed
from quant_engine.backtest import run_futures_backtest
from quant_engine.data.contracts import CANDLE_COLUMNS
from quant_engine.data.futures_data import (
    DEFAULT_UM_BRACKETS,
    FuturesDataMissingError,
    assert_futures_prerequisites,
    ingest_futures_data,
    load_futures_brackets,
)
from quant_engine.db import (
    AccountRow,
    Instrument,
    LedgerEntryRow,
    PythonScriptRow,
    session_scope,
)
from quant_engine.execution import InstrumentSpec
from quant_sdk import BarContext, OrderIntent, Strategy

TEST_SA_URL = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"
DEFAULT_ACC = "00000000-0000-0000-0000-000000000001"


class _AlwaysLongOnceStrategy(Strategy):
    def on_bar(self, ctx: BarContext) -> list[OrderIntent]:
        if ctx.bar_index == 0 and ctx.position is None:
            return [OrderIntent(side="BUY", qty=Decimal("1.0"))]
        return []


def test_futures_prerequisites_funding_and_mark_liquidation(tmp_path: Path) -> None:
    with pytest.raises(FuturesDataMissingError):
        assert_futures_prerequisites(tmp_path, "BTCUSDT")

    t0 = datetime(2025, 1, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=8)
    t2 = t1 + timedelta(hours=8)

    def handler(req: httpx.Request) -> httpx.Response:
        if "fundingRate" in req.url.path:
            return httpx.Response(
                200,
                json=[
                    {
                        "symbol": "BTCUSDT",
                        "fundingTime": int(t1.timestamp() * 1000),
                        "fundingRate": "0.01",
                        "markPrice": "10000.0",
                    }
                ],
            )
        rows = [
            [int(t0.timestamp() * 1000), "10000", "10050", "9950", "10000"],
            [int(t1.timestamp() * 1000), "10000", "10050", "9950", "10000"],
            [int(t2.timestamp() * 1000), "5500", "5500", "5200", "5200"],
        ]
        return httpx.Response(200, json=rows)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    summary = ingest_futures_data(tmp_path, "BTCUSDT", interval="8h", client=client)
    assert summary["funding_rows"] == 1
    assert summary["mark_rows"] == 3
    assert summary["bracket_tiers"] == 5
    assert_futures_prerequisites(tmp_path, "BTCUSDT")

    candles_df = (
        pl.DataFrame(
            {
                "ts": [t0, t1, t2],
                "open": [10000.0, 10000.0, 5500.0],
                "high": [10050.0, 10050.0, 5550.0],
                "low": [9950.0, 9950.0, 5200.0],
                "close": [10000.0, 10000.0, 5200.0],
                "volume": [10.0, 10.0, 10.0],
                "quote_volume": [100000.0, 100000.0, 52000.0],
                "trade_count": [10, 10, 10],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )
    fdir = tmp_path / "futures" / "um" / "BTCUSDT"
    res = run_futures_backtest(
        candles_df,
        _AlwaysLongOnceStrategy(),
        InstrumentSpec(
            venue="binance_futures",
            venue_symbol="BTCUSDT",
            tick_size=Decimal("0.1"),
            step_size=Decimal("0.001"),
            min_notional=Decimal("10"),
        ),
        funding_df=pl.read_parquet(fdir / "funding.parquet"),
        mark_df=pl.read_parquet(fdir / "mark_candles.parquet"),
        brackets=load_futures_brackets(tmp_path, "BTCUSDT") or list(DEFAULT_UM_BRACKETS),
        leverage=5,
        initial_cash=Decimal("2500"),
    )
    assert any(ev.source == "liquidation" for ev in res.execution_events)


def test_futures_cross_zero_flip_resets_entry_price() -> None:
    class _FlipStrategy(Strategy):
        def on_bar(self, ctx: BarContext) -> list[OrderIntent]:
            if ctx.bar_index == 0:
                return [OrderIntent(side="BUY", qty=Decimal("1.0"))]
            if ctx.bar_index == 1:
                return [OrderIntent(side="SELL", qty=Decimal("2.0"))]
            return []

    t0 = datetime(2025, 1, 1, 0, 0, tzinfo=UTC)
    df = (
        pl.DataFrame(
            {
                "ts": [t0 + timedelta(hours=i) for i in range(4)],
                "open": [100.0, 100.0, 200.0, 200.0],
                "high": [101.0, 101.0, 201.0, 201.0],
                "low": [99.0, 99.0, 199.0, 199.0],
                "close": [100.0, 100.0, 200.0, 200.0],
                "volume": [10.0, 10.0, 10.0, 10.0],
                "quote_volume": [1000.0, 1000.0, 2000.0, 2000.0],
                "trade_count": [1, 1, 1, 1],
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )
    empty_f = pl.DataFrame(
        schema={
            "ts": pl.Datetime("ms", "UTC"),
            "funding_rate": pl.Float64,
            "mark_price": pl.Float64,
        }
    )
    empty_m = pl.DataFrame(
        schema={
            "ts": pl.Datetime("ms", "UTC"),
            "open": pl.Float64,
            "high": pl.Float64,
            "low": pl.Float64,
            "close": pl.Float64,
        }
    )
    res = run_futures_backtest(
        df,
        _FlipStrategy(),
        InstrumentSpec(
            venue="binance_futures",
            venue_symbol="BTCUSDT",
            tick_size=Decimal("0.1"),
            step_size=Decimal("0.001"),
            min_notional=Decimal("10"),
        ),
        funding_df=empty_f,
        mark_df=empty_m,
        brackets=list(DEFAULT_UM_BRACKETS),
        leverage=2,
        initial_cash=Decimal("1000"),
    )
    assert res.state.fills[1].avg_entry_after == res.state.fills[1].fill_price
    assert res.state.fills[1].avg_entry_after != res.state.fills[0].avg_entry_after


def test_phase6_risk_guard_credentials_clock_reconcile_and_kill_all(
    pg_env: tuple[sessionmaker[Session], Path],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, data_dir = pg_env
    key_file = tmp_path / "master.key"
    monkeypatch.setenv("QUANT_MASTER_KEY_FILE", str(key_file))
    monkeypatch.delenv("QUANT_MASTER_KEY", raising=False)

    with session_scope(factory) as session:
        session.merge(
            AccountRow(
                id=DEFAULT_ACC,
                label="Live Testnet",
                venue="binance_spot",
                quote_currency="USDT",
                initial_cash=Decimal("10000"),
                cash=Decimal("10000"),
                status="ACTIVE",
            )
        )
        session.add(
            Instrument(
                id="binance_futures:BTCUSDT",
                display_symbol="BTCUSDT",
                venue="binance_futures",
                venue_symbol="BTCUSDT",
                asset_class="crypto",
                base_asset="BTC",
                quote_asset="USDT",
                tick_size=Decimal("0.1"),
                step_size=Decimal("0.001"),
                min_notional=Decimal("10"),
                taker_fee_bps=Decimal("4"),
                is_active=True,
                is_custom=False,
                extra_json={"market": "futures"},
            )
        )
        session.add(
            PythonScriptRow(
                id="user_unvetted",
                name="User Script",
                description="",
                mode="vectorized",
                source_code="def generate_signals(df, params): return df",
                source_hash="z" * 64,
                is_builtin=False,
            )
        )
        with pytest.raises(RiskViolationError):
            assert_live_script_allowed(session, "user_unvetted")

    import time

    state: dict[str, Any] = {
        "drift_ms": 0,
        "timeout_next_order": False,
        "post_calls": 0,
        "cancel_calls": 0,
        "orders": {},
    }

    def exchange_handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/time"):
            srv = int(time.time() * 1000) + state["drift_ms"]
            return httpx.Response(200, json={"serverTime": srv})
        if req.url.path.endswith("/order") and req.method == "POST":
            state["post_calls"] += 1
            if state["timeout_next_order"]:
                state["timeout_next_order"] = False
                raise httpx.ReadTimeout("simulated timeout")
            cid = req.url.params.get("newClientOrderId", "")
            rec = {
                "orderId": 900 + state["post_calls"],
                "clientOrderId": cid,
                "status": "PARTIALLY_FILLED",
                "executedQty": "0.05",
                "cummulativeQuoteQty": "2500.0",
            }
            state["orders"][cid] = {
                **rec,
                "status": "FILLED",
                "executedQty": "0.10",
                "cummulativeQuoteQty": "5000.0",
            }
            return httpx.Response(200, json=rec)
        if req.url.path.endswith("/order") and req.method == "GET":
            cid = req.url.params.get("origClientOrderId", "")
            if cid == "cid-missing-on-ex":
                return httpx.Response(400, json={"code": -2013, "msg": "Order does not exist."})
            return httpx.Response(
                200,
                json=state["orders"].get(
                    cid,
                    {
                        "orderId": 777,
                        "status": "FILLED",
                        "executedQty": "0.1",
                        "cummulativeQuoteQty": "5000",
                    },
                ),
            )
        if req.url.path.endswith("/openOrders") and req.method == "DELETE":
            state["cancel_calls"] += 1
            return httpx.Response(200, json=[])
        return httpx.Response(404, json={})

    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=True,
        )
    )
    app.state.live_http_client = httpx.Client(transport=httpx.MockTransport(exchange_handler))

    with TestClient(app) as client:
        # Futures backtest fails before funding/mark/brackets ingest
        bad_fut = client.post(
            "/api/backtests",
            json={
                "symbols": ["BTCUSDT"],
                "interval": "1h",
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-01-02T00:00:00Z",
                "script_id": "sma_crossover",
            },
        )
        assert bad_fut.status_code == 400

        # Encrypted credential storage never leaks api_secret
        cred = client.post(
            "/api/live/credentials",
            json={
                "venue": "binance_spot",
                "label": "Spot Testnet",
                "api_key": "my_public_testnet_key_1234",
                "api_secret": "super_secret_hmac_key_xyz",
            },
        ).json()
        assert key_file.exists()
        assert (key_file.stat().st_mode & 0o777) == 0o600
        creds = client.get("/api/live/credentials").json()
        assert creds[0]["masked_key"] == "my_p...1234"
        assert "super_secret" not in str(creds)

        # Update Risk Guard limits & whitelist
        client.put(
            "/api/live/risk-config",
            json={
                "account_id": DEFAULT_ACC,
                "max_order_notional": 8000,
                "max_position_notional": 7000,
                "daily_drawdown_limit_pct": 5.0,
                "symbol_whitelist": ["BTCUSDT"],
                "kill_switch_active": False,
            },
        )

        # Spot fill_buy cash outflow must NOT count as realized drawdown loss
        with session_scope(factory) as session:
            session.add(
                LedgerEntryRow(
                    id="spot-buy-outflow",
                    account_id=DEFAULT_ACC,
                    kind="fill_buy",
                    amount=Decimal("-5000"),
                    cash_after=Decimal("5000"),
                )
            )

        # Risk Guard blocks custom scripts, non-whitelisted symbols, and oversized orders
        assert (
            client.post(
                "/api/live/orders",
                json={
                    "credential_id": cred["id"],
                    "symbol": "BTCUSD",
                    "side": "BUY",
                    "qty": "0.1",
                    "reference_price": "50000",
                    "script_id": "user_unvetted",
                },
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/live/orders",
                json={
                    "credential_id": cred["id"],
                    "symbol": "ETHUSD",
                    "side": "BUY",
                    "qty": "0.1",
                    "reference_price": "2000",
                },
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/live/orders",
                json={
                    "credential_id": cred["id"],
                    "symbol": "BTCUSD",
                    "side": "BUY",
                    "qty": "1.0",
                    "reference_price": "50000",
                },
            ).status_code
            == 403
        )

        # Clock-sync guard rejects excessive drift
        state["drift_ms"] = 2500
        assert client.get("/api/live/clock-check").status_code == 409
        state["drift_ms"] = 0

        # Idempotent clientOrderId + partial fill
        r1 = client.post(
            "/api/live/orders",
            json={
                "credential_id": cred["id"],
                "symbol": "BTCUSD",
                "side": "BUY",
                "qty": "0.1",
                "reference_price": "50000",
                "client_order_id": "cid-idemp-1",
            },
        ).json()
        r2 = client.post(
            "/api/live/orders",
            json={
                "credential_id": cred["id"],
                "symbol": "BTCUSD",
                "side": "BUY",
                "qty": "0.1",
                "reference_price": "50000",
                "client_order_id": "cid-idemp-1",
            },
        ).json()
        assert state["post_calls"] == 1
        assert r1["executed_qty"] == 0.05
        assert r2["id"] == r1["id"]

        # Accumulated live exposure (0.05 * 50000 = 2500) + next 0.1 * 50000 = 7500 > 7000 -> 403
        assert (
            client.post(
                "/api/live/orders",
                json={
                    "credential_id": cred["id"],
                    "symbol": "BTCUSD",
                    "side": "BUY",
                    "qty": "0.1",
                    "reference_price": "50000",
                    "client_order_id": "cid-exceeds-pos-cap",
                },
            ).status_code
            == 403
        )

        # Timeout moves order placed -> unknown; reconcile resolves -> reconciled / canceled
        state["timeout_next_order"] = True
        unk = client.post(
            "/api/live/orders",
            json={
                "credential_id": cred["id"],
                "symbol": "BTCUSD",
                "side": "BUY",
                "qty": "0.05",
                "reference_price": "50000",
                "client_order_id": "cid-timeout-rec",
            },
        ).json()
        assert unk["state"] == "unknown"

        state["timeout_next_order"] = True
        unk2 = client.post(
            "/api/live/orders",
            json={
                "credential_id": cred["id"],
                "symbol": "BTCUSD",
                "side": "BUY",
                "qty": "0.05",
                "reference_price": "50000",
                "client_order_id": "cid-missing-on-ex",
            },
        ).json()
        assert unk2["state"] == "unknown"

        # Reconcile rejects ClockDriftError -> 409 while unknown orders sit safely unchanged
        state["drift_ms"] = 8000
        assert (
            client.post(
                "/api/live/reconcile", json={"credential_id": cred["id"], "testnet": True}
            ).status_code
            == 409
        )
        state["drift_ms"] = 0

        rec_list = client.post(
            "/api/live/reconcile", json={"credential_id": cred["id"], "testnet": True}
        ).json()
        by_cid = {item["client_order_id"]: item for item in rec_list}
        assert by_cid["cid-timeout-rec"]["state"] == "reconciled"
        assert by_cid["cid-missing-on-ex"]["state"] == "canceled"

        # Kill-All Stop cancels exchange openOrders and locks Risk Guard
        kill = client.post(
            "/api/live/kill-all",
            json={"credential_id": cred["id"], "symbols": ["BTCUSD"], "testnet": True},
        ).json()
        assert kill["kill_switch_active"] is True
        assert state["cancel_calls"] == 1
        assert (
            client.post(
                "/api/live/orders",
                json={
                    "credential_id": cred["id"],
                    "symbol": "BTCUSD",
                    "side": "BUY",
                    "qty": "0.1",
                    "reference_price": "50000",
                },
            ).status_code
            == 403
        )

        # Daily drawdown breach auto-trips kill switch
        client.put(
            "/api/live/risk-config",
            json={
                "account_id": DEFAULT_ACC,
                "daily_drawdown_limit_pct": 5.0,
                "kill_switch_active": False,
            },
        )
        with session_scope(factory) as session:
            session.add(
                LedgerEntryRow(
                    id="loss-today",
                    account_id=DEFAULT_ACC,
                    kind="pnl",
                    amount=Decimal("-600"),
                    cash_after=Decimal("9400"),
                )
            )
        assert (
            client.post(
                "/api/live/orders",
                json={
                    "credential_id": cred["id"],
                    "symbol": "BTCUSD",
                    "side": "BUY",
                    "qty": "0.1",
                    "reference_price": "50000",
                },
            ).status_code
            == 403
        )
        assert client.get("/api/live/risk-config").json()["kill_switch_active"] is True

    parsed = parse_user_data_event(
        {
            "e": "executionReport",
            "c": "c1",
            "i": 12,
            "s": "BTCUSDT",
            "S": "BUY",
            "X": "PARTIALLY_FILLED",
            "l": "0.02",
            "z": "0.05",
            "L": "50000",
        }
    )
    assert parsed is not None and parsed["status"] == "PARTIALLY_FILLED"
