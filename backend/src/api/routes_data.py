"""Local data coverage, multi-source download, inventory, and venue-scoped delete routes."""

from __future__ import annotations

import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import polars as pl
from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from api.data_download_jobs import DownloadJobRegistry
from api.market_cache import resolve_instrument
from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    VENUE_CUSTOM_UPLOAD,
    VENUE_DUKASCOPY,
    VENUE_YAHOO,
    delete_manifest_entries,
    iter_months,
    load_candles,
    load_data_manifest,
    load_universe_snapshots,
    manifest_lock,
    validate_month,
    validate_timeframe,
    validate_venue_symbol,
)
from quant_engine.data.calendars import resolve_exchange_profile
from quant_engine.data.contracts import VENUE_ALPACA_STOCKS
from quant_engine.data.dukascopy_data import DUKASCOPY_INTERVALS
from quant_engine.data.yahoo_writer import YAHOO_DOWNLOAD_INTERVALS
from quant_engine.db.models import (
    DataManifestRow,
    FillRow,
    Instrument,
    OrderRow,
    PositionRow,
    UniverseSnapshotRow,
)

router = APIRouter(prefix="/api", tags=["data"])

MAX_BINANCE_MONTHS = 120
MAX_YAHOO_1D_MONTHS = 240
MAX_YAHOO_INTRADAY_MONTHS = 24
MAX_ALPACA_MONTHS = 120
MAX_DUKASCOPY_MONTHS = 24

_SOURCE_LABELS: dict[str, str] = {
    VENUE_BINANCE_SPOT: "Binance Vision",
    VENUE_YAHOO: "Yahoo Finance",
    VENUE_CUSTOM_UPLOAD: "Custom Upload",
    VENUE_ALPACA_STOCKS: "Alpaca Stocks",
    VENUE_DUKASCOPY: "Dukascopy FX",
    "mt5": "MetaTrader 5",
    "binance_futures": "Binance Futures",
}
_ACTIVE_STATUSES = frozenset({"ready", "partial"})


class DownloadDataRequest(BaseModel):
    """Request to download historical candles for Binance Spot or Yahoo Finance (1d/1h)."""

    symbol: str = Field(..., min_length=1, max_length=32)
    interval: str = "1m"
    start_month: str = Field(..., min_length=7, max_length=7)
    end_month: str = Field(..., min_length=7, max_length=7)
    force: bool = False
    venue: str | None = None


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _registry(request: Request) -> DownloadJobRegistry:
    registry: DownloadJobRegistry = request.app.state.download_jobs
    return registry


def _resolve_target_venue(
    request: Request, symbol: str, requested_venue: str | None
) -> tuple[str, str]:
    raw_sym = symbol.strip()
    if requested_venue == VENUE_YAHOO:
        return VENUE_YAHOO, raw_sym.upper()
    if requested_venue == VENUE_ALPACA_STOCKS:
        return VENUE_ALPACA_STOCKS, raw_sym.upper()
    if requested_venue == VENUE_DUKASCOPY:
        return VENUE_DUKASCOPY, raw_sym.upper().removesuffix("=X")
    with _session_factory(request)() as session:
        if requested_venue is None:
            inst = resolve_instrument(session, raw_sym, venue=VENUE_BINANCE_SPOT)
            if inst is not None and inst.venue == VENUE_BINANCE_SPOT:
                return VENUE_BINANCE_SPOT, inst.venue_symbol
            inst_any = resolve_instrument(session, raw_sym)
            if inst_any is not None and inst_any.venue == VENUE_YAHOO:
                return VENUE_YAHOO, inst_any.venue_symbol
            # Allow direct Yahoo download for stocks (.NS/.BO), FX (=X), indices (^), short tickers
            if any(ch in raw_sym for ch in (".", "=", "^")) or len(raw_sym) <= 5:
                return VENUE_YAHOO, raw_sym.upper()
            raise HTTPException(status_code=404, detail=f"Unknown symbol '{symbol}'")
        inst = resolve_instrument(session, raw_sym, venue=requested_venue)
    if requested_venue == VENUE_BINANCE_SPOT:
        if inst is None or inst.venue != VENUE_BINANCE_SPOT:
            raise HTTPException(status_code=404, detail=f"Unknown Binance spot symbol '{symbol}'")
        return VENUE_BINANCE_SPOT, inst.venue_symbol
    raise HTTPException(status_code=400, detail=f"Unsupported download venue '{requested_venue}'")


