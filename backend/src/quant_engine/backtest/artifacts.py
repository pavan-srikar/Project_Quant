"""Backtest artifact writer persisting strategy snapshot, curves, trades, and metrics."""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import asdict
from pathlib import Path
from typing import Any

from quant_engine import ENGINE_VERSION
from quant_engine.backtest.engine import BacktestResult
from quant_engine.data.contracts import CLEANER_VERSION

SDK_VERSION = "0.1.0"


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f".{path.name}.tmp.{os.getpid()}")
    try:
        with tmp_path.open("w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def save_backtest_artifacts(
    data_dir: Path,
    result: BacktestResult,
    *,
    strategy_source: str,
    metadata: dict[str, Any],
) -> Path:
    """Persist strategy.py snapshot, metrics, curves, and trades under data/backtests/{run_id}/."""
    artifact_dir = data_dir / "backtests" / result.run_id
    artifact_dir.mkdir(parents=True, exist_ok=True)

    _atomic_write_text(artifact_dir / "strategy.py", strategy_source)

    metrics_payload = asdict(result.metrics)
    _atomic_write_text(
        artifact_dir / "metrics.json",
        json.dumps(metrics_payload, indent=2, allow_nan=False) + "\n",
    )

    equity_payload = [
        {
            "ts": pt.ts.isoformat(),
            "equity": str(pt.equity),
            "cash": str(pt.cash),
        }
        for pt in result.equity_curve
    ]
    _atomic_write_text(
        artifact_dir / "equity_curve.json",
        json.dumps(equity_payload, indent=2, allow_nan=False) + "\n",
    )

    drawdown_payload = [
        {
            "ts": pt.ts.isoformat(),
            "drawdown_pct": pt.drawdown_pct,
        }
        for pt in result.equity_curve
    ]
    _atomic_write_text(
        artifact_dir / "drawdown_curve.json",
        json.dumps(drawdown_payload, indent=2, allow_nan=False) + "\n",
    )

    trades_payload = [
        {
            "fill_id": f.fill_id,
            "venue_symbol": f.venue_symbol,
            "side": f.side,
            "source": f.source,
            "time": f.time.isoformat(),
            "raw_price": str(f.raw_price),
            "fill_price": str(f.fill_price),
            "qty": str(f.qty),
            "notional": str(f.notional),
            "fee": str(f.fee),
            "realized_pnl": str(f.realized_pnl),
            "position_qty_after": str(f.position_qty_after),
            "avg_entry_after": str(f.avg_entry_after) if f.avg_entry_after is not None else None,
            "cash_after": str(f.cash_after),
        }
        for f in result.state.fills
    ]
    _atomic_write_text(artifact_dir / "trades.json", json.dumps(trades_payload, indent=2) + "\n")

    meta = {
        **metadata,
        "run_id": result.run_id,
        "strategy_source_hash": hashlib.sha256(strategy_source.encode("utf-8")).hexdigest(),
        "engine_version": ENGINE_VERSION,
        "cleaner_version": CLEANER_VERSION,
        "sdk_version": SDK_VERSION,
    }
    _atomic_write_text(artifact_dir / "manifest.json", json.dumps(meta, indent=2) + "\n")
    return artifact_dir
