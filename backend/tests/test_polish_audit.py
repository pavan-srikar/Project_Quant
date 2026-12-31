"""Focused regression tests for the polish backlog items (Sharpe, fees, pipe, funding, CA)."""

from __future__ import annotations

import math
import subprocess
import sys
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.objects import Currency

from nt_engine.funding import FundingEvent, FundingModule
from nt_engine.strategies.base import QuantBaseStrategy
from quant_engine.data.corporate_actions import (
    DividendAction,
    load_corporate_actions,
    save_corporate_actions,
)
from quant_engine.execution.types import FillRecord
from quant_engine.metrics import compute_daily_sharpe, compute_drawdown_series, compute_metrics
from worker.sandbox import read_capped_file


def test_asset_class_aware_daily_sharpe() -> None:
    t0 = datetime(2025, 1, 1, tzinfo=UTC)
    pts = [
        (t0, Decimal("100"), Decimal("100")),
        (t0 + timedelta(days=1), Decimal("102"), Decimal("102")),
        (t0 + timedelta(days=2), Decimal("103.02"), Decimal("103.02")),
        (t0 + timedelta(days=3), Decimal("106.1106"), Decimal("106.1106")),
    ]
    curve = compute_drawdown_series(pts)
    assert math.isclose(compute_daily_sharpe(curve, asset_class="crypto"), 2.0 * math.sqrt(365.0))
    assert math.isclose(compute_daily_sharpe(curve, asset_class="equities"), 2.0 * math.sqrt(252.0))
    assert math.isclose(compute_daily_sharpe(curve, asset_class="forex"), 2.0 * math.sqrt(260.0))
    assert math.isclose(compute_daily_sharpe(curve, asset_class="futures"), 2.0 * math.sqrt(260.0))


def test_drawdown_series_reports_positive_drop_from_running_peak() -> None:
    t0 = datetime(2025, 1, 1, tzinfo=UTC)
    pts = [
        (t0, Decimal("100"), Decimal("100")),
        (t0 + timedelta(days=1), Decimal("80"), Decimal("80")),
        (t0 + timedelta(days=2), Decimal("120"), Decimal("120")),
        (t0 + timedelta(days=3), Decimal("90"), Decimal("90")),
    ]
    curve = compute_drawdown_series(pts)
    assert [round(pt.drawdown_pct, 6) for pt in curve] == [0.0, 20.0, 0.0, 25.0]


def test_metrics_allocates_entry_fee_pro_rata_across_partial_closes() -> None:
    t0 = datetime(2025, 1, 1, tzinfo=UTC)
    # Entry fee = 10, exit fees = 2 + 2, gross PnL = +4 + +4 -> net = -3, -3 (0% win rate!).
    fills = (
        FillRecord(
            1,
            "BTCUSDT",
            "BUY",
            "bar_open",
            t0,
            Decimal("100"),
            Decimal("100"),
            Decimal("2"),
            Decimal("200"),
            Decimal("10"),
            Decimal("0"),
            Decimal("2"),
            Decimal("100"),
            Decimal("990"),
            is_close=False,
        ),
        FillRecord(
            2,
            "BTCUSDT",
            "SELL",
            "bar_open",
            t0 + timedelta(days=1),
            Decimal("104"),
            Decimal("104"),
            Decimal("1"),
            Decimal("104"),
            Decimal("2"),
            Decimal("4"),
            Decimal("1"),
            Decimal("100"),
            Decimal("992"),
            is_close=True,
        ),
        FillRecord(
            3,
            "BTCUSDT",
            "SELL",
            "bar_open",
            t0 + timedelta(days=2),
            Decimal("104"),
            Decimal("104"),
            Decimal("1"),
            Decimal("104"),
            Decimal("2"),
            Decimal("4"),
            Decimal("0"),
            None,
            Decimal("994"),
            is_close=True,
        ),
    )
    metrics, _ = compute_metrics(
        [
            (t0, Decimal("1000"), Decimal("1000")),
            (t0 + timedelta(days=2), Decimal("994"), Decimal("994")),
        ],
        fills,
        Decimal("1000"),
    )
    assert metrics.closed_trades == 2
    assert metrics.win_rate_pct == 0.0
    assert metrics.profit_factor == 0.0


