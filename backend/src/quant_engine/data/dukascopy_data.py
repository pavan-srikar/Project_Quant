"""Plain-HTTP Dukascopy LZMA .bi5 FX candle fetcher -> monthly UTC Parquet lake."""

from __future__ import annotations

import hashlib
import lzma
import struct
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import httpx
import polars as pl
from sqlalchemy.orm import Session

from quant_engine.data.binance_vision import atomic_write_parquet
from quant_engine.data.calendars import count_missing_session_gaps
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    VENUE_DUKASCOPY,
    iter_months,
    raw_month_parquet_path,
    validate_timeframe,
    validate_venue_symbol,
)
from quant_engine.data.manifests import (
    DataManifestEntry,
    DataManifestFile,
    load_data_manifest,
    record_manifest_entries,
)
from quant_engine.data.resampler import resample_candles
from quant_engine.db.models import Instrument

# Dukascopy serves historical .bi5 files over plain HTTP (443 refused on datafeed host)
DUKASCOPY_HTTP_BASE = "http://datafeed.dukascopy.com/datafeed"
DUKASCOPY_INTERVALS = ("1m", "1h", "1d")
_BI5_RECORD = struct.Struct(">IIIIIf")  # sec_offset, open, close, low, high, volume


def _price_divisor(pair: str) -> float:
    return 1_000.0 if pair.endswith("JPY") or "JPY" in pair[:3] else 100_000.0


def build_dukascopy_day_url(pair: str, day: date, *, base_url: str = DUKASCOPY_HTTP_BASE) -> str:
    """Build plain-HTTP Dukascopy daily 1m BID candle .bi5 URL (month is 0-indexed)."""
    sym = validate_venue_symbol(pair, venue=VENUE_DUKASCOPY)
    return (
        f"{base_url.rstrip('/')}/{sym}/{day.year:04d}/{day.month - 1:02d}/{day.day:02d}/"
        "BID_candles_min_1.bi5"
    )


def decode_bi5_candles(raw_bi5: bytes, day: date, pair: str) -> list[dict[str, object]]:
    """Decode one Dukascopy LZMA-compressed BID_candles_min_1.bi5 payload into UTC bar dicts."""
    if not raw_bi5:
        return []
    decompressed = lzma.decompress(raw_bi5)
    if len(decompressed) % _BI5_RECORD.size != 0:
        raise ValueError(f"Malformed Dukascopy .bi5 payload length: {len(decompressed)}")
    base_dt = datetime(day.year, day.month, day.day, tzinfo=UTC)
    div = _price_divisor(pair)
    rows: list[dict[str, object]] = []
    for sec_off, o_raw, c_raw, l_raw, h_raw, vol in _BI5_RECORD.iter_unpack(decompressed):
        o_px = o_raw / div
        c_px = c_raw / div
        l_px = l_raw / div
        h_px = h_raw / div
        if h_px < l_px or l_px <= 0:
            continue
        rows.append(
            {
                "ts": base_dt + timedelta(seconds=sec_off),
                "open": o_px,
                "high": max(h_px, o_px, c_px),
                "low": min(l_px, o_px, c_px),
                "close": c_px,
                "volume": float(vol),
                "quote_volume": float(vol) * c_px,
                "trade_count": 0,
            }
        )
    return rows


