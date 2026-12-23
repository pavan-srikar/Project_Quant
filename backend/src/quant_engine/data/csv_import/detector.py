"""Schema, timestamp-format, and timeframe inference for uploaded candle files."""

from __future__ import annotations

import re
from datetime import UTC
from statistics import median
from typing import Any

import polars as pl

from quant_engine.data.csv_import.mapper import _parse_single_ts

_HISTDATA_RE = re.compile(r"^\d{8}\s+\d{6}$")

_INTERVAL_TARGETS_SEC: tuple[tuple[str, int], ...] = (
    ("1m", 60),
    ("5m", 300),
    ("15m", 900),
    ("30m", 1800),
    ("1h", 3600),
    ("4h", 14400),
    ("1d", 86400),
    ("1w", 604800),
)

_COL_ALIASES: dict[str, tuple[str, ...]] = {
    "ts": ("ts", "timestamp", "datetime", "date_time", "time_utc", "open_time", "date", "time"),
    "date": ("date", "dt", "day"),
    "time": ("time", "tod"),
    "open": ("open", "o", "open_price"),
    "high": ("high", "h", "high_price"),
    "low": ("low", "l", "low_price"),
    "close": ("close", "c", "close_price", "last", "adj close", "adj_close"),
    "volume": ("volume", "vol", "tickvol", "tick_vol", "v", "base_volume"),
    "quote_volume": ("quote_volume", "quote_vol", "turnover", "value"),
    "trade_count": ("trade_count", "trades", "count", "number_of_trades"),
}


def _find_col(
    cols: list[str], targets: tuple[str, ...], *, exclude: set[str] | None = None
) -> str | None:
    lower_map = {c.lower().strip(): c for c in cols}
    skip = exclude or set()
    for alias in targets:
        match = lower_map.get(alias)
        if match is not None and match not in skip:
            return match
    return None


def suggest_column_mapping(columns: list[str]) -> dict[str, str | None]:
    """Guess canonical OHLCV column mapping including split MT4/MT5 Date+Time exports."""
    date_col = _find_col(columns, _COL_ALIASES["date"])
    time_col = _find_col(columns, _COL_ALIASES["time"])
    has_split = (
        date_col is not None
        and time_col is not None
        and date_col != time_col
        and _find_col(columns, ("timestamp", "datetime", "date_time", "open_time", "ts")) is None
    )
    ts_col = None if has_split else _find_col(columns, _COL_ALIASES["ts"])
    return {
        "ts": ts_col,
        "date": date_col if has_split else None,
        "time": time_col if has_split else None,
        "open": _find_col(columns, _COL_ALIASES["open"]),
        "high": _find_col(columns, _COL_ALIASES["high"]),
        "low": _find_col(columns, _COL_ALIASES["low"]),
        "close": _find_col(columns, _COL_ALIASES["close"]),
        "volume": _find_col(columns, _COL_ALIASES["volume"]),
        "quote_volume": _find_col(columns, _COL_ALIASES["quote_volume"]),
        "trade_count": _find_col(columns, _COL_ALIASES["trade_count"]),
    }


def detect_timestamp_format(sample_values: list[Any]) -> str:
    """Infer timestamp representation from sample values."""
    non_null = [v for v in sample_values if v is not None and str(v).strip() != ""]
    if not non_null:
        return "iso"
    first = non_null[0]
    if isinstance(first, (int, float)):
        ival = int(first)
        if ival >= 100_000_000_000_000:
            return "epoch_us"
        if ival >= 100_000_000_000:
            return "epoch_ms"
        if ival > 1_000_000_000:
            return "epoch_s"
    s = str(first).strip()
    if s.isdigit():
        ival = int(s)
        if ival >= 100_000_000_000_000:
            return "epoch_us"
        if ival >= 100_000_000_000:
            return "epoch_ms"
        if ival > 1_000_000_000:
            return "epoch_s"
    if _HISTDATA_RE.match(s):
        return "histdata"
    return "iso"


def infer_timeframe_from_ms(ts_ms: list[int]) -> str:
    """Infer closest canonical timeframe from median positive gap between timestamps."""
    if len(ts_ms) < 2:
        return "1d"
    sorted_ts = sorted(set(ts_ms[:500]))
    deltas_sec = [(b - a) / 1000.0 for a, b in zip(sorted_ts, sorted_ts[1:], strict=False) if b > a]
    if not deltas_sec:
        return "1d"
    med = float(median(deltas_sec))
    best_tf, _ = min(_INTERVAL_TARGETS_SEC, key=lambda kv: abs(kv[1] - med))
    return best_tf


def _detect_timezone_hint(filename: str, ts_fmt: str) -> str:
    lower = filename.lower()
    if "histdata" in lower or "dat_ascii_" in lower or ts_fmt == "histdata":
        return "FIXED_UTC_MINUS_5"
    return "UTC"


def build_preview_summary(
    filename: str, df: pl.DataFrame, *, was_headerless: bool
) -> dict[str, Any]:
    """Build lightweight preview metadata without mutating or persisting anything."""
    cols = list(df.columns)
    mapping = suggest_column_mapping(cols)
    ts_col = mapping.get("ts")
    ts_samples = df.get_column(ts_col).head(20).to_list() if ts_col and ts_col in df.columns else []
    ts_fmt = (
        "split_date_time"
        if (mapping.get("date") and mapping.get("time"))
        else detect_timestamp_format(ts_samples)
    )
    if was_headerless and ts_fmt == "histdata":
        ts_fmt = "histdata"

    inferred_tf = "1d"
    raw_ts_samples: list[Any] = []
    if ts_col and ts_col in df.columns:
        raw_ts_samples = df.get_column(ts_col).head(200).to_list()
    elif mapping.get("date") and mapping.get("time"):
        d_col, t_col = str(mapping["date"]), str(mapping["time"])
        if d_col in df.columns and t_col in df.columns:
            raw_ts_samples = [
                f"{d} {t}".strip()
                for d, t in zip(
                    df.get_column(d_col).head(200).to_list(),
                    df.get_column(t_col).head(200).to_list(),
                    strict=False,
                )
            ]
    parsed_ms = [
        ms for v in raw_ts_samples if (ms := _parse_single_ts(v, UTC, is_daily=False)) is not None
    ]
    if len(parsed_ms) >= 2:
        inferred_tf = infer_timeframe_from_ms(parsed_ms)

    raw_rows = df.head(5).to_dicts()
    safe_rows = [{k: (None if v is None else str(v)) for k, v in row.items()} for row in raw_rows]
    return {
        "filename": filename,
        "columns": cols,
        "row_count": int(df.height),
        "was_headerless": was_headerless,
        "suggested_mapping": mapping,
        "detected_ts_format": ts_fmt,
        "detected_interval": inferred_tf,
        "detected_timezone": _detect_timezone_hint(filename, ts_fmt),
        "sample_rows": safe_rows,
    }