def _prune_empty_dirs(path: Path, stop_at: Path) -> None:
    cur = path
    while cur != stop_at and cur.exists():
        try:
            cur.rmdir()
        except OSError:
            break
        cur = cur.parent


@router.get("/data/coverage")
def get_data_coverage(symbol: str, request: Request, venue: str | None = None) -> dict[str, Any]:
    """Downloaded local Parquet coverage (per interval, ready/partial months) for one symbol."""
    with _session_factory(request)() as session:
        inst = resolve_instrument(session, symbol.strip(), venue=venue)
    if inst is None:
        raise HTTPException(status_code=404, detail=f"Unknown symbol '{symbol}'")
    manifest = load_data_manifest(_data_dir(request))
    grouped: dict[str, list[Any]] = {}
    for entry in manifest.entries.values():
        if (
            entry.venue != inst.venue
            or entry.venue_symbol != inst.venue_symbol
            or entry.status not in _ACTIVE_STATUSES
            or entry.bar_count <= 0
        ):
            continue
        grouped.setdefault(entry.interval, []).append(entry)

    downloads: list[dict[str, Any]] = []
    for interval in sorted(grouped):
        entries = sorted(grouped[interval], key=lambda e: e.month)
        downloads.append(
            {
                "interval": interval,
                "months": [e.month for e in entries],
                "bar_count": sum(e.bar_count for e in entries),
                "first_ts": min(
                    (e.first_bar_ts for e in entries if e.first_bar_ts is not None), default=None
                ),
                "last_ts": max(
                    (e.last_bar_ts for e in entries if e.last_bar_ts is not None), default=None
                ),
                "has_partial": any(e.status == "partial" for e in entries),
            }
        )
    return {
        "symbol": inst.display_symbol,
        "venue": inst.venue,
        "venue_symbol": inst.venue_symbol,
        "downloads": downloads,
    }


