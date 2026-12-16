"""Isolated child subprocess runner executing a claimed backtest without DB/broker secrets."""

from __future__ import annotations

import argparse
import json
import os
from dataclasses import asdict
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import polars as pl

from quant_engine.backtest import (
    assert_symbol_in_universe_at_start,
    run_futures_backtest,
    run_on_bar_backtest,
    run_vectorized_backtest,
    save_backtest_artifacts,
    verify_vectorized_prefix_canary,
)
from quant_engine.data import fetch_rest_candles, load_candles
from quant_engine.data.futures_data import (
    assert_futures_prerequisites,
    futures_symbol_dir,
    load_futures_brackets,
)
from quant_engine.execution import InstrumentSpec
from quant_sdk.safety import validate_strategy_ast
from quant_sdk.strategies.sma_crossover import SmaCrossoverStrategy, generate_signals
from worker.research_runner import run_research_payload


def _run_payload(payload: dict[str, Any]) -> dict[str, Any]:
    job_type = str(payload.get("job_type", "backtest"))
    if job_type in ("monte_carlo", "efficient_frontier"):
        return run_research_payload(payload)

    run_id = str(payload["run_id"])
    data_dir = Path(str(payload["data_dir"]))
    script_id = str(payload["script_id"])
    source_code = str(payload["source_code"])
    mode = str(payload.get("mode", "on_bar"))
    venue = str(payload["venue"])
    venue_symbol = str(payload["venue_symbol"])
    interval = str(payload["interval"])
    start_ts = datetime.fromisoformat(str(payload["start_ts"])).astimezone(UTC)
    end_ts = datetime.fromisoformat(str(payload["end_ts"])).astimezone(UTC)
    params = dict(payload.get("params", {}))
    initial_cash = Decimal(str(payload.get("initial_cash", "10000")))

    validate_strategy_ast(source_code)

    df = load_candles(
        data_dir,
        venue_symbol,
        interval=interval,
        venue=venue,
        start_ts=start_ts,
        end_ts=end_ts,
    )
    used_rest_fallback = False
    if df.is_empty() and "PYTEST_CURRENT_TEST" not in os.environ:
        df = fetch_rest_candles(
            venue_symbol,
            interval=interval,
            venue=venue,
            limit=1000,
            start_ms=int(start_ts.timestamp() * 1000),
            end_ms=int(end_ts.timestamp() * 1000),
        )
        if df.is_empty():
            df = fetch_rest_candles(venue_symbol, interval=interval, venue=venue, limit=1000)
        used_rest_fallback = not df.is_empty()
    if df.is_empty():
        raise ValueError(f"No candles available for {venue}:{venue_symbol} {interval}")

    if payload.get("enforce_universe", True) and not used_rest_fallback:
        assert_symbol_in_universe_at_start(data_dir, venue_symbol, start_ts, venue=venue)

    instrument = InstrumentSpec(
        venue=venue,
        venue_symbol=venue_symbol,
        tick_size=Decimal(str(payload["tick_size"])),
        step_size=Decimal(str(payload["step_size"])),
        min_notional=Decimal(str(payload["min_notional"])),
        taker_fee_bps=Decimal(str(payload.get("taker_fee_bps", "10"))),
        slippage_bps=Decimal(str(payload.get("slippage_bps", "1"))),
    )

    if venue == "binance_futures":
        if script_id != "sma_crossover":
            raise ValueError("USDⓈ-M Futures backtests currently require built-in 'sma_crossover'")
        assert_futures_prerequisites(data_dir, venue_symbol)
        fdir = futures_symbol_dir(data_dir, venue_symbol)
        funding_df = pl.read_parquet(fdir / "funding.parquet")
        mark_df = pl.read_parquet(fdir / "mark_candles.parquet")
        brackets = load_futures_brackets(data_dir, venue_symbol)
        result = run_futures_backtest(
            df,
            SmaCrossoverStrategy(params),
            instrument,
            funding_df=funding_df,
            mark_df=mark_df,
            brackets=brackets,
            leverage=int(params.get("leverage", 5)),
            initial_cash=initial_cash,
            params=params,
            run_id=run_id,
        )
    elif script_id == "sma_crossover":
        if mode == "vectorized":
            result = run_vectorized_backtest(
                df,
                generate_signals,
                instrument,
                initial_cash=initial_cash,
                params=params,
                run_id=run_id,
            )
        else:
            result = run_on_bar_backtest(
                df,
                SmaCrossoverStrategy(params),
                instrument,
                initial_cash=initial_cash,
                params=params,
                run_id=run_id,
            )
    else:
        namespace: dict[str, Any] = {}
        exec(compile(source_code, f"{script_id}.py", "exec"), namespace)  # noqa: S102
        gen_fn = namespace.get("generate_signals")
        if not callable(gen_fn):
            raise ValueError(f"Script '{script_id}' has no callable generate_signals(df, params)")
        if df.height >= 25:
            verify_vectorized_prefix_canary(df, gen_fn, params=params)
        result = run_vectorized_backtest(
            df,
            gen_fn,
            instrument,
            initial_cash=initial_cash,
            params=params,
            run_id=run_id,
        )

    save_backtest_artifacts(
        data_dir,
        result,
        strategy_source=source_code,
        metadata={
            "script_id": script_id,
            "mode": mode,
            "venue": venue,
            "venue_symbol": venue_symbol,
            "interval": interval,
            "start_ts": start_ts.isoformat(),
            "end_ts": end_ts.isoformat(),
            "params": params,
            "initial_cash": str(initial_cash),
        },
    )
    return {"metrics": asdict(result.metrics)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Isolated backtest job runner")
    parser.add_argument("--input", required=True, help="Input job JSON path")
    parser.add_argument("--output", required=True, help="Output metrics JSON path")
    args = parser.parse_args()

    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    out = _run_payload(payload)
    Path(args.output).write_text(json.dumps(out, allow_nan=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
