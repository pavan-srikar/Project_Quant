"""Phase 4 tests: PaperBroker <-> FillCore bit-for-bit parity, partial close, SL/TP, & API."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from api.app import create_app
from api.config import AppConfig
from brokers.paper import (
    DEFAULT_PAPER_ACCOUNT_ID,
    PaperBroker,
    instrument_to_spec,
)
from brokers.paper_brackets import evaluate_tick_brackets
from quant_engine.backtest import run_on_bar_backtest
from quant_engine.data import load_candles
from quant_engine.db import AccountRow, Instrument, PositionRow, session_scope
from quant_engine.execution import ExecutionEvent, LedgerState, apply_execution_event
from quant_sdk.strategies.sma_crossover import SmaCrossoverStrategy

TEST_SA_URL = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"


def test_paper_broker_and_fill_core_bit_for_bit_parity(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    factory, _ = pg_env
    broker = PaperBroker(account_id=DEFAULT_PAPER_ACCOUNT_ID)
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)

    with session_scope(factory) as session:
        inst = session.get(Instrument, "binance_spot:BTCUSDT")
        assert inst is not None
        spec = instrument_to_spec(inst)

    events = [
        ExecutionEvent(
            venue_symbol="BTCUSDT",
            side="BUY",
            price=Decimal("42000.00"),
            time=t0,
            source="bar_open",
            qty=Decimal("0.10000"),
            sl_price=Decimal("40000.00"),
            tp_price=Decimal("50000.00"),
        ),
        ExecutionEvent(
            venue_symbol="BTCUSDT",
            side="SELL",
            price=Decimal("44000.00"),
            time=t0 + timedelta(hours=1),
            source="manual_market",
            qty=Decimal("0.04000"),
        ),
        ExecutionEvent(
            venue_symbol="BTCUSDT",
            side="SELL",
            price=Decimal("45000.00"),
            time=t0 + timedelta(hours=2),
            source="tp_hit",
            qty=Decimal("0.06000"),
        ),
    ]

    # Run 1: Pure FillCore directly (same path used by Backtester)
    pure_state = LedgerState(cash=Decimal("10000.00000000"), initial_cash=Decimal("10000.00000000"))
    pure_fills = []
    for ev in events:
        outcome = apply_execution_event(pure_state, ev, spec)
        assert outcome.fill is not None
        pure_state = outcome.state
        pure_fills.append(outcome.fill)

    # Run 2: PaperBroker persisted to Postgres
    paper_fills = []
    with session_scope(factory) as session:
        inst = session.get(Instrument, "binance_spot:BTCUSDT")
        assert inst is not None
        for ev in events:
            fill, _ = broker.apply_event_and_persist(session, ev, inst)
            paper_fills.append(fill)

        acct = session.get(AccountRow, DEFAULT_PAPER_ACCOUNT_ID)
        assert acct is not None
        assert acct.cash == pure_state.cash
        assert session.query(PositionRow).count() == 0

    for pf, bf in zip(paper_fills, pure_fills, strict=True):
        assert pf.fill_price == bf.fill_price
        assert pf.qty == bf.qty
        assert pf.notional == bf.notional
        assert pf.fee == bf.fee
        assert pf.realized_pnl == bf.realized_pnl
        assert pf.cash_after == bf.cash_after


def test_paper_routes_spot_market_partial_close_and_tick_sl(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    factory, data_dir = pg_env
    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )

    with TestClient(app) as client:
        # Unsupported LIMIT rejected in Spot v1
        bad_res = client.post(
            "/api/paper/orders",
            json={
                "accountId": DEFAULT_PAPER_ACCOUNT_ID,
                "symbol": "BTCUSD",
                "side": "BUY",
                "type": "LIMIT",
                "quantity": 0.1,
                "price": 40000.0,
            },
        )
        assert bad_res.status_code == 400

        # Valid MARKET BUY with SL/TP
        buy_res = client.post(
            "/api/paper/orders",
            json={
                "accountId": DEFAULT_PAPER_ACCOUNT_ID,
                "symbol": "BTCUSD",
                "side": "BUY",
                "type": "MARKET",
                "quantity": 0.1,
                "stopLoss": 39000.0,
                "takeProfit": 55000.0,
            },
        )
        assert buy_res.status_code == 200
        assert buy_res.json()["status"] == "FILLED"

        positions = client.get("/api/paper/positions").json()
        assert len(positions) == 1
        pos_id = positions[0]["id"]
        entry_price = positions[0]["entryPrice"]
        assert positions[0]["quantity"] == 0.1

        # Partial close 0.04 -> remaining 0.06 keeps exact avg_entry and SL/TP
        partial = client.post(f"/api/paper/positions/{pos_id}/close", json={"quantity": 0.04})
        assert partial.status_code == 200
        assert partial.json()["quantity"] == 0.04

        after_partial = client.get("/api/paper/positions").json()
        assert len(after_partial) == 1
        assert abs(after_partial[0]["quantity"] - 0.06) < 1e-8
        assert after_partial[0]["entryPrice"] == entry_price
        assert after_partial[0]["stopLoss"] == 39000.0
        assert after_partial[0]["takeProfit"] == 55000.0

        # Live tick crossing SL triggers FillCore SL exit and closes remaining position
        with session_scope(factory) as session:
            events = evaluate_tick_brackets(
                session, PaperBroker(), "BTCUSDT", 38500.0, ts=datetime.now(tz=UTC)
            )
            assert len(events) > 0

        assert client.get("/api/paper/positions").json() == []
        fills = client.get("/api/paper/fills").json()
        assert fills["total"] == 3


def test_scripts_and_backtest_artifacts_endpoints(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    factory, data_dir = pg_env
    app = create_app(
        AppConfig(
            data_dir=data_dir,
            database_url=TEST_SA_URL,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    # Run a direct backtest + save artifacts so artifacts endpoint can serve it
    with session_scope(factory) as session:
        inst = session.get(Instrument, "binance_spot:BTCUSDT")
        assert inst is not None
        spec = instrument_to_spec(inst)

    df = load_candles(data_dir, "BTCUSDT", interval="1m")
    res = run_on_bar_backtest(
        df, SmaCrossoverStrategy({"fast": 5, "slow": 15}), spec, run_id="bt-art-1"
    )
    from quant_engine.backtest import save_backtest_artifacts
    from quant_engine.db import BacktestRunRow

    save_backtest_artifacts(data_dir, res, strategy_source="# snap", metadata={"strategy": "sma"})
    with session_scope(factory) as session:
        session.add(
            BacktestRunRow(
                id="bt-art-1",
                status="succeeded",
                attempts=1,
                cancel_requested=False,
                script_id="sma_crossover",
                strategy_source_hash="a" * 64,
                engine_version="0.1.0",
                cleaner_version="v1",
                sdk_version="0.1.0",
                data_manifest_hash="b" * 64,
                universe_snapshot_id="2024-01:binance_spot",
                instrument_ids=["binance_spot:BTCUSDT"],
                interval="1m",
                start_ts=datetime(2024, 1, 1, 0, 0, tzinfo=UTC),
                end_ts=datetime(2024, 1, 1, 2, 59, tzinfo=UTC),
                params_json={},
                venue="binance_spot",
                fee_slippage_model={},
                artifact_dir=str(data_dir / "backtests" / "bt-art-1"),
            )
        )

    with TestClient(app) as client:
        scripts = client.get("/api/scripts").json()
        assert any(s["id"] == "sma_crossover" for s in scripts)
        art = client.get("/api/backtests/bt-art-1/artifacts")
        assert art.status_code == 200
        assert "equity_curve" in art.json()
        assert "trades" in art.json()