def download_dukascopy_month(
    pair: str,
    month: str,
    *,
    data_dir: Path,
    interval: str = "1m",
    force: bool = False,
    client: httpx.Client | None = None,
    base_url: str = DUKASCOPY_HTTP_BASE,
    now: datetime | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> DataManifestEntry | None:
    """Download one calendar month of Dukascopy FX candles (resampled if interval != 1m)."""
    sym = validate_venue_symbol(pair, venue=VENUE_DUKASCOPY)
    tf = validate_timeframe(interval)
    if tf not in DUKASCOPY_INTERVALS:
        raise ValueError(
            f"Dukascopy downloads support {', '.join(DUKASCOPY_INTERVALS)} (got '{tf}')."
        )
    target = raw_month_parquet_path(data_dir, sym, month, venue=VENUE_DUKASCOPY, interval=tf)
    cur_now = (now or datetime.now(tz=UTC)).astimezone(UTC)
    is_current = month >= cur_now.strftime("%Y-%m")
    if not force and not is_current and target.exists():
        manifest = load_data_manifest(data_dir)
        prev = manifest.entries.get(DataManifestFile.key_for(VENUE_DUKASCOPY, sym, tf, month))
        if prev is not None and prev.status == "ready":
            return prev

    year, mon = (int(p) for p in month.split("-"))
    day = date(year, mon, 1)
    end_day = date(year + 1, 1, 1) if mon == 12 else date(year, mon + 1, 1)
    max_day = min(end_day, cur_now.date())  # exclude today's incomplete day

    owns_client = client is None
    http = client or httpx.Client(timeout=20.0, follow_redirects=True)
    rows: list[dict[str, object]] = []
    try:
        while day < max_day:
            if cancel_check and cancel_check():
                break
            if day.weekday() != 5:  # skip Saturdays (FX closed all day)
                url = build_dukascopy_day_url(sym, day, base_url=base_url)
                resp = http.get(url)
                if resp.status_code == 200 and resp.content:
                    rows.extend(decode_bi5_candles(resp.content, day, sym))
            day += timedelta(days=1)
    finally:
        if owns_client:
            http.close()

    if not rows:
        return None

    df = (
        pl.DataFrame(rows)
        .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
        .select(list(CANDLE_COLUMNS))
        .unique(subset=["ts"], keep="last")
        .sort("ts")
    )
    if tf != "1m":
        df = resample_candles(df.lazy(), tf, exchange_profile="forex")
    if df.is_empty():
        return None

    atomic_write_parquet(df, target)
    ts_list = [int(t) for t in df.get_column("ts").dt.timestamp("ms").to_list()]
    sha = hashlib.sha256(target.read_bytes()).hexdigest()
    gaps = count_missing_session_gaps(ts_list, profile="forex", interval=tf)
    entry = DataManifestEntry(
        venue=VENUE_DUKASCOPY,
        venue_symbol=sym,
        interval=tf,
        month=month,
        sha256=sha,
        first_bar_ts=ts_list[0] if ts_list else None,
        last_bar_ts=ts_list[-1] if ts_list else None,
        bar_count=len(ts_list),
        gap_count=gaps,
        status="partial" if is_current else "ready",
    )
    record_manifest_entries(data_dir, [entry])
    return entry


def download_dukascopy_range(
    pair: str,
    interval: str,
    start_month: str,
    end_month: str,
    *,
    data_dir: Path,
    force: bool = False,
    cancel_check: Callable[[], bool] | None = None,
) -> list[DataManifestEntry]:
    months = iter_months(start_month, end_month)
    out: list[DataManifestEntry] = []
    with httpx.Client(timeout=20.0, follow_redirects=True) as client:
        for mon in months:
            if cancel_check and cancel_check():
                break
            entry = download_dukascopy_month(
                pair,
                mon,
                data_dir=data_dir,
                interval=interval,
                force=force,
                client=client,
                cancel_check=cancel_check,
            )
            if entry is not None:
                out.append(entry)
    return out


def ensure_dukascopy_instrument(session: Session, pair: str) -> Instrument:
    """Upsert a Dukascopy FX instrument row."""
    sym = validate_venue_symbol(pair, venue=VENUE_DUKASCOPY)
    inst_id = f"{VENUE_DUKASCOPY}:{sym}"
    existing = session.get(Instrument, inst_id)
    if existing is not None:
        existing.is_active = True
        session.flush()
        return existing
    is_jpy = "JPY" in sym
    inst = Instrument(
        id=inst_id,
        display_symbol=sym,
        venue=VENUE_DUKASCOPY,
        venue_symbol=sym,
        asset_class="forex",
        base_asset=sym[:3],
        quote_asset=sym[3:],
        tick_size=Decimal("0.001") if is_jpy else Decimal("0.00001"),
        step_size=Decimal("1000"),
        min_notional=Decimal("0"),
        taker_fee_bps=Decimal("1"),
        timezone="America/New_York",
        is_active=True,
        is_custom=False,
        extra_json={
            "displayName": f"{sym[:3]}/{sym[3:]}",
            "price_adjustment": "raw",
            "calendar_profile": "forex",
            "source": "dukascopy",
        },
    )
    session.add(inst)
    session.flush()
    return inst