@router.get("/data/inventory")
def get_data_inventory(request: Request, search: str = "", asset_class: str = "") -> dict[str, Any]:
    """List all downloaded/uploaded datasets grouped by (venue, venue_symbol)."""
    manifest = load_data_manifest(_data_dir(request))
    failures = _registry(request).latest_failures_by_key()

    with _session_factory(request)() as session:
        inst_rows = session.execute(select(Instrument)).scalars().all()
    inst_by_key = {(r.venue, r.venue_symbol): r for r in inst_rows}

    grouped: dict[tuple[str, str], dict[str, list[Any]]] = {}
    for entry in manifest.entries.values():
        if entry.status not in _ACTIVE_STATUSES or entry.bar_count <= 0:
            continue
        grouped.setdefault((entry.venue, entry.venue_symbol), {}).setdefault(
            entry.interval, []
        ).append(entry)

    q = search.strip().lower()
    ac_filter = asset_class.strip().lower()
    items: list[dict[str, Any]] = []

    for (venue, sym), by_tf in sorted(grouped.items()):
        inst = inst_by_key.get((venue, sym))
        display_symbol = inst.display_symbol if inst is not None else sym
        ac = (
            inst.asset_class
            if inst is not None
            else ("crypto" if venue == VENUE_BINANCE_SPOT else "equities")
        )
        extra = dict(inst.extra_json or {}) if inst is not None else {}
        profile = str(
            extra.get("calendar_profile")
            or resolve_exchange_profile(sym, asset_class=ac, venue=venue)
        )
        price_adj = str(
            extra.get("price_adjustment") or ("split_adjusted" if venue == VENUE_YAHOO else "raw")
        )
        source_label = _SOURCE_LABELS.get(venue, venue)

        if ac_filter and ac_filter != "all":
            if ac_filter == "custom" and venue != VENUE_CUSTOM_UPLOAD:
                continue
            elif ac_filter != "custom" and ac.lower() != ac_filter:
                continue

        tf_summaries: list[dict[str, Any]] = []
        all_first: list[int] = []
        all_last: list[int] = []
        total_bars = 0
        total_gaps = 0
        failed_months = 0
        has_partial = False

        for tf in sorted(by_tf):
            entries = sorted(by_tf[tf], key=lambda e: e.month)
            f_ts = min(
                (e.first_bar_ts for e in entries if e.first_bar_ts is not None), default=None
            )
            l_ts = max((e.last_bar_ts for e in entries if e.last_bar_ts is not None), default=None)
            bars = sum(e.bar_count for e in entries)
            gaps = sum(e.gap_count for e in entries)
            partial = any(e.status == "partial" for e in entries)
            if f_ts is not None:
                all_first.append(f_ts)
            if l_ts is not None:
                all_last.append(l_ts)
            total_bars += bars
            total_gaps += gaps
            failed_months += failures.get((venue, sym, tf), 0)
            has_partial = has_partial or partial
            tf_summaries.append(
                {
                    "interval": tf,
                    "months": [e.month for e in entries],
                    "bar_count": bars,
                    "gap_count": gaps,
                    "first_ts": f_ts,
                    "last_ts": l_ts,
                    "has_partial": partial,
                }
            )

        if q:
            hay = (
                f"{display_symbol} {sym} {venue} {source_label} {ac} {' '.join(by_tf.keys())}"
            ).lower()
            if q not in hay:
                continue

        items.append(
            {
                "key": f"{venue}:{sym}",
                "venue": venue,
                "venue_symbol": sym,
                "display_symbol": display_symbol,
                "source_label": source_label,
                "asset_class": ac,
                "calendar_profile": profile,
                "price_adjustment": price_adj,
                "first_ts": min(all_first) if all_first else None,
                "last_ts": max(all_last) if all_last else None,
                "total_bars": total_bars,
                "total_gaps": total_gaps,
                "failed_months": failed_months,
                "has_partial": has_partial,
                "intervals": tf_summaries,
            }
        )
    return {"items": items, "total": len(items)}


