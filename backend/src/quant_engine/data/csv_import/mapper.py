"""Map raw uploaded OHLCV frames into canonical UTC millisecond Polars DataFrames."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone, tzinfo
from typing import Any
from zoneinfo import ZoneInfo

import polars as pl

from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    empty_candles_df,
    normalize_epoch_ms,
    validate_timeframe,
)

FIXED_UTC_MINUS_5 = timezone(timedelta(hours=-5))

_PARSE_FORMATS: tuple[str, ...] = (
    "%Y%m%d %H%M%S",
    "%Y.%m.%d %H:%M:%S",
    "%Y.%m.%d %H:%M",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%dT%H:%M:%SZ",
    "%Y-%m-%dT%H:%M:%S.%fZ",
    "%Y/%m/%d %H:%M:%S",
    "%Y/%m/%d %H:%M",
    "%Y-%m-%d",
    "%Y.%m.%d",
    "%Y/%m/%d",
    "%Y%m%d",
    "%m/%d/%Y %H:%M:%S",
    "%m/%d/%Y",
)


def resolve_source_tz(tz_name: str) -> tzinfo:
    """Resolve IANA timezone or HistData's fixed UTC-5 (no DST) preset."""
    cleaned = (tz_name or "UTC").strip()
    if cleaned in ("FIXED_UTC_MINUS_5", "EST_NO_DST", "HISTDATA"):
        return FIXED_UTC_MINUS_5
    if cleaned.upper() in ("UTC", "GMT", "Z"):
        return UTC
    return ZoneInfo(cleaned)


def _parse_single_ts(raw: Any, src_tz: tzinfo, *, is_daily: bool) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        dt = raw if raw.tzinfo is not None else raw.replace(tzinfo=src_tz)
        utc_dt = dt.astimezone(UTC)
        if is_daily:
            utc_dt = datetime(utc_dt.year, utc_dt.month, utc_dt.day, tzinfo=UTC)
        return int(utc_dt.timestamp() * 1000)

    if isinstance(raw, (int, float)):
        try:
            ms = normalize_epoch_ms(int(raw))
        except ValueError:
            return None
        if is_daily:
            dt = datetime.fromtimestamp(ms / 1000.0, tz=UTC)
            return int(datetime(dt.year, dt.month, dt.day, tzinfo=UTC).timestamp() * 1000)
        return ms

    text = str(raw).strip()
    if not text:
        return None
    if text.isdigit():
        try:
            ms = normalize_epoch_ms(int(text))
        except ValueError:
            return None
        if is_daily:
            dt = datetime.fromtimestamp(ms / 1000.0, tz=UTC)
            return int(datetime(dt.year, dt.month, dt.day, tzinfo=UTC).timestamp() * 1000)
        return ms

    # Handle ISO strings with explicit offset or Z
    iso_candidate = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        dt = datetime.fromisoformat(iso_candidate)
        if is_daily and dt.tzinfo is None:
            return int(datetime(dt.year, dt.month, dt.day, tzinfo=UTC).timestamp() * 1000)
        localized = dt if dt.tzinfo is not None else dt.replace(tzinfo=src_tz)
        utc_dt = localized.astimezone(UTC)
        if is_daily:
            utc_dt = datetime(utc_dt.year, utc_dt.month, utc_dt.day, tzinfo=UTC)
        return int(utc_dt.timestamp() * 1000)
    except ValueError:
        pass

    for fmt in _PARSE_FORMATS:
        try:
            dt = datetime.strptime(text, fmt)
            if is_daily:
                return int(datetime(dt.year, dt.month, dt.day, tzinfo=UTC).timestamp() * 1000)
            return int(dt.replace(tzinfo=src_tz).astimezone(UTC).timestamp() * 1000)
        except ValueError:
            continue
    return None


def _to_float(val: Any) -> float | None:
    if val is None:
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if num == num else None  # drop NaN


