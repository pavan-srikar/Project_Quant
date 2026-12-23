"""Atomic monthly Parquet writer and custom Instrument registration for uploaded datasets."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Literal

import polars as pl
from sqlalchemy.orm import Session

from quant_engine.data.binance_vision import atomic_write_parquet
from quant_engine.data.calendars import (
    count_missing_session_gaps,
    resolve_exchange_profile,
    trading_session_date,
)
from quant_engine.data.contracts import (
    CANDLE_COLUMNS,
    VENUE_CUSTOM_UPLOAD,
    raw_month_parquet_path,
    validate_timeframe,
    validate_venue_symbol,
)
from quant_engine.data.manifests import DataManifestEntry, record_manifest_entries
from quant_engine.db.models import Instrument

ConflictPolicy = Literal["merge", "overwrite", "fail"]

_ASSET_DEFAULTS: dict[str, tuple[str, str, str, str, str]] = {
    # (quote_asset, tick_size, step_size, min_notional, taker_fee_bps)
    "equities": ("USD", "0.01", "1", "1", "5"),
    "forex": ("USD", "0.00001", "1000", "0", "2"),
    "crypto": ("USD", "0.0001", "0.0001", "10", "10"),
    "index": ("USD", "0.01", "1", "0", "0"),
    "custom": ("USD", "0.0001", "1", "0", "5"),
}


@dataclass(frozen=True, slots=True)
class UploadCommitOptions:
    symbol: str
    interval: str
    asset_class: str = "equities"
    calendar_profile: str = ""
    price_adjustment: str = "raw"
    conflict_policy: ConflictPolicy = "merge"
    source_file: str = ""
    quote_asset: str = ""


def _normalize_asset_class(value: str) -> str:
    ac = value.strip().lower()
    if ac in ("stock", "stocks", "equity", "equities", "etf"):
        return "equities"
    if ac in ("fx", "forex"):
        return "forex"
    if ac in ("crypto", "spot"):
        return "crypto"
    if ac in ("index", "indices"):
        return "index"
    return "custom"


def register_custom_instrument(session: Session, opts: UploadCommitOptions) -> Instrument:
    """Upsert a custom_upload Instrument with safe defaults for all non-null columns."""
    sym = validate_venue_symbol(opts.symbol, venue=VENUE_CUSTOM_UPLOAD)
    ac = _normalize_asset_class(opts.asset_class)
    profile = opts.calendar_profile.strip().lower() or resolve_exchange_profile(
        sym, asset_class=ac, venue=VENUE_CUSTOM_UPLOAD
    )
    default_quote, tick, step, min_not, fee_bps = _ASSET_DEFAULTS[ac]
    quote = opts.quote_asset.strip().upper() or default_quote
    if ac == "forex" and len(sym) == 6 and sym.isalpha():
        base, quote = sym[:3], opts.quote_asset.strip().upper() or sym[3:]
    else:
        base = sym.removesuffix(".NS").removesuffix(".BO").removesuffix("=X")[:16] or sym[:16]

    tz_map = {"nse": "Asia/Kolkata", "nyse": "America/New_York", "forex": "America/New_York"}
    inst_id = f"{VENUE_CUSTOM_UPLOAD}:{sym}"
    existing = session.get(Instrument, inst_id)
    if existing is not None:
        extra = dict(existing.extra_json or {})
        extra["price_adjustment"] = opts.price_adjustment
        extra["calendar_profile"] = profile
        if opts.source_file:
            extra["source_file"] = opts.source_file
        existing.extra_json = extra
        existing.is_active = True
        session.flush()
        return existing

    inst = Instrument(
        id=inst_id,
        display_symbol=sym,
        venue=VENUE_CUSTOM_UPLOAD,
        venue_symbol=sym,
        asset_class=ac,
        base_asset=base,
        quote_asset=quote,
        tick_size=Decimal(tick),
        step_size=Decimal(step),
        min_notional=Decimal(min_not),
        taker_fee_bps=Decimal(fee_bps),
        timezone=tz_map.get(profile, "UTC"),
        is_active=True,
        is_custom=True,
        extra_json={
            "displayName": sym,
            "price_adjustment": opts.price_adjustment,
            "calendar_profile": profile,
            "source_file": opts.source_file,
            "source": "custom_upload",
        },
    )
    session.add(inst)
    session.flush()
    return inst


def write_uploaded_candles(
    df: pl.DataFrame,
    *,
    data_dir: Path,
    opts: UploadCommitOptions,
) -> list[DataManifestEntry]:
    """Partition canonical UTC candles by month and persist atomically with locked manifest."""
    if df.is_empty():
        raise ValueError("No valid candle rows to import after mapping and validation.")
    sym = validate_venue_symbol(opts.symbol, venue=VENUE_CUSTOM_UPLOAD)
    tf = validate_timeframe(opts.interval)
    ac = _normalize_asset_class(opts.asset_class)
    profile = opts.calendar_profile.strip().lower() or resolve_exchange_profile(
        sym, asset_class=ac, venue=VENUE_CUSTOM_UPLOAD
    )
    is_daily = tf in ("1d", "1w")

    month_labels = [
        trading_session_date(
            datetime.fromtimestamp(int(t) / 1000.0, tz=UTC),
            asset_class=ac,
            is_daily=is_daily,
        )[:7]
        for t in df.get_column("ts").dt.timestamp("ms").to_list()
    ]
    partitioned = df.with_columns(pl.Series("_month", month_labels))

    if opts.conflict_policy == "fail":
        for (mon_key,) in partitioned.select("_month").unique().iter_rows():
            target = raw_month_parquet_path(
                data_dir, sym, str(mon_key), venue=VENUE_CUSTOM_UPLOAD, interval=tf
            )
            if target.exists():
                raise ValueError(
                    f"Partition {sym} {tf} {mon_key} already exists (conflict policy: fail)."
                )

    entries: list[DataManifestEntry] = []
    for (mon_key,), part_df in partitioned.group_by("_month", maintain_order=True):
        mon = str(mon_key)
        target = raw_month_parquet_path(data_dir, sym, mon, venue=VENUE_CUSTOM_UPLOAD, interval=tf)
        incoming = part_df.select(list(CANDLE_COLUMNS))
        if target.exists() and opts.conflict_policy == "merge":
            existing_df = pl.read_parquet(target).select(list(CANDLE_COLUMNS))
            # Existing bars win on exact timestamp collision
            merged = (
                pl.concat([incoming, existing_df], how="vertical")
                .unique(subset=["ts"], keep="last")
                .sort("ts")
            )
        else:
            merged = incoming.unique(subset=["ts"], keep="last").sort("ts")

        atomic_write_parquet(merged, target)
        ts_list = [int(t) for t in merged.get_column("ts").dt.timestamp("ms").to_list()]
        sha = hashlib.sha256(target.read_bytes()).hexdigest()
        gaps = count_missing_session_gaps(ts_list, profile=profile, interval=tf)
        entries.append(
            DataManifestEntry(
                venue=VENUE_CUSTOM_UPLOAD,
                venue_symbol=sym,
                interval=tf,
                month=mon,
                sha256=sha,
                first_bar_ts=ts_list[0] if ts_list else None,
                last_bar_ts=ts_list[-1] if ts_list else None,
                bar_count=len(ts_list),
                gap_count=gaps,
                status="ready",
            )
        )

    record_manifest_entries(data_dir, entries)
    return entries
