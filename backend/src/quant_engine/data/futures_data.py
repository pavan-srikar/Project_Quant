"""USDⓈ-M Futures funding rates and mark/premium index kline ingestion."""

from __future__ import annotations

import json
import os
import tempfile
from dataclasses import asdict
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
import polars as pl

from quant_engine.data.contracts import normalize_epoch_ms, validate_venue_symbol
from quant_engine.data.futures_brackets import (
    DEFAULT_UM_BRACKETS,
    assert_futures_prerequisites,
    compute_maintenance_margin,
    futures_symbol_dir,
    load_futures_brackets,
)
from quant_engine.data.futures_models import FuturesDataMissingError, MarginBracket

BINANCE_FAPI_URL = "https://fapi.binance.com"

__all__ = [
    "BINANCE_FAPI_URL",
    "DEFAULT_UM_BRACKETS",
    "FuturesDataMissingError",
    "MarginBracket",
    "assert_futures_prerequisites",
    "compute_maintenance_margin",
    "fetch_futures_funding_rates",
    "fetch_futures_mark_klines",
    "fetch_futures_premium_klines",
    "futures_symbol_dir",
    "ingest_futures_data",
    "load_futures_brackets",
]


def _atomic_write_parquet(df: pl.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".parquet", dir=path.parent)
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        df.write_parquet(tmp_path)
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def _atomic_write_json(payload: Any, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=path.parent)
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def fetch_futures_funding_rates(
    venue_symbol: str,
    *,
    start_ms: int | None = None,
    end_ms: int | None = None,
    limit: int = 1000,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_FAPI_URL,
) -> pl.DataFrame:
    sym = validate_venue_symbol(venue_symbol)
    params: dict[str, str | int] = {"symbol": sym, "limit": min(max(limit, 1), 1000)}
    if start_ms is not None:
        params["startTime"] = start_ms
    if end_ms is not None:
        params["endTime"] = end_ms
    owns = client is None
    http = client or httpx.Client(timeout=5.0)
    try:
        resp = http.get(f"{base_url.rstrip('/')}/fapi/v1/fundingRate", params=params)
        resp.raise_for_status()
        rows = resp.json()
    finally:
        if owns:
            http.close()
    if not rows:
        return pl.DataFrame(
            schema={
                "ts": pl.Datetime("ms", "UTC"),
                "funding_rate": pl.Float64,
                "mark_price": pl.Float64,
            }
        )
    ts_list = [
        datetime.fromtimestamp(normalize_epoch_ms(int(r["fundingTime"])) / 1000.0, tz=UTC)
        for r in rows
    ]
    return pl.DataFrame(
        {
            "ts": ts_list,
            "funding_rate": [float(r["fundingRate"]) for r in rows],
            "mark_price": [float(r.get("markPrice") or 0.0) for r in rows],
        }
    ).sort("ts")


def _fetch_index_klines(
    path: str,
    venue_symbol: str,
    *,
    interval: str = "1h",
    start_ms: int | None = None,
    end_ms: int | None = None,
    limit: int = 1000,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_FAPI_URL,
) -> pl.DataFrame:
    sym = validate_venue_symbol(venue_symbol)
    params: dict[str, str | int] = {
        "symbol": sym,
        "interval": interval,
        "limit": min(max(limit, 1), 1500),
    }
    if start_ms is not None:
        params["startTime"] = start_ms
    if end_ms is not None:
        params["endTime"] = end_ms
    owns = client is None
    http = client or httpx.Client(timeout=5.0)
    try:
        resp = http.get(f"{base_url.rstrip('/')}{path}", params=params)
        resp.raise_for_status()
        rows = resp.json()
    finally:
        if owns:
            http.close()
    if not rows:
        return pl.DataFrame(
            schema={
                "ts": pl.Datetime("ms", "UTC"),
                "open": pl.Float64,
                "high": pl.Float64,
                "low": pl.Float64,
                "close": pl.Float64,
            }
        )
    return pl.DataFrame(
        {
            "ts": [
                datetime.fromtimestamp(normalize_epoch_ms(int(r[0])) / 1000.0, tz=UTC) for r in rows
            ],
            "open": [float(r[1]) for r in rows],
            "high": [float(r[2]) for r in rows],
            "low": [float(r[3]) for r in rows],
            "close": [float(r[4]) for r in rows],
        }
    ).sort("ts")


def fetch_futures_mark_klines(
    venue_symbol: str,
    *,
    interval: str = "1h",
    start_ms: int | None = None,
    end_ms: int | None = None,
    limit: int = 1000,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_FAPI_URL,
) -> pl.DataFrame:
    return _fetch_index_klines(
        "/fapi/v1/markPriceKlines",
        venue_symbol,
        interval=interval,
        start_ms=start_ms,
        end_ms=end_ms,
        limit=limit,
        client=client,
        base_url=base_url,
    )


def fetch_futures_premium_klines(
    venue_symbol: str,
    *,
    interval: str = "1h",
    start_ms: int | None = None,
    end_ms: int | None = None,
    limit: int = 1000,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_FAPI_URL,
) -> pl.DataFrame:
    return _fetch_index_klines(
        "/fapi/v1/premiumIndexKlines",
        venue_symbol,
        interval=interval,
        start_ms=start_ms,
        end_ms=end_ms,
        limit=limit,
        client=client,
        base_url=base_url,
    )


def ingest_futures_data(
    data_dir: Path,
    venue_symbol: str,
    *,
    interval: str = "1h",
    start_ms: int | None = None,
    end_ms: int | None = None,
    brackets: tuple[MarginBracket, ...] = DEFAULT_UM_BRACKETS,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_FAPI_URL,
) -> dict[str, Any]:
    """Ingest funding rates, mark/premium index klines, and maintenance-margin brackets."""
    sym_dir = futures_symbol_dir(data_dir, venue_symbol)
    funding_df = fetch_futures_funding_rates(
        venue_symbol, start_ms=start_ms, end_ms=end_ms, client=client, base_url=base_url
    )
    mark_df = fetch_futures_mark_klines(
        venue_symbol,
        interval=interval,
        start_ms=start_ms,
        end_ms=end_ms,
        client=client,
        base_url=base_url,
    )
    premium_df = fetch_futures_premium_klines(
        venue_symbol,
        interval=interval,
        start_ms=start_ms,
        end_ms=end_ms,
        client=client,
        base_url=base_url,
    )
    _atomic_write_parquet(funding_df, sym_dir / "funding.parquet")
    _atomic_write_parquet(mark_df, sym_dir / "mark_candles.parquet")
    _atomic_write_parquet(premium_df, sym_dir / "premium_candles.parquet")
    _atomic_write_json(
        [
            {k: str(v) if isinstance(v, Decimal) else v for k, v in asdict(b).items()}
            for b in brackets
        ],
        sym_dir / "brackets.json",
    )
    return {
        "venue_symbol": validate_venue_symbol(venue_symbol),
        "funding_rows": funding_df.height,
        "mark_rows": mark_df.height,
        "premium_rows": premium_df.height,
        "bracket_tiers": len(brackets),
    }
