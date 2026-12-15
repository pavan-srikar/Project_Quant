"""CLI entrypoint (`quant`) for Phase 1 historical data download and resampling queries."""

from __future__ import annotations

import argparse
import inspect
import json
from collections.abc import Sequence
from dataclasses import asdict
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import polars as pl

from quant_engine.backtest import (
    assert_symbol_in_universe_at_start,
    run_on_bar_backtest,
    run_vectorized_backtest,
    save_backtest_artifacts,
)
from quant_engine.data import (
    CLEANER_VERSION,
    TIMEFRAMES,
    VENUE_BINANCE_SPOT,
    download_months_range,
    ensure_cleaned_month,
    fetch_rest_klines_tail,
    load_candles,
    scan_monthly_parquets,
    validate_venue_symbol,
)
from quant_engine.data.contracts import ONE_MINUTE_MS
from quant_engine.execution import InstrumentSpec
from quant_sdk.safety import validate_strategy_ast
from quant_sdk.strategies import sma_crossover


def _parse_iso_utc(value: str | None) -> datetime | None:
    if value is None:
        return None
    normalized = value.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _cmd_download(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir)
    entries = download_months_range(
        args.symbol,
        args.start,
        args.end,
        data_dir=data_dir,
        force=args.force,
    )
    if args.clean:
        for entry in entries:
            ensure_cleaned_month(
                data_dir,
                entry.venue_symbol,
                entry.month,
                cleaner_version=CLEANER_VERSION,
                venue=entry.venue,
                force=args.force,
            )

    summary = [entry.model_dump() for entry in entries]
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        for entry in entries:
            print(
                f"{entry.venue}:{entry.venue_symbol} {entry.month} -> "
                f"{entry.bar_count} bars (gaps={entry.gap_count}, sha256={entry.sha256[:12]})"
            )
    return 0


def _cmd_query(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir)
    start_ts = _parse_iso_utc(args.start)
    end_ts = _parse_iso_utc(args.end)

    tail_df: pl.DataFrame | None = None
    if args.include_tail:
        archive_lf = scan_monthly_parquets(
            data_dir,
            args.symbol,
            venue=VENUE_BINANCE_SPOT,
            cleaned=not args.raw,
        )
        max_row = archive_lf.select(pl.col("ts").max().alias("max_ts")).collect()
        max_ts = max_row.item(0, "max_ts") if max_row.height > 0 else None
        if isinstance(max_ts, datetime):
            tail_start_ms = int(max_ts.timestamp() * 1000) + ONE_MINUTE_MS
        elif start_ts is not None:
            tail_start_ms = int(start_ts.timestamp() * 1000)
        else:
            now_dt = datetime.now(tz=UTC)
            tail_start_ms = int(
                datetime(now_dt.year, now_dt.month, 1, tzinfo=UTC).timestamp() * 1000
            )
        tail_end_ms = int(end_ts.timestamp() * 1000) if end_ts is not None else None
        tail_df = fetch_rest_klines_tail(args.symbol, start_ms=tail_start_ms, end_ms=tail_end_ms)

    df = load_candles(
        data_dir,
        args.symbol,
        interval=args.interval,
        start_ts=start_ts,
        end_ts=end_ts,
        cleaned=not args.raw,
        tail_df=tail_df,
    )

    if args.json:
        rows = df.tail(args.limit).to_dicts() if args.limit > 0 else df.to_dicts()
        for row in rows:
            if isinstance(row.get("ts"), datetime):
                row["ts"] = row["ts"].isoformat()
        payload = {
            "symbol": args.symbol.upper(),
            "interval": args.interval,
            "total_bars": df.height,
            "rows": rows,
        }
        print(json.dumps(payload, indent=2))
    else:
        print(f"symbol={args.symbol.upper()} interval={args.interval} bars={df.height}")
        if df.height > 0:
            preview = df.tail(args.limit) if args.limit > 0 else df
            print(preview)
    return 0


