"""Phase 5 tests: Monte Carlo, Efficient Frontier (DuckDB + SciPy), AST allowlist & sandbox."""

from __future__ import annotations

import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import polars as pl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from api.app import create_app
from api.config import AppConfig
from quant_engine.data import (
    CANDLE_COLUMNS,
    VENUE_BINANCE_SPOT,
    atomic_write_parquet,
    raw_month_parquet_path,
)
from quant_engine.research import (
    load_multi_asset_daily_returns,
    run_efficient_frontier,
    run_monte_carlo,
)
from quant_engine.research.monte_carlo import _quantiles_dict
from quant_sdk.safety import check_strategy_ast
from worker.sandbox import make_rlimit_preexec, read_capped_streams
from worker.supervisor import run_one_job

TEST_SA_URL = "postgresql+psycopg://quant:quant_local_dev@127.0.0.1:5433/project_quant_test"


def test_monte_carlo_seeded_determinism_and_slippage_monotonicity() -> None:
    trade_pnls = [120.0, -45.0, 80.0, -30.0, 150.0, -60.0, 95.0, -25.0, 110.0, -40.0]
    res_a = run_monte_carlo(
        method="trade_reshuffle",
        num_paths=1500,
        seed=123,
        initial_cash=10_000.0,
        trade_pnls=trade_pnls,
    )
    res_b = run_monte_carlo(
        method="trade_reshuffle",
        num_paths=1500,
        seed=123,
        initial_cash=10_000.0,
        trade_pnls=trade_pnls,
    )
    res_c = run_monte_carlo(
        method="trade_reshuffle",
        num_paths=1500,
        seed=999,
        initial_cash=10_000.0,
        trade_pnls=trade_pnls,
    )

    assert res_a == res_b
    expected_final = round(10_000.0 + sum(trade_pnls), 4)
    assert res_a["terminal_equity"]["p50"] == pytest.approx(expected_final, abs=1e-3)
    assert res_a["max_drawdown_pct"]["p95"] != res_c["max_drawdown_pct"]["p95"]

    rets = [0.01, -0.005, 0.015, -0.012, 0.008, 0.004, -0.006, 0.02, -0.01, 0.005]
    bb_1 = run_monte_carlo(
        method="block_bootstrap",
        num_paths=1200,
        seed=77,
        initial_cash=10_000.0,
        period_returns=rets,
        block_size=3,
    )
    bb_2 = run_monte_carlo(
        method="block_bootstrap",
        num_paths=1200,
        seed=77,
        initial_cash=10_000.0,
        period_returns=rets,
        block_size=3,
    )
    assert bb_1 == bb_2
    assert len(bb_1["fan_curve"]) == len(rets) + 1

    fills = [
        {"side": "BUY", "raw_price": "50000", "qty": "0.1", "fee": "5.0", "realized_pnl": "0"},
        {"side": "SELL", "raw_price": "51000", "qty": "0.1", "fee": "5.1", "realized_pnl": "100"},
    ]
    slip_res = run_monte_carlo(
        method="slippage_sensitivity",
        num_paths=100,
        seed=42,
        initial_cash=10_000.0,
        trades=fills,
        slippage_grid_bps=[0.0, 5.0, 15.0, 30.0],
    )
    equities = [pt["final_equity"] for pt in slip_res["slippage_curve"]]
    assert equities == sorted(equities, reverse=True)
    assert equities[0] > equities[-1]


def test_monte_carlo_quantile_dict_maps_p5_to_the_5th_percentile() -> None:
    arr = np.arange(1, 101, dtype=np.float64)
    q = _quantiles_dict(arr)
    assert q["p5"] == round(float(np.percentile(arr, 5)), 4)
    assert q["p95"] == round(float(np.percentile(arr, 95)), 4)
    assert q["p5"] < q["p25"] < q["p50"] < q["p75"] < q["p95"]


