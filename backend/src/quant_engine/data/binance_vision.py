"""Binance Vision Spot monthly ZIP downloader, checksum verifier, and Parquet writer."""

from __future__ import annotations

import csv
import hashlib
import io
import os
import threading
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import httpx
import polars as pl

from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    VENUE_BINANCE_SPOT,
    ArchiveNotFoundError,
    ChecksumMismatchError,
    count_missing_1m_gaps,
    empty_candles_df,
    iter_months,
    month_bounds_ms,
    normalize_epoch_ms,
    raw_month_parquet_path,
    validate_month,
    validate_timeframe,
    validate_venue_symbol,
)
from quant_engine.data.manifests import (
    DataManifestEntry,
    DataManifestFile,
    load_data_manifest,
    record_manifest_entry,
)

BINANCE_VISION_SPOT_BASE = "https://data.binance.vision/data/spot/monthly/klines"


def build_monthly_kline_urls(
    venue_symbol: str,
    month: str,
    base_url: str = BINANCE_VISION_SPOT_BASE,
    interval: str = "1m",
) -> tuple[str, str]:
    """Return (zip_url, checksum_url) for a Binance Vision Spot monthly kline archive."""
    sym = validate_venue_symbol(venue_symbol)
    mon = validate_month(month)
    tf = validate_timeframe(interval)
    filename = f"{sym}-{tf}-{mon}.zip"
    zip_url = f"{base_url.rstrip('/')}/{sym}/{tf}/{filename}"
    return zip_url, f"{zip_url}.CHECKSUM"


def parse_checksum_text(checksum_text: str) -> str:
    """Extract lowercase SHA-256 hex digest from a Binance Vision .CHECKSUM file."""
    token = checksum_text.strip().split()[0].lower() if checksum_text.strip() else ""
    if len(token) != 64 or any(c not in "0123456789abcdef" for c in token):
        raise ChecksumMismatchError(f"Malformed .CHECKSUM content: {checksum_text!r}")
    return token


def verify_sha256(payload: bytes, expected_hex: str) -> str:
    """Verify SHA-256 of payload against expected hex digest; return digest on success."""
    actual = hashlib.sha256(payload).hexdigest().lower()
    expected = expected_hex.strip().lower()
    if actual != expected:
        raise ChecksumMismatchError(f"SHA-256 mismatch: expected {expected}, got {actual}")
    return actual


def _is_header_row(row: list[str]) -> bool:
    if not row:
        return False
    first = row[0].strip().lower()
    return not first.isdigit()


def parse_kline_zip_bytes(
    zip_bytes: bytes, *, venue_symbol: str, month: str, interval: str = "1m"
) -> tuple[pl.DataFrame, int]:
    """Parse a Binance Vision monthly kline ZIP into a normalized DataFrame and gap count."""
    validate_venue_symbol(venue_symbol)
    tf = validate_timeframe(interval)
    start_ms, end_ms = month_bounds_ms(month)

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        csv_names = [name for name in zf.namelist() if name.lower().endswith(".csv")]
        if len(csv_names) != 1:
            raise ValueError(f"Expected exactly 1 CSV inside ZIP, found {csv_names}")
        raw_text = zf.read(csv_names[0]).decode("utf-8")

    ts_ms: list[int] = []
    opens: list[float] = []
    highs: list[float] = []
    lows: list[float] = []
    closes: list[float] = []
    volumes: list[float] = []
    quote_volumes: list[float] = []
    trade_counts: list[int] = []

    reader = csv.reader(io.StringIO(raw_text))
    for idx, row in enumerate(reader):
        if not row:
            continue
        if idx == 0 and _is_header_row(row):
            continue
        if len(row) < 9:
            raise ValueError(f"Expected at least 9 columns at row {idx}, got {len(row)}")

        normalized_ms = normalize_epoch_ms(int(row[0].strip()))
        if not (start_ms <= normalized_ms < end_ms):
            raise ValueError(
                f"Bar timestamp {normalized_ms} outside month {month} [{start_ms}, {end_ms})"
            )

        ts_ms.append(normalized_ms)
        opens.append(float(row[1]))
        highs.append(float(row[2]))
        lows.append(float(row[3]))
        closes.append(float(row[4]))
        volumes.append(float(row[5]))
        quote_volumes.append(float(row[7]))
        trade_counts.append(int(float(row[8])))

    if not ts_ms:
        gap_count = count_missing_1m_gaps([], month=month) if tf == "1m" else 0
        return empty_candles_df(), gap_count

    df = (
        pl.DataFrame(
            {
                "ts": [datetime.fromtimestamp(t / 1000.0, tz=UTC) for t in ts_ms],
                "open": opens,
                "high": highs,
                "low": lows,
                "close": closes,
                "volume": volumes,
                "quote_volume": quote_volumes,
                "trade_count": trade_counts,
            }
        )
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
        .select(list(CANDLE_COLUMNS))
    )

    sorted_ms = df.get_column("ts").dt.timestamp("ms").to_list()
    gap_count = count_missing_1m_gaps([int(t) for t in sorted_ms], month=month) if tf == "1m" else 0
    return df, gap_count