def test_read_capped_file_handles_large_child_output_without_deadlock(tmp_path: Path) -> None:
    out_log = tmp_path / "stdout.log"
    err_log = tmp_path / "stderr.log"
    with out_log.open("wb") as out_fh, err_log.open("wb") as err_fh:
        proc = subprocess.Popen(
            [
                sys.executable,
                "-c",
                "import sys; sys.stdout.write('A' * 300000); sys.stderr.write('B' * 300000)",
            ],
            stdout=out_fh,
            stderr=err_fh,
        )
        assert proc.wait(timeout=5) == 0
    text, truncated = read_capped_file(err_log, max_bytes=1024)
    assert truncated is True
    assert len(text) == 1024
    assert text == "B" * 1024


def test_corporate_actions_venue_namespacing_and_legacy_fallback(tmp_path: Path) -> None:
    save_corporate_actions(
        tmp_path, "XYZ", [], [DividendAction(date(2025, 1, 2), 1.5)], venue="alpaca_stocks"
    )
    save_corporate_actions(
        tmp_path, "XYZ", [], [DividendAction(date(2025, 1, 2), 2.5)], venue="yahoo"
    )
    _, d_alp = load_corporate_actions(tmp_path, "XYZ", venue="alpaca_stocks")
    _, d_yah = load_corporate_actions(tmp_path, "XYZ", venue="yahoo")
    assert d_alp[0].amount == 1.5
    assert d_yah[0].amount == 2.5

    # Legacy non-namespaced file still loads as fallback when venue file doesn't exist.
    save_corporate_actions(tmp_path, "LEG", [], [DividendAction(date(2025, 2, 1), 0.75)])
    _, d_leg = load_corporate_actions(tmp_path, "LEG", venue="alpaca_stocks")
    assert d_leg[0].amount == 0.75


def test_funding_module_warns_on_coarse_bar_missing_mark_price() -> None:
    iid = InstrumentId.from_str("BTCUSDT-PERP.BINANCE")
    t0 = 1_735_689_600_000_000_000
    t_bar1 = t0 + 24 * 3600 * 1_000_000_000
    ev1 = FundingEvent(ts_ns=t0 + 8 * 3600 * 1_000_000_000, rate=Decimal("0.0001"), mark_price=None)
    ev2 = FundingEvent(
        ts_ns=t0 + 16 * 3600 * 1_000_000_000, rate=Decimal("0.0001"), mark_price=None
    )

    class _Pos:
        signed_qty = 1.0

    class _Cache:
        def positions_open(self, instrument_id: object) -> list[_Pos]:
            return [_Pos()]

    class _Exchange:
        cache = _Cache()

        def adjust_account(self, _m: object) -> None:
            pass

    class _FakeMod:
        _instrument_id = iid
        _quote_ccy = Currency.from_str("USDT")
        _quantum = Decimal("0.00000001")
        _schedule = (ev1, ev2)
        _idx = 0
        _last_bar_ts_ns = None
        total_funding = Decimal("0")
        missing_mark_warnings = 0
        settlements: list[object] = []
        exchange = _Exchange()

        def _current_signed_qty(self) -> Decimal:
            return Decimal("1.0")

        def _resolve_mark_price(self, ev: FundingEvent, fb: Decimal | None) -> Decimal | None:
            return FundingModule._resolve_mark_price(self, ev, fb)  # type: ignore[arg-type]

    fake = _FakeMod()
    FundingModule._settle_up_to(fake, t0, fallback_mark=Decimal("50000.00"))  # type: ignore[arg-type]
    FundingModule._settle_up_to(fake, t_bar1, fallback_mark=Decimal("50000.00"))  # type: ignore[arg-type]
    assert len(fake.settlements) == 2
    assert fake.missing_mark_warnings == 2


