"""Isolated worker handlers for Phase 5 research jobs (Monte Carlo & Efficient Frontier)."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from quant_engine.research import (
    AssetSeriesSpec,
    build_alignment_metadata,
    load_mixed_asset_daily_returns,
    load_multi_asset_daily_returns,
    run_efficient_frontier,
    run_monte_carlo,
)


def run_research_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Execute monte_carlo or efficient_frontier inside the fenced worker subprocess."""
    job_type = str(payload["job_type"])
    run_id = str(payload["run_id"])
    data_dir = Path(str(payload["data_dir"]))
    params = dict(payload.get("params", {}))
    seed = int(payload.get("seed") or params.get("seed") or 42)
    artifact_dir = data_dir / "backtests" / run_id
    artifact_dir.mkdir(parents=True, exist_ok=True)

    if job_type == "monte_carlo":
        source_run_id = str(params["source_run_id"])
        source_dir = data_dir / "backtests" / source_run_id
        trades_path = source_dir / "trades.json"
        eq_path = source_dir / "equity_curve.json"
        if not trades_path.exists():
            raise ValueError(f"Source backtest '{source_run_id}' has no trades.json artifact")
        trades = json.loads(trades_path.read_text(encoding="utf-8"))
        eq_curve = json.loads(eq_path.read_text(encoding="utf-8")) if eq_path.exists() else []
        trade_pnls = [
            float(t["realized_pnl"]) - float(t["fee"])
            for t in trades
            if str(t.get("side", "")).upper() == "SELL"
        ]
        eq_vals = [float(pt["equity"]) for pt in eq_curve] if eq_curve else []
        period_returns = (
            [
                (eq_vals[i] / eq_vals[i - 1]) - 1.0
                for i in range(1, len(eq_vals))
                if eq_vals[i - 1] > 0
            ]
            if len(eq_vals) >= 2
            else []
        )
        initial_cash = float(eq_vals[0]) if eq_vals else float(params.get("initial_cash", 10_000.0))
        result = run_monte_carlo(
            method=str(params.get("method", "trade_reshuffle")),
            num_paths=int(params.get("num_paths", 1000)),
            seed=seed,
            initial_cash=initial_cash,
            trade_pnls=trade_pnls,
            period_returns=period_returns,
            block_size=int(params.get("block_size", 5)),
            trades=trades,
        )
    elif job_type == "efficient_frontier":
        venue = str(payload.get("venue", "binance_spot"))
        symbols = [str(s) for s in payload.get("venue_symbols", [])]
        raw_specs = payload.get("instrument_specs") or []
        alignment = str(params.get("alignment", "intersection"))
        start_ts = datetime.fromisoformat(str(payload["start_ts"])).astimezone(UTC)
        end_ts = datetime.fromisoformat(str(payload["end_ts"])).astimezone(UTC)
        allow_rest = False  # research runs only on downloaded local Parquet data

        venues = {str(item.get("venue", venue)) for item in raw_specs} if raw_specs else {venue}
        asset_classes = (
            {str(item.get("asset_class", "crypto")) for item in raw_specs}
            if raw_specs
            else {"crypto"}
        )
        use_mixed = len(venues) > 1 or asset_classes != {"crypto"} or alignment != "intersection"
        if use_mixed and raw_specs:
            specs = [
                AssetSeriesSpec(
                    venue=str(item["venue"]),
                    venue_symbol=str(item["venue_symbol"]),
                    asset_class=str(item.get("asset_class", "crypto")),
                )
                for item in raw_specs
            ]
            aligned = load_mixed_asset_daily_returns(
                data_dir,
                specs,
                start_ts=start_ts,
                end_ts=end_ts,
                alignment="calendar_ffill" if alignment == "calendar_ffill" else "intersection",
                allow_rest_fallback=allow_rest,
            )
            result = run_efficient_frontier(
                aligned.symbols,
                aligned.returns_matrix,
                risk_free=float(params.get("risk_free_rate", 0.0)),
                num_points=int(params.get("num_points", 25)),
                num_random=int(params.get("num_random", 200)),
                seed=seed,
                periods_per_year=aligned.periods_per_year,
            )
            result["alignment"] = build_alignment_metadata(aligned)
            result["start_date"] = aligned.dates[0]
            result["end_date"] = aligned.dates[-1]
        else:
            clean_syms, dates, mat = load_multi_asset_daily_returns(
                data_dir,
                symbols,
                start_ts=start_ts,
                end_ts=end_ts,
                venue=venue,
                allow_rest_fallback=allow_rest,
            )
            result = run_efficient_frontier(
                clean_syms,
                mat,
                risk_free=float(params.get("risk_free_rate", 0.0)),
                num_points=int(params.get("num_points", 25)),
                num_random=int(params.get("num_random", 200)),
                seed=seed,
            )
            result["start_date"] = dates[0]
            result["end_date"] = dates[-1]
    else:
        raise ValueError(f"Unsupported research job_type '{job_type}'")

    (artifact_dir / "research_result.json").write_text(
        json.dumps(result, indent=2, allow_nan=False), encoding="utf-8"
    )
    return {"metrics": result}