def atomic_write_parquet(df: pl.DataFrame, target_path: Path) -> None:
    """Atomically write DataFrame to Parquet via temp-file + fsync + os.replace."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_path.with_name(
        f".{target_path.name}.tmp.{os.getpid()}.{threading.get_ident()}"
    )
    try:
        df.write_parquet(tmp_path, compression="zstd")
        # Windows FlushFileBuffers requires write access ("r+b") for os.fsync()
        with tmp_path.open("r+b") as fh:
            os.fsync(fh.fileno())
        os.replace(tmp_path, target_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def download_month_archive(
    venue_symbol: str,
    month: str,
    *,
    data_dir: Path,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_VISION_SPOT_BASE,
    venue: str = VENUE_BINANCE_SPOT,
    force: bool = False,
    interval: str = "1m",
) -> DataManifestEntry:
    """Download, checksum-verify, parse, and atomically persist one monthly kline archive.

    Note: Uses GET exclusively (never HEAD) because data.binance.vision returns
    0-byte 200 responses on HEAD requests.
    """
    sym = validate_venue_symbol(venue_symbol)
    mon = validate_month(month)
    tf = validate_timeframe(interval)
    target_path = raw_month_parquet_path(data_dir, sym, mon, venue=venue, interval=tf)

    zip_url, checksum_url = build_monthly_kline_urls(sym, mon, base_url=base_url, interval=tf)

    owns_client = client is None
    http = client or httpx.Client(timeout=60.0, follow_redirects=True)
    try:
        if target_path.exists() and not force:
            existing_manifest = load_data_manifest(data_dir)
            key = DataManifestFile.key_for(venue, sym, tf, mon)
            existing_entry = existing_manifest.entries.get(key)
            if existing_entry is not None and existing_entry.status == "ready":
                return existing_entry
            existing_df = pl.read_parquet(target_path)
            ts_list = [int(t) for t in existing_df.get_column("ts").dt.timestamp("ms").to_list()]
            entry = DataManifestEntry(
                venue=venue,
                venue_symbol=sym,
                interval=tf,
                month=mon,
                sha256=hashlib.sha256(target_path.read_bytes()).hexdigest(),
                first_bar_ts=ts_list[0] if ts_list else None,
                last_bar_ts=ts_list[-1] if ts_list else None,
                bar_count=len(ts_list),
                gap_count=count_missing_1m_gaps(ts_list, month=mon) if tf == "1m" else 0,
                status="ready",
            )
            record_manifest_entry(data_dir, entry)
            return entry

        zip_resp = http.get(zip_url)
        if zip_resp.status_code == 404:
            raise ArchiveNotFoundError(f"Archive not found: {zip_url}")
        zip_resp.raise_for_status()

        checksum_resp = http.get(checksum_url)
        if checksum_resp.status_code == 404:
            raise ArchiveNotFoundError(f"Checksum not found: {checksum_url}")
        checksum_resp.raise_for_status()

        expected_sha = parse_checksum_text(checksum_resp.text)
        zip_sha = verify_sha256(zip_resp.content, expected_sha)

        df, gap_count = parse_kline_zip_bytes(
            zip_resp.content, venue_symbol=sym, month=mon, interval=tf
        )
        atomic_write_parquet(df, target_path)

        ts_list = [int(t) for t in df.get_column("ts").dt.timestamp("ms").to_list()]
        entry = DataManifestEntry(
            venue=venue,
            venue_symbol=sym,
            interval=tf,
            month=mon,
            sha256=zip_sha,
            first_bar_ts=ts_list[0] if ts_list else None,
            last_bar_ts=ts_list[-1] if ts_list else None,
            bar_count=len(ts_list),
            gap_count=gap_count,
            status="ready",
        )
        record_manifest_entry(data_dir, entry)
        return entry
    finally:
        if owns_client:
            http.close()


def download_months_range(
    venue_symbol: str,
    start_month: str,
    end_month: str,
    *,
    data_dir: Path,
    client: httpx.Client | None = None,
    base_url: str = BINANCE_VISION_SPOT_BASE,
    venue: str = VENUE_BINANCE_SPOT,
    force: bool = False,
    interval: str = "1m",
) -> list[DataManifestEntry]:
    """Download an inclusive range of YYYY-MM monthly archives for the given interval."""
    months = iter_months(start_month, end_month)
    owns_client = client is None
    http = client or httpx.Client(timeout=60.0, follow_redirects=True)
    try:
        entries: list[DataManifestEntry] = []
        for mon in months:
            entries.append(
                download_month_archive(
                    venue_symbol,
                    mon,
                    data_dir=data_dir,
                    client=http,
                    base_url=base_url,
                    venue=venue,
                    force=force,
                    interval=interval,
                )
            )
        return entries
    finally:
        if owns_client:
            http.close()