def map_upload_dataframe(
    df: pl.DataFrame,
    mapping: dict[str, str | None],
    *,
    source_tz: str = "UTC",
    interval: str = "1d",
) -> tuple[pl.DataFrame, dict[str, int]]:
    """Map raw uploaded columns into canonical UTC OHLCV candles with validation stats."""
    tf = validate_timeframe(interval)
    is_daily = tf in ("1d", "1w")
    src_tz = resolve_source_tz(source_tz)

    open_col = mapping.get("open")
    high_col = mapping.get("high")
    low_col = mapping.get("low")
    close_col = mapping.get("close")
    ts_col = mapping.get("ts")
    date_col = mapping.get("date")
    time_col = mapping.get("time")

    if not all((open_col, high_col, low_col, close_col)):
        raise ValueError("Mapping must include open, high, low, and close columns.")
    if not ts_col and not (date_col and time_col):
        raise ValueError("Mapping must include either a timestamp column or date + time columns.")

    vol_col = mapping.get("volume")
    qvol_col = mapping.get("quote_volume")
    tc_col = mapping.get("trade_count")

    # Pre-extract column lists for fast pure-Python timezone-safe conversion
    if ts_col:
        raw_ts = df.get_column(ts_col).to_list()
    else:
        assert date_col is not None and time_col is not None
        raw_ts = [
            f"{d} {t}".strip()
            for d, t in zip(
                df.get_column(date_col).to_list(),
                df.get_column(time_col).to_list(),
                strict=False,
            )
        ]

    opens = df.get_column(str(open_col)).to_list()
    highs = df.get_column(str(high_col)).to_list()
    lows = df.get_column(str(low_col)).to_list()
    closes = df.get_column(str(close_col)).to_list()
    vols = df.get_column(vol_col).to_list() if vol_col and vol_col in df.columns else None
    qvols = df.get_column(qvol_col).to_list() if qvol_col and qvol_col in df.columns else None
    tcs = df.get_column(tc_col).to_list() if tc_col and tc_col in df.columns else None

    out_ts: list[int] = []
    out_o: list[float] = []
    out_h: list[float] = []
    out_l: list[float] = []
    out_c: list[float] = []
    out_v: list[float] = []
    out_qv: list[float] = []
    out_tc: list[int] = []
    dropped_invalid = 0

    for i, r_ts in enumerate(raw_ts):
        ts_ms = _parse_single_ts(r_ts, src_tz, is_daily=is_daily)
        o_val = _to_float(opens[i])
        h_val = _to_float(highs[i])
        l_val = _to_float(lows[i])
        c_val = _to_float(closes[i])
        if ts_ms is None or o_val is None or h_val is None or l_val is None or c_val is None:
            dropped_invalid += 1
            continue
        if l_val > min(o_val, c_val) or h_val < max(o_val, c_val) or h_val < l_val:
            dropped_invalid += 1
            continue
        v_val = (_to_float(vols[i]) if vols is not None else 0.0) or 0.0
        qv_val = (_to_float(qvols[i]) if qvols is not None else 0.0) or (v_val * c_val)
        tc_val = int((_to_float(tcs[i]) if tcs is not None else 0.0) or 0)
        out_ts.append(ts_ms)
        out_o.append(o_val)
        out_h.append(h_val)
        out_l.append(l_val)
        out_c.append(c_val)
        out_v.append(v_val)
        out_qv.append(qv_val)
        out_tc.append(tc_val)

    if not out_ts:
        return empty_candles_df(), {
            "raw_rows": int(df.height),
            "valid_rows": 0,
            "dropped_invalid": dropped_invalid,
            "dropped_duplicates": 0,
        }

    mapped = (
        pl.DataFrame(
            {
                "ts": out_ts,
                "open": out_o,
                "high": out_h,
                "low": out_l,
                "close": out_c,
                "volume": out_v,
                "quote_volume": out_qv,
                "trade_count": out_tc,
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
    )
    before_dedup = mapped.height
    deduped = mapped.unique(subset=["ts"], keep="last").sort("ts")
    stats = {
        "raw_rows": int(df.height),
        "valid_rows": int(deduped.height),
        "dropped_invalid": dropped_invalid,
        "dropped_duplicates": int(before_dedup - deduped.height),
    }
    return deduped, stats