def _cmd_backtest(args: argparse.Namespace) -> int:
    if args.strategy != "sma_crossover":
        raise ValueError(f"Unsupported built-in strategy '{args.strategy}'")

    data_dir = Path(args.data_dir)
    sym = validate_venue_symbol(args.symbol)
    start_ts = _parse_iso_utc(args.start)
    end_ts = _parse_iso_utc(args.end)
    parsed_params = json.loads(args.params) if args.params else {}
    if not isinstance(parsed_params, dict):
        raise ValueError("--params must be a JSON object")
    params: dict[str, Any] = parsed_params

    df = load_candles(
        data_dir,
        sym,
        interval=args.interval,
        start_ts=start_ts,
        end_ts=end_ts,
        cleaned=not args.raw,
    )
    if df.is_empty():
        raise ValueError(f"No candles found for {sym} {args.interval}")

    effective_start = start_ts or df.get_column("ts").min()
    if not isinstance(effective_start, datetime):
        raise ValueError("Unable to determine backtest start timestamp")

    if not args.skip_universe_check:
        assert_symbol_in_universe_at_start(data_dir, sym, effective_start)

    strategy_file = inspect.getsourcefile(sma_crossover)
    if strategy_file is None:
        raise RuntimeError("Unable to locate strategy source file")
    strategy_source = Path(strategy_file).read_text(encoding="utf-8")
    validate_strategy_ast(strategy_source)

    instrument = InstrumentSpec(
        venue=VENUE_BINANCE_SPOT,
        venue_symbol=sym,
        tick_size=Decimal(args.tick_size),
        step_size=Decimal(args.step_size),
        min_notional=Decimal(args.min_notional),
    )
    initial_cash = Decimal(args.initial_cash)
    if args.mode == "on_bar":
        strategy = sma_crossover.SmaCrossoverStrategy(params)
        result = run_on_bar_backtest(
            df, strategy, instrument, initial_cash=initial_cash, params=params
        )
    else:
        result = run_vectorized_backtest(
            df, sma_crossover.generate_signals, instrument, initial_cash=initial_cash, params=params
        )

    effective_end = end_ts or df.get_column("ts").max()
    artifact_dir = save_backtest_artifacts(
        data_dir,
        result,
        strategy_source=strategy_source,
        metadata={
            "strategy": args.strategy,
            "mode": args.mode,
            "venue": VENUE_BINANCE_SPOT,
            "venue_symbol": sym,
            "interval": args.interval,
            "start_ts": effective_start.isoformat(),
            "end_ts": effective_end.isoformat() if isinstance(effective_end, datetime) else None,
            "params": params,
            "initial_cash": str(initial_cash),
        },
    )

    payload = {
        "run_id": result.run_id,
        "artifact_dir": str(artifact_dir),
        "metrics": asdict(result.metrics),
    }
    if args.json:
        print(json.dumps(payload, indent=2))
    else:
        print(
            f"run_id={result.run_id} fills={result.metrics.total_fills} "
            f"final_equity={result.metrics.final_equity:.2f} "
            f"sharpe={result.metrics.sharpe_ratio:.3f} artifacts={artifact_dir}"
        )
    return 0


def build_parser() -> argparse.ArgumentParser:
    """Construct the CLI argument parser."""
    parser = argparse.ArgumentParser(prog="quant", description="Project Quant CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    dl = sub.add_parser("download", help="Download Binance Vision Spot monthly 1m archives")
    dl.add_argument("--symbol", required=True, help="Canonical venue symbol (e.g. BTCUSDT)")
    dl.add_argument("--start", required=True, help="Start month YYYY-MM")
    dl.add_argument("--end", required=True, help="End month YYYY-MM")
    dl.add_argument("--data-dir", default="data", help="Parquet lake root directory")
    dl.add_argument("--force", action="store_true", help="Re-download existing monthly archives")
    dl.add_argument("--clean", action="store_true", help="Also build cleaned Parquet cache")
    dl.add_argument("--json", action="store_true", help="Emit JSON output")
    dl.set_defaults(handler=_cmd_download)

    q = sub.add_parser("query", help="Query and resample candles from the Parquet lake")
    q.add_argument("--symbol", required=True, help="Canonical venue symbol (e.g. BTCUSDT)")
    q.add_argument("--interval", required=True, choices=TIMEFRAMES, help="Target candle timeframe")
    q.add_argument("--start", default=None, help="Optional inclusive UTC ISO start")
    q.add_argument("--end", default=None, help="Optional inclusive UTC ISO end")
    q.add_argument("--data-dir", default="data", help="Parquet lake root directory")
    q.add_argument("--raw", action="store_true", help="Read raw 1m archives instead of cleaned")
    q.add_argument(
        "--include-tail", action="store_true", help="Merge current-month Binance REST tail"
    )
    q.add_argument("--limit", type=int, default=10, help="Number of trailing rows to display")
    q.add_argument("--json", action="store_true", help="Emit JSON output")
    q.set_defaults(handler=_cmd_query)

    bt = sub.add_parser("backtest", help="Run a Spot long-only backtest and save artifacts")
    bt.add_argument("--strategy", default="sma_crossover", help="Built-in vetted strategy name")
    bt.add_argument("--symbol", required=True, help="Canonical venue symbol (e.g. BTCUSDT)")
    bt.add_argument("--interval", required=True, choices=TIMEFRAMES, help="Bar timeframe")
    bt.add_argument("--start", default=None, help="Optional inclusive UTC ISO start")
    bt.add_argument("--end", default=None, help="Optional inclusive UTC ISO end")
    bt.add_argument("--initial-cash", default="10000", help="Starting USDT cash")
    bt.add_argument("--params", default=None, help="Optional JSON strategy parameter object")
    bt.add_argument("--mode", choices=("on_bar", "vectorized"), default="on_bar")
    bt.add_argument("--tick-size", default="0.01")
    bt.add_argument("--step-size", default="0.00001")
    bt.add_argument("--min-notional", default="10")
    bt.add_argument("--data-dir", default="data", help="Parquet lake root directory")
    bt.add_argument("--raw", action="store_true", help="Use raw 1m bars instead of cleaned")
    bt.add_argument("--skip-universe-check", action="store_true")
    bt.add_argument("--json", action="store_true", help="Emit JSON output")
    bt.set_defaults(handler=_cmd_backtest)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Run the `quant` CLI entrypoint."""
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    handler = args.handler
    result: int = handler(args)
    return result


if __name__ == "__main__":
    raise SystemExit(main())