@router.get("/data/preview")
def preview_local_dataset(
    venue: str,
    venue_symbol: str,
    request: Request,
    interval: str = "1d",
    limit: int = 500,
    before_ts: int | None = None,
    after_ts: int | None = None,
) -> dict[str, Any]:
    """Return raw local Parquet candles (before_ts/after_ts/time UTC sec; first/last in ms)."""
    if venue not in _SOURCE_LABELS:
        raise HTTPException(status_code=400, detail=f"Unsupported venue '{venue}'")
    try:
        sym = validate_venue_symbol(venue_symbol, venue=venue)
        tf = validate_timeframe(interval)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if before_ts is not None and after_ts is not None:
        raise HTTPException(
            status_code=400, detail="Provide either before_ts or after_ts, not both"
        )

    def _parse_sec(val: int, name: str) -> datetime:
        if val < 0:
            raise HTTPException(status_code=400, detail=f"{name} must be non-negative")
        try:
            return datetime.fromtimestamp(int(val), tz=UTC)
        except (OverflowError, OSError, ValueError) as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid {name} (expected Unix epoch seconds, not milliseconds)",
            ) from exc

    before_dt = _parse_sec(before_ts, "before_ts") if before_ts is not None else None
    after_dt = _parse_sec(after_ts, "after_ts") if after_ts is not None else None

    capped = max(50, min(int(limit), 2000))
    raw_df = load_candles(
        _data_dir(request),
        sym,
        interval=tf,
        venue=venue,
        cleaned=False,
    )
    if raw_df.is_empty():
        return {
            "venue": venue,
            "venue_symbol": sym,
            "interval": tf,
            "total_bars": 0,
            "returned_bars": 0,
            "skipped_invalid": 0,
            "has_more": False,
            "has_newer": False,
            "first_ts": None,
            "last_ts": None,
            "candles": [],
        }

    # Sanitize raw uncleaned Parquet rows (drop nulls, NaN, Inf) and sort chronologically
    df = (
        raw_df.drop_nulls(subset=["ts", "open", "high", "low", "close"])
        .filter(
            pl.col("open").is_finite()
            & pl.col("high").is_finite()
            & pl.col("low").is_finite()
            & pl.col("close").is_finite()
        )
        .unique(subset=["ts"], keep="last")
        .sort("ts")
    )
    skipped_invalid = int(raw_df.height - df.height)
    if df.is_empty():
        return {
            "venue": venue,
            "venue_symbol": sym,
            "interval": tf,
            "total_bars": 0,
            "returned_bars": 0,
            "skipped_invalid": skipped_invalid,
            "has_more": False,
            "has_newer": False,
            "first_ts": None,
            "last_ts": None,
            "candles": [],
        }

    total_bars = int(df.height)
    ts_col = df.get_column("ts")
    first_dt = ts_col.item(0)
    last_dt = ts_col.item(-1)
    first_ts = int(first_dt.timestamp() * 1000) if isinstance(first_dt, datetime) else None
    last_ts = int(last_dt.timestamp() * 1000) if isinstance(last_dt, datetime) else None

    ts_dtype = df.schema["ts"]
    if after_dt is not None:
        window_df = df.filter(pl.col("ts") > pl.lit(after_dt).cast(ts_dtype))
        page_df = window_df.head(capped)
        has_more = int(df.height - window_df.height) > 0
        has_newer = int(window_df.height) > int(page_df.height)
    elif before_dt is not None:
        window_df = df.filter(pl.col("ts") < pl.lit(before_dt).cast(ts_dtype))
        page_df = window_df.tail(capped)
        has_more = int(window_df.height) > int(page_df.height)
        has_newer = int(df.height - window_df.height) > 0
    else:
        page_df = df.tail(capped)
        has_more = int(df.height) > int(page_df.height)
        has_newer = False

    candles_by_sec: dict[int, dict[str, Any]] = {}
    for row in page_df.to_dicts():
        t_sec = int(row["ts"].timestamp())
        vol_raw = row.get("volume")
        vol = float(vol_raw) if vol_raw is not None and vol_raw == vol_raw else 0.0
        candles_by_sec[t_sec] = {
            "time": t_sec,
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": vol if abs(vol) != float("inf") else 0.0,
        }
    candles = [candles_by_sec[k] for k in sorted(candles_by_sec)]
    return {
        "venue": venue,
        "venue_symbol": sym,
        "interval": tf,
        "total_bars": total_bars,
        "returned_bars": len(candles),
        "skipped_invalid": skipped_invalid,
        "has_more": has_more,
        "has_newer": has_newer,
        "first_ts": first_ts,
        "last_ts": last_ts,
        "candles": candles,
    }