def test_efficient_frontier_matches_analytical_two_asset_min_variance() -> None:
    # Uncorrelated daily return fixture with known exact variance Ratio
    r1 = np.array([0.02, -0.01, 0.02, -0.01, 0.02, -0.01, 0.02, -0.01], dtype=np.float64)
    r2 = np.array([0.01, 0.01, -0.01, -0.01, 0.01, 0.01, -0.01, -0.01], dtype=np.float64)
    mat = np.column_stack([r1, r2])
    out = run_efficient_frontier(["BTCUSDT", "ETHUSDT"], mat, num_points=10, seed=42)

    cov_mat = np.cov(mat, rowvar=False, ddof=1) * 365.0
    s1_sq, s2_sq, s12 = cov_mat[0, 0], cov_mat[1, 1], cov_mat[0, 1]
    exact_w1 = float((s2_sq - s12) / (s1_sq + s2_sq - 2.0 * s12))

    min_var = out["min_variance"]
    assert min_var["weights"]["BTCUSDT"] == pytest.approx(exact_w1, abs=1e-4)
    assert min_var["weights"]["ETHUSDT"] == pytest.approx(1.0 - exact_w1, abs=1e-4)
    assert abs(sum(min_var["weights"].values()) - 1.0) < 1e-5
    assert out["max_sharpe"]["sharpe_ratio"] >= min_var["sharpe_ratio"] - 1e-6


