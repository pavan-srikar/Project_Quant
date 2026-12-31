"""Phase 6 tests: USDⓈ-M Futures, Risk Guard, encrypted keys, live history & Kill-All."""

from __future__ import annotations

import sys
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from api.app import create_app
from api.config import AppConfig
from brokers.risk_guard import (
    RiskViolationError,
    assert_live_script_allowed,
    validate_pre_trade_risk,
)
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
    LiveOrderReconciliationRow,
    PythonScriptRow,
    session_scope,
)

TEST_SA_URL = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"
DEFAULT_ACC = "00000000-0000-0000-0000-000000000001"


def test_futures_prerequisites_and_ingestion(tmp_path: Path) -> None:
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
    assert len(load_futures_brackets(tmp_path, "BTCUSDT") or list(DEFAULT_UM_BRACKETS)) == 5


def test_phase6_risk_guard_credentials_and_kill_all(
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
        session.flush()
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
        session.add(
            LiveOrderReconciliationRow(
                id="rec-pending-1",
                account_id=DEFAULT_ACC,
                venue="binance_futures",
                venue_symbol="BTCUSDT",
                client_order_id="cid-pending-1",
                side="BUY",
                order_type="MARKET",
                requested_qty=Decimal("0.01"),
                executed_qty=Decimal("0"),
                state="unknown",
            )
        )
        with pytest.raises(RiskViolationError):
            assert_live_script_allowed(session, "user_unvetted")

    stopped_accounts: list[str] = []

    class _FakeSupervisor:
        def request_stop_for_account(self, account_id: str) -> int:
            stopped_accounts.append(account_id)
            return 1

    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=True,
        )
    )
    app.state.live_supervisor = _FakeSupervisor()

    with TestClient(app) as client:
        # Nautilus backtest fails fast with 409 NO_LOCAL_DATA when local candles are missing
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
        assert bad_fut.status_code == 409

        # Legacy manual REST endpoints were deleted in Phase 3.5
        assert client.get("/api/live/clock-check").status_code == 404
        assert client.post("/api/live/orders", json={}).status_code == 405
        assert client.post("/api/live/reconcile", json={}).status_code == 404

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
        if sys.platform != "win32":
            assert (key_file.stat().st_mode & 0o777) == 0o600
        creds = client.get("/api/live/credentials").json()
        assert creds[0]["id"] == cred["id"]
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

        # Historical live order rows remain readable via GET /api/live/orders
        hist = client.get(f"/api/live/orders?account_id={DEFAULT_ACC}").json()
        assert len(hist) == 1
        assert hist[0]["client_order_id"] == "cid-pending-1"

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
            with pytest.raises(RiskViolationError):
                validate_pre_trade_risk(
                    session,
                    account_id=DEFAULT_ACC,
                    venue_symbol="BTCUSDT",
                    display_symbol="BTCUSDT",
                    side="BUY",
                    qty=Decimal("0.1"),
                    price=Decimal("50000"),
                    script_id="user_unvetted",
                )
            with pytest.raises(RiskViolationError):
                validate_pre_trade_risk(
                    session,
                    account_id=DEFAULT_ACC,
                    venue_symbol="ETHUSDT",
                    display_symbol="ETHUSDT",
                    side="BUY",
                    qty=Decimal("0.1"),
                    price=Decimal("2000"),
                )
            with pytest.raises(RiskViolationError):
                validate_pre_trade_risk(
                    session,
                    account_id=DEFAULT_ACC,
                    venue_symbol="BTCUSDT",
                    display_symbol="BTCUSDT",
                    side="BUY",
                    qty=Decimal("1.0"),
                    price=Decimal("50000"),
                )

        # Unknown account_id fails closed with 404
        assert (
            client.post("/api/live/kill-all", json={"account_id": "nonexistent-acc"}).status_code
            == 404
        )

        # Kill-All Stop commits DB kill switch, cancels local unknown rows & signals live node
        kill = client.post("/api/live/kill-all", json={"account_id": DEFAULT_ACC}).json()
        assert kill == {
            "kill_switch_active": True,
            "node_notified": True,
            "local_records_canceled": 1,
        }
        assert stopped_accounts == [DEFAULT_ACC]
        orders_after = client.get(f"/api/live/orders?account_id={DEFAULT_ACC}").json()
        assert orders_after[0]["state"] == "canceled"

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
            session.flush()
            with pytest.raises(RiskViolationError):
                validate_pre_trade_risk(
                    session,
                    account_id=DEFAULT_ACC,
                    venue_symbol="BTCUSDT",
                    display_symbol="BTCUSDT",
                    side="BUY",
                    qty=Decimal("0.01"),
                    price=Decimal("50000"),
                )
        assert client.get("/api/live/risk-config").json()["kill_switch_active"] is True
