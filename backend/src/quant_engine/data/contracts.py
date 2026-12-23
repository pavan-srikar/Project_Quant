"""Canonical data contracts, paths, timestamp normalization, and gap checks."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal, cast

import polars as pl

VENUE_BINANCE_SPOT = "binance_spot"
VENUE_BINANCE_FUTURES = "binance_futures"
VENUE_ALPACA_STOCKS = "alpaca_stocks"
VENUE_MT5 = "mt5"
VENUE_YAHOO = "yahoo"
VENUE_CUSTOM_UPLOAD = "custom_upload"
VENUE_DUKASCOPY = "dukascopy"
CLEANER_VERSION = "v1"

TIMEFRAMES = ("1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w")
Timeframe = Literal["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"]

ONE_MINUTE_MS = 60_000
US_THRESHOLD = 100_000_000_000_000  # >= 1e14 indicates microsecond epoch (Binance Vision 2025+)
SEC_THRESHOLD = 100_000_000_000  # < 1e11 indicates second epoch

MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
SYMBOL_RE = re.compile(r"^[A-Z0-9]{4,20}$")
_EQUITY_SYMBOL_RE = re.compile(r"^[A-Z0-9]{1,10}(?:\.[A-Z]{1,3})?$")
_MT5_SYMBOL_RE = re.compile(r"^[A-Z0-9._-]{2,20}$")
_YAHOO_SYMBOL_RE = re.compile(r"^[A-Z0-9^.=_-]{1,24}$")
_CUSTOM_SYMBOL_RE = re.compile(r"^[A-Z0-9^._=-]{1,24}$")
_DUKASCOPY_SYMBOL_RE = re.compile(r"^[A-Z]{6}$")
_DISALLOWED_USD_ALIASES = ("USD",)
_VALID_USD_QUOTES = ("USDT", "USDC", "FDUSD", "TUSD", "BUSD", "USDP")

CANDLE_COLUMNS: tuple[str, ...] = (
    "ts",
    "open",
    "high",
    "low",
    "close",
    "volume",
    "quote_volume",
    "trade_count",
)

CANDLE_SCHEMA: dict[str, pl.DataType] = {
    "ts": pl.Datetime("ms", "UTC"),
    "open": pl.Float64(),
    "high": pl.Float64(),
    "low": pl.Float64(),
    "close": pl.Float64(),
    "volume": pl.Float64(),
    "quote_volume": pl.Float64(),
    "trade_count": pl.Int64(),
}


class ChecksumMismatchError(ValueError):
    """Raised when a downloaded archive fails SHA-256 verification."""


class ArchiveNotFoundError(FileNotFoundError):
    """Raised when a remote monthly archive returns HTTP 404."""


class RateLimitExceededError(RuntimeError):
    """Raised when an upstream provider returns HTTP 429 with optional reset timing."""

    def __init__(
        self,
        provider: str,
        *,
        retry_after_sec: int = 60,
        reset_at_iso: str | None = None,
        message: str | None = None,
    ) -> None:
        self.provider = provider
        self.retry_after_sec = max(1, int(retry_after_sec))
        self.reset_at_iso = reset_at_iso
        super().__init__(
            message or f"{provider} rate limit reached — retry in {self.retry_after_sec}s"
        )


def validate_month(month: str) -> str:
    """Validate YYYY-MM month string."""
    if not MONTH_RE.match(month):
        raise ValueError(f"Invalid month '{month}'; expected YYYY-MM")
    return month


def validate_venue_symbol(symbol: str, venue: str = VENUE_BINANCE_SPOT) -> str:
    """Validate canonical venue symbol (strict USDT enforcement on Binance; stock/MT5 aware)."""
    normalized = symbol.strip().upper()
    if venue == VENUE_ALPACA_STOCKS:
        if not _EQUITY_SYMBOL_RE.match(normalized):
            raise ValueError(f"Invalid US equity symbol '{symbol}'")
        return normalized
    if venue == VENUE_MT5:
        if not _MT5_SYMBOL_RE.match(normalized):
            raise ValueError(f"Invalid MT5 symbol '{symbol}'")
        return normalized
    if venue == VENUE_YAHOO:
        if not _YAHOO_SYMBOL_RE.match(normalized):
            raise ValueError(f"Invalid Yahoo symbol '{symbol}'")
        return normalized
    if venue == VENUE_CUSTOM_UPLOAD:
        if not _CUSTOM_SYMBOL_RE.match(normalized):
            raise ValueError(f"Invalid custom upload symbol '{symbol}'")
        return normalized
    if venue == VENUE_DUKASCOPY:
        if not _DUKASCOPY_SYMBOL_RE.match(normalized):
            raise ValueError(
                f"Invalid Dukascopy FX pair '{symbol}' (expected 6 letters, e.g. EURUSD)"
            )
        return normalized
    if not SYMBOL_RE.match(normalized):
        raise ValueError(f"Invalid venue symbol '{symbol}'")
    if normalized.endswith(_DISALLOWED_USD_ALIASES) and not normalized.endswith(_VALID_USD_QUOTES):
        raise ValueError(
            f"Expected canonical venue symbol (e.g. '{normalized}T'), got app alias '{normalized}'"
        )
    return normalized


def validate_timeframe(interval: str) -> Timeframe:
    """Validate timeframe against the fixed v1 8-value tuple."""
    if interval not in TIMEFRAMES:
        raise ValueError(f"Unsupported timeframe '{interval}'; expected one of {TIMEFRAMES}")
    return cast(Timeframe, interval)


def normalize_epoch_ms(raw_ts: int) -> int:
    """Normalize epoch timestamp from seconds, milliseconds, or microseconds to milliseconds."""
    if raw_ts < 0:
        raise ValueError(f"Timestamp must be non-negative, got {raw_ts}")
    if raw_ts >= US_THRESHOLD:
        return raw_ts // 1_000
    if raw_ts < SEC_THRESHOLD:
        return raw_ts * 1_000
    return raw_ts


def month_bounds_ms(month: str) -> tuple[int, int]:
    """Return [start_ms, end_ms_exclusive) UTC bounds for YYYY-MM."""
    validate_month(month)
    year_s, mon_s = month.split("-")
    year = int(year_s)
    mon = int(mon_s)
    start_dt = datetime(year, mon, 1, tzinfo=UTC)
    if mon == 12:
        end_dt = datetime(year + 1, 1, 1, tzinfo=UTC)
    else:
        end_dt = datetime(year, mon + 1, 1, tzinfo=UTC)
    return int(start_dt.timestamp() * 1000), int(end_dt.timestamp() * 1000)


def iter_months(start_month: str, end_month: str) -> list[str]:
    """Generate inclusive YYYY-MM list from start_month to end_month."""
    validate_month(start_month)
    validate_month(end_month)
    sy, sm = (int(p) for p in start_month.split("-"))
    ey, em = (int(p) for p in end_month.split("-"))
    if (sy, sm) > (ey, em):
        raise ValueError(f"start_month {start_month} is after end_month {end_month}")
    months: list[str] = []
    cy, cm = sy, sm
    while (cy, cm) <= (ey, em):
        months.append(f"{cy:04d}-{cm:02d}")
        if cm == 12:
            cy += 1
            cm = 1
        else:
            cm += 1
    return months


def count_missing_1m_gaps(ts_ms: list[int], month: str | None = None) -> int:
    """Count missing 1-minute bars between observed bars (and month boundaries if given)."""
    if not ts_ms:
        if month is None:
            return 0
        start_ms, end_ms = month_bounds_ms(month)
        return (end_ms - start_ms) // ONE_MINUTE_MS

    gaps = 0
    if month is not None:
        start_ms, end_ms = month_bounds_ms(month)
        if ts_ms[0] > start_ms:
            gaps += (ts_ms[0] - start_ms) // ONE_MINUTE_MS
        last_expected = end_ms - ONE_MINUTE_MS
        if ts_ms[-1] < last_expected:
            gaps += (last_expected - ts_ms[-1]) // ONE_MINUTE_MS

    for prev_t, cur_t in zip(ts_ms, ts_ms[1:], strict=False):
        diff = cur_t - prev_t
        if diff > ONE_MINUTE_MS:
            gaps += (diff // ONE_MINUTE_MS) - 1
    return gaps


def raw_month_parquet_path(
    data_dir: Path,
    venue_symbol: str,
    month: str,
    venue: str = VENUE_BINANCE_SPOT,
    interval: str = "1m",
) -> Path:
    """Canonical path for immutable raw monthly Parquet files."""
    sym = validate_venue_symbol(venue_symbol, venue=venue)
    mon = validate_month(month)
    tf = validate_timeframe(interval)
    return data_dir / "candles" / venue / sym / tf / f"{mon}.parquet"


def cleaned_month_parquet_path(
    data_dir: Path,
    venue_symbol: str,
    month: str,
    *,
    cleaner_version: str = CLEANER_VERSION,
    venue: str = VENUE_BINANCE_SPOT,
    interval: str = "1m",
) -> Path:
    """Canonical path for cached cleaned monthly Parquet files."""
    sym = validate_venue_symbol(venue_symbol, venue=venue)
    mon = validate_month(month)
    tf = validate_timeframe(interval)
    return data_dir / "cleaned" / cleaner_version / venue / sym / tf / f"{mon}.parquet"


def manifest_dir_path(data_dir: Path) -> Path:
    """Directory storing JSON manifests and survivorship universe snapshots."""
    return data_dir / "manifests"


def empty_candles_df() -> pl.DataFrame:
    """Return an empty DataFrame with the canonical candle schema."""
    return pl.DataFrame(schema=CANDLE_SCHEMA)