def test_duckdb_multi_asset_sql_join_loads_aligned_returns(tmp_path: Path) -> None:
    t0 = datetime(2025, 1, 1, 0, 0, tzinfo=UTC)
    for sym, base, slope in [("BTCUSDT", 40_000.0, 120.0), ("ETHUSDT", 2_200.0, 15.0)]:
        rows_ts = [t0 + timedelta(hours=i) for i in range(24 * 6)]
        closes = [base + slope * (i // 24) + (i % 5) * 3.0 for i in range(len(rows_ts))]
        df = pl.DataFrame(
            {
                "ts": rows_ts,
                "open": closes,
                "high": closes,
                "low": closes,
                "close": closes,
                "volume": [1.0] * len(rows_ts),
                "quote_volume": closes,
                "trade_count": [1] * len(rows_ts),
            }
        ).select(CANDLE_COLUMNS)
        atomic_write_parquet(
            df, raw_month_parquet_path(tmp_path, sym, "2025-01", venue=VENUE_BINANCE_SPOT)
        )

    syms, dates, mat = load_multi_asset_daily_returns(tmp_path, ["BTCUSDT", "ETHUSDT"])
    assert syms == ["BTCUSDT", "ETHUSDT"]
    assert len(dates) == 5
    assert mat.shape == (5, 2)
    res = run_efficient_frontier(syms, mat, num_points=8, seed=11)
    assert len(res["frontier_points"]) == 8


def test_ast_allowlist_and_subprocess_rlimits() -> None:
    safe_code = (
        "import polars as pl\n"
        "def generate_signals(df, params):\n"
        "    return df.select(pl.lit(1).alias('signal'))\n"
    )
    assert check_strategy_ast(safe_code) == []

    bad_sources = [
        "import urllib.request\ndef generate_signals(df, params): return df",
        "import numpy as np\ndef generate_signals(df, params): return np.fromfile('/etc/passwd')",
        "def generate_signals(df, params): return ().__class__.__base__.__subclasses__()",
        "def generate_signals(df, params): return df.with_columns(pl.col('close').shift(-1))",
    ]
    for src in bad_sources:
        assert len(check_strategy_ast(src)) > 0

    # Output byte cap enforcement
    proc = subprocess.Popen(
        [sys.executable, "-c", "print('X' * 50000)"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    out, _err, truncated = read_capped_streams(proc, max_bytes=1024)
    proc.wait(timeout=5)
    assert truncated is True
    assert len(out) == 1024

    # RLIMIT_AS Polars/NumPy compatibility check (generous virtual arena works; verify import)
    rlimit_proc = subprocess.run(
        [sys.executable, "-c", "import numpy, polars; print(polars.__version__)"],
        preexec_fn=make_rlimit_preexec(cpu_seconds=10, memory_mb=4096),
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert rlimit_proc.returncode == 0


def test_script_crud_and_fenced_research_queue_e2e(
    pg_env: tuple[sessionmaker[Session], Path],
) -> None:
    factory, data_dir = pg_env
    # Also create ETHUSDT 2024-01 Parquet so Efficient Frontier joins BTCUSDT & ETHUSDT
    t0 = datetime(2024, 1, 1, 0, 0, tzinfo=UTC)
    eth_df = pl.DataFrame(
        {
            "ts": [t0 + timedelta(hours=i) for i in range(24 * 5)],
            "open": [2200.0 + i for i in range(24 * 5)],
            "high": [2205.0 + i for i in range(24 * 5)],
            "low": [2195.0 + i for i in range(24 * 5)],
            "close": [2202.0 + (i % 7) * 5.0 for i in range(24 * 5)],
            "volume": [10.0] * (24 * 5),
            "quote_volume": [22020.0] * (24 * 5),
            "trade_count": [5] * (24 * 5),
        }
    ).select(CANDLE_COLUMNS)
    atomic_write_parquet(
        eth_df, raw_month_parquet_path(data_dir, "ETHUSDT", "2024-01", venue=VENUE_BINANCE_SPOT)
    )
    # Expand BTCUSDT fixture to cover 5 distinct UTC days as well
    btc_df = pl.DataFrame(
        {
            "ts": [t0 + timedelta(hours=i) for i in range(24 * 5)],
            "open": [42000.0 + i * 10.0 for i in range(24 * 5)],
            "high": [42010.0 + i * 10.0 for i in range(24 * 5)],
            "low": [41990.0 + i * 10.0 for i in range(24 * 5)],
            "close": [42005.0 + (i % 5) * 40.0 + i * 5.0 for i in range(24 * 5)],
            "volume": [2.0] * (24 * 5),
            "quote_volume": [84010.0] * (24 * 5),
            "trade_count": [10] * (24 * 5),
        }
    ).select(CANDLE_COLUMNS)
    atomic_write_parquet(
        btc_df, raw_month_parquet_path(data_dir, "BTCUSDT", "2024-01", venue=VENUE_BINANCE_SPOT)
    )

    app = create_app(
        AppConfig(
            database_url=TEST_SA_URL,
            data_dir=data_dir,
            enable_upstream_ws=False,
            seed_on_startup=False,
        )
    )
    with TestClient(app) as client:
        # 1. Script validation & CRUD (built-in cannot be deleted)
        bad_val = client.post(
            "/api/scripts/validate",
            json={"source_code": "import os\ndef generate_signals(df, params): return df"},
        )
        assert bad_val.status_code == 200
        assert bad_val.json()["valid"] is False

        del_builtin = client.delete("/api/scripts/sma_crossover")
        assert del_builtin.status_code == 403

        custom_code = (
            "import polars as pl\n"
            "def generate_signals(df, params):\n"
            "    return df.with_columns(\n"
            "        pl.when(pl.col('close') > pl.col('close').rolling_mean(3).shift(1))\n"
            "        .then(1).otherwise(-1).alias('signal')\n"
            "    )\n"
        )
        created = client.post(
            "/api/scripts",
            json={"name": "Fast Mean Break", "description": "Test", "source_code": custom_code},
        )
        assert created.status_code == 201
        script_id = created.json()["id"]

        # 2. Run backtest using custom user script
        bt_res = client.post(
            "/api/backtests",
            json={
                "symbols": ["BTCUSD"],
                "interval": "1h",
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-01-05T23:00:00Z",
                "script_id": script_id,
                "params": {},
            },
        )
        assert bt_res.status_code == 202
        bt_run_id = bt_res.json()["run_id"]
        assert run_one_job(factory, data_dir=data_dir) == bt_run_id
        assert client.get(f"/api/backtests/{bt_run_id}").json()["status"] == "succeeded"

        # 3. Enqueue Monte Carlo via fenced queue on backtest result
        mc_res = client.post(
            "/api/research/monte-carlo",
            json={
                "source_run_id": bt_run_id,
                "method": "block_bootstrap",
                "num_paths": 200,
                "seed": 42,
            },
        )
        assert mc_res.status_code == 202
        mc_run_id = mc_res.json()["run_id"]
        assert run_one_job(factory, data_dir=data_dir) == mc_run_id
        mc_art = client.get(f"/api/research/{mc_run_id}/artifacts")
        assert mc_art.status_code == 200
        assert mc_art.json()["result"]["num_paths"] == 200

        # 4. Enqueue Efficient Frontier via DuckDB SQL join + SciPy in fenced queue
        ef_res = client.post(
            "/api/research/efficient-frontier",
            json={
                "symbols": ["BTCUSD", "ETHUSDT"],
                "start": "2024-01-01T00:00:00Z",
                "end": "2024-01-05T23:00:00Z",
                "seed": 42,
            },
        )
        assert ef_res.status_code == 202
        ef_run_id = ef_res.json()["run_id"]
        assert run_one_job(factory, data_dir=data_dir) == ef_run_id
        ef_art = client.get(f"/api/research/{ef_run_id}/artifacts")
        assert ef_art.status_code == 200
        assert len(ef_art.json()["result"]["frontier_points"]) == 25

        # Cleanup custom script
        assert client.delete(f"/api/scripts/{script_id}").status_code == 200


def test_market_candles_rest_fallback_for_registered_futures_and_spot(
    pg_env: tuple[sessionmaker[Session], Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import httpx

    from quant_engine.data import fetch_rest_candles

    def _mock_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["symbol"] in ("FETUSDT", "SOLUSDT")
        if "futures" in str(request.url) or "fapi" in str(request.url):
            assert request.url.path == "/fapi/v1/klines"
        else:
            assert request.url.path == "/api/v3/klines"
        t0_ms = 1_735_689_600_000
        rows = [
            [
                t0_ms + i * 3_600_000,
                "1.20",
                "1.25",
                "1.18",
                "1.22",
                "500.0",
                t0_ms + (i + 1) * 3_600_000 - 1,
                "610.0",
                42,
                "250.0",
                "305.0",
                "0",
            ]
            for i in range(5)
        ]
        return httpx.Response(200, json=rows)

    with httpx.Client(transport=httpx.MockTransport(_mock_handler)) as mock_client:
        df_fut = fetch_rest_candles(
            "FETUSDT", interval="1h", venue="binance_futures", client=mock_client
        )
        assert df_fut.height == 5

    _factory, data_dir = pg_env
    fake_rows = df_fut
    monkeypatch.setattr("api.market_candle_query.fetch_rest_candles", lambda *a, **kw: fake_rows)
    app = create_app(
        AppConfig(
            database_url=TEST_SA_URL,
            data_dir=data_dir,
            enable_upstream_ws=False,
            enable_upstream_rest=True,
            seed_on_startup=False,
        )
    )
    with TestClient(app) as client:
        reg = client.post(
            "/api/instruments/register",
            json={
                "symbol": "FETUSDT",
                "displayName": "Fetch.ai",
                "tickSize": 0.001,
                "market": "futures",
            },
        )
        assert reg.status_code == 200
        res = client.get("/api/market/candles?symbol=FETUSDT&interval=1h&limit=100")
        assert res.status_code == 200
        assert len(res.json()["candles"]) == 5


def test_efficient_frontier_rest_fallback_without_pyarrow(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    t0 = datetime(2025, 1, 1, 0, 0, tzinfo=UTC)

    def _fake_rest(sym: str, **_kw: object) -> pl.DataFrame:
        base = 40000.0 if sym == "BTCUSDT" else 2200.0
        step = 100.0 if sym == "BTCUSDT" else 25.0
        rows_ts = [t0 + timedelta(days=i) for i in range(6)]
        closes = [base + step * i + (i % 2) * 15.0 for i in range(6)]
        return pl.DataFrame(
            {
                "ts": rows_ts,
                "open": closes,
                "high": closes,
                "low": closes,
                "close": closes,
                "volume": [10.0] * 6,
                "quote_volume": closes,
                "trade_count": [5] * 6,
            }
        ).select(CANDLE_COLUMNS)

    monkeypatch.setattr("quant_engine.research.efficient_frontier.fetch_rest_candles", _fake_rest)
    syms, dates, mat = load_multi_asset_daily_returns(
        tmp_path, ["BTCUSDT", "ETHUSDT"], allow_rest_fallback=True
    )
    assert syms == ["BTCUSDT", "ETHUSDT"]
    assert len(dates) == 5
    assert mat.shape == (5, 2)