@router.post("/data/download", status_code=status.HTTP_202_ACCEPTED)
def start_data_download(body: DownloadDataRequest, request: Request) -> dict[str, Any]:
    """Start a bounded background download job for Binance Spot or Yahoo Finance (1d/1h)."""
    venue, venue_sym = _resolve_target_venue(request, body.symbol, body.venue)
    try:
        tf = validate_timeframe(body.interval)
        validate_month(body.start_month)
        validate_month(body.end_month)
        months = iter_months(body.start_month, body.end_month)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if venue == VENUE_YAHOO:
        if tf not in YAHOO_DOWNLOAD_INTERVALS:
            supported = ", ".join(YAHOO_DOWNLOAD_INTERVALS)
            raise HTTPException(
                status_code=400,
                detail=f"Yahoo downloads support {supported} (got '{tf}')",
            )
        cap = MAX_YAHOO_1D_MONTHS if tf == "1d" else MAX_YAHOO_INTRADAY_MONTHS
        if len(months) > cap:
            raise HTTPException(
                status_code=400,
                detail=f"At most {cap} months per Yahoo {tf} download (requested {len(months)})",
            )
    elif venue == VENUE_ALPACA_STOCKS:
        try:
            venue_sym = validate_venue_symbol(venue_sym, venue=VENUE_ALPACA_STOCKS)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if len(months) > MAX_ALPACA_MONTHS:
            raise HTTPException(
                status_code=400,
                detail=f"At most {MAX_ALPACA_MONTHS} months per Alpaca download",
            )
    elif venue == VENUE_DUKASCOPY:
        try:
            venue_sym = validate_venue_symbol(venue_sym, venue=VENUE_DUKASCOPY)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if tf not in DUKASCOPY_INTERVALS:
            supported = ", ".join(DUKASCOPY_INTERVALS)
            raise HTTPException(
                status_code=400,
                detail=f"Dukascopy downloads support {supported} (got '{tf}')",
            )
        if len(months) > MAX_DUKASCOPY_MONTHS:
            raise HTTPException(
                status_code=400,
                detail=f"At most {MAX_DUKASCOPY_MONTHS} months per Dukascopy download",
            )
    else:
        if len(months) > MAX_BINANCE_MONTHS:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"At most {MAX_BINANCE_MONTHS} months per download (requested {len(months)})"
                ),
            )
        current_month = datetime.now(tz=UTC).strftime("%Y-%m")
        if any(m >= current_month for m in months):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Month {current_month} is not complete yet — "
                    f"choose months before {current_month}"
                ),
            )

    job = _registry(request).start(
        data_dir=_data_dir(request),
        session_factory=_session_factory(request),
        venue=venue,
        venue_symbol=venue_sym,
        interval=tf,
        months=months,
        force=body.force,
    )
    return {"job_id": job.job_id, "status": job.status, "total": job.total, "venue": venue}


@router.get("/data/download/{job_id}")
def get_data_download(job_id: str, request: Request) -> dict[str, Any]:
    """Poll one download job: overall status + per-month progress."""
    snapshot = _registry(request).snapshot(job_id)
    if snapshot is None:
        raise HTTPException(status_code=404, detail=f"Download job '{job_id}' not found")
    return snapshot


@router.post("/data/download/{job_id}/cancel")
def cancel_data_download(job_id: str, request: Request) -> dict[str, Any]:
    """Signal a running download job to stop after its current chunk."""
    snapshot = _registry(request).cancel(job_id)
    if snapshot is None:
        raise HTTPException(status_code=404, detail=f"Download job '{job_id}' not found")
    return snapshot