def test_metrics_orphan_close_does_not_drift_next_trade() -> None:
    t0 = datetime(2025, 1, 1, tzinfo=UTC)
    fills = (
        FillRecord(
            1,
            "BTCUSDT",
            "SELL",
            "live_tick",
            t0,
            Decimal("100"),
            Decimal("100"),
            Decimal("5"),
            Decimal("500"),
            Decimal("0.5"),
            Decimal("10"),
            Decimal("0"),
            None,
            Decimal("1009.5"),
            is_close=True,
        ),
        FillRecord(
            2,
            "BTCUSDT",
            "BUY",
            "bar_open",
            t0 + timedelta(days=1),
            Decimal("100"),
            Decimal("100"),
            Decimal("10"),
            Decimal("1000"),
            Decimal("1"),
            Decimal("0"),
            Decimal("10"),
            Decimal("100"),
            Decimal("1008.5"),
            is_close=False,
        ),
        FillRecord(
            3,
            "BTCUSDT",
            "SELL",
            "bar_open",
            t0 + timedelta(days=2),
            Decimal("102"),
            Decimal("102"),
            Decimal("10"),
            Decimal("1020"),
            Decimal("1"),
            Decimal("20"),
            Decimal("0"),
            None,
            Decimal("1027.5"),
            is_close=True,
        ),
    )
    metrics, _ = compute_metrics(
        [
            (t0, Decimal("1000"), Decimal("1000")),
            (t0 + timedelta(days=2), Decimal("1027.5"), Decimal("1027.5")),
        ],
        fills,
        Decimal("1000"),
    )
    assert metrics.closed_trades == 2
    assert metrics.win_rate_pct == 100.0


def test_one_tick_slippage_coarse_tick_full_cash_does_not_go_negative() -> None:
    import polars as pl

    from nt_engine.runner import run_nautilus_backtest_df

    t0 = datetime(2025, 1, 1, 0, tzinfo=UTC)
    closes = [100.0] * 12 + [102.0] * 10 + [99.0] * 10
    df = pl.DataFrame(
        {
            "ts": [t0 + timedelta(hours=i) for i in range(len(closes))],
            "open": closes,
            "high": [c + 0.5 for c in closes],
            "low": [c - 0.5 for c in closes],
            "close": closes,
            "volume": [1000.0] * len(closes),
        }
    )
    payload = {
        "run_id": "one-tick-coarse",
        "script_id": "sma_crossover",
        "venue": "binance_spot",
        "venue_symbol": "TESTUSDT",
        "display_symbol": "TESTUSDT",
        "base_asset": "TEST",
        "quote_asset": "USDT",
        "interval": "1h",
        "tick_size": "0.1",
        "step_size": "0.001",
        "min_notional": "10",
        "taker_fee_bps": "10",
        "initial_cash": "10000",
        "params": {"fast": 3, "slow": 6, "pct_cash": "1.0", "slippage_mode": "one_tick"},
    }
    res, _ = run_nautilus_backtest_df(df, payload)
    assert len(res.state.fills) >= 1
    assert res.metrics.final_equity > 0.0


def test_full_cash_qty_reserves_slippage_buffer() -> None:
    from types import SimpleNamespace

    from nautilus_trader.model.objects import Currency

    class _Bal:
        def as_decimal(self) -> Decimal:
            return Decimal("10000")

    class _Acct:
        def balance_free(self, _ccy: object) -> _Bal:
            return _Bal()

    class _Cache:
        def account_for_venue(self, _v: object) -> _Acct:
            return _Acct()

    dummy = SimpleNamespace(
        cache=_Cache(),
        _venue=object(),
        _quote_ccy=Currency.from_str("USDT"),
        _leverage=Decimal("1"),
        _taker_fee_rate=Decimal("0.001"),
        _slippage_rate=Decimal("0"),
        _tick_size=Decimal("0"),
        _multiplier=Decimal("1"),
        _size_inc=Decimal("0.0001"),
        _size_prec=4,
        _min_notional=Decimal("10"),
    )
    q_95 = QuantBaseStrategy._calc_affordable_qty(dummy, Decimal("100"), Decimal("0.95"))  # type: ignore[arg-type]
    q_100 = QuantBaseStrategy._calc_affordable_qty(dummy, Decimal("100"), Decimal("1.00"))  # type: ignore[arg-type]
    assert q_95 is not None and q_100 is not None
    # Without buffer, q_100 would be 99.9000; with 5bps buffer it is strictly less.
    assert q_100.as_decimal() < Decimal("99.9000")