@router.delete("/data/{venue}/{venue_symbol}")
def delete_dataset(
    venue: str,
    venue_symbol: str,
    request: Request,
    interval: str | None = None,
) -> dict[str, Any]:
    """Delete raw + cleaned Parquet caches + manifest rows for (venue, venue_symbol[, interval]).

    Never deletes Instrument rows (hard FKs exist on orders/fills/positions).
    Sets is_active=False on is_custom=True rows when no data remains.
    """
    if venue not in _SOURCE_LABELS:
        raise HTTPException(status_code=400, detail=f"Unsupported venue '{venue}'")
    try:
        tf = validate_timeframe(interval) if interval else None
        sym = validate_venue_symbol(venue_symbol, venue=venue)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    data_dir = _data_dir(request)
    candles_base = (data_dir / "candles").resolve()
    cleaned_root = (data_dir / "cleaned").resolve()
    removed_files = 0

    with manifest_lock(data_dir):
        removed_entries, _, _ = delete_manifest_entries(data_dir, venue, sym, interval=tf)

        candles_root = (candles_base / venue / sym).resolve()
        if candles_root.is_relative_to(candles_base):
            target_dirs = [candles_root / tf] if tf else [candles_root]
            for tdir in target_dirs:
                resolved = tdir.resolve()
                if resolved.is_relative_to(candles_base) and resolved.exists():
                    removed_files += sum(1 for p in resolved.rglob("*.parquet"))
                    shutil.rmtree(resolved)
                    _prune_empty_dirs(resolved.parent, candles_base)

        if cleaned_root.exists():
            for version_dir in cleaned_root.iterdir():
                if not version_dir.is_dir():
                    continue
                ctarget = (
                    version_dir / venue / sym / tf if tf else version_dir / venue / sym
                ).resolve()
                if ctarget.is_relative_to(cleaned_root) and ctarget.exists():
                    shutil.rmtree(ctarget)
                    _prune_empty_dirs(ctarget.parent, cleaned_root)

        remaining_manifest = load_data_manifest(data_dir)
        has_remaining = any(
            e.venue == venue and e.venue_symbol == sym and e.status in _ACTIVE_STATUSES
            for e in remaining_manifest.entries.values()
        )
        snapshots = load_universe_snapshots(data_dir)

    with _session_factory(request)() as session:
        stmt = delete(DataManifestRow).where(
            DataManifestRow.venue == venue, DataManifestRow.venue_symbol == sym
        )
        if tf is not None:
            stmt = stmt.where(DataManifestRow.interval == tf)
        session.execute(stmt)
        session.execute(delete(UniverseSnapshotRow).where(UniverseSnapshotRow.venue == venue))
        for snap in snapshots.snapshots.values():
            if snap.venue != venue:
                continue
            for snap_sym in snap.venue_symbols:
                session.add(
                    UniverseSnapshotRow(month=snap.month, venue=snap.venue, venue_symbol=snap_sym)
                )
        inst = session.get(Instrument, f"{venue}:{sym}")
        deactivated = False
        if inst is not None and inst.is_custom and not has_remaining:
            inst.is_active = False
            deactivated = True
        session.commit()

    return {
        "venue": venue,
        "venue_symbol": sym,
        "interval": tf,
        "removed_months": len(removed_entries),
        "removed_files": removed_files,
        "instrument_deactivated": deactivated,
    }


@router.delete("/data/instruments/{venue}/{venue_symbol}")
def remove_custom_instrument(
    venue: str,
    venue_symbol: str,
    request: Request,
) -> dict[str, Any]:
    """Explicitly delete an unused is_custom=True Instrument row (never runs on dataset delete)."""
    sym = venue_symbol.strip().upper()
    inst_id = f"{venue}:{sym}"
    manifest = load_data_manifest(_data_dir(request))
    if any(e.venue == venue and e.venue_symbol == sym for e in manifest.entries.values()):
        raise HTTPException(
            status_code=409,
            detail="Delete all downloaded data for this symbol before removing the instrument.",
        )

    with _session_factory(request)() as session:
        inst = session.get(Instrument, inst_id)
        if inst is None:
            raise HTTPException(status_code=404, detail=f"Instrument '{inst_id}' not found")
        if not inst.is_custom:
            raise HTTPException(
                status_code=400,
                detail="Only custom uploaded instruments can be removed.",
            )
        has_order = session.execute(
            select(OrderRow.id).where(OrderRow.instrument_id == inst_id).limit(1)
        ).first()
        has_fill = session.execute(
            select(FillRow.id).where(FillRow.instrument_id == inst_id).limit(1)
        ).first()
        has_pos = session.execute(
            select(PositionRow.id).where(PositionRow.instrument_id == inst_id).limit(1)
        ).first()
        if has_order or has_fill or has_pos:
            raise HTTPException(
                status_code=409,
                detail="Instrument is referenced by trading history and cannot be deleted.",
            )
        session.delete(inst)
        session.commit()

    return {"removed_instrument_id": inst_id}
