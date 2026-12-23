"""Bounded background job runner for Binance, Yahoo, Alpaca, and Dukascopy downloads."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy.orm import Session, sessionmaker

from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    VENUE_DUKASCOPY,
    VENUE_YAHOO,
    download_month_archive,
    load_data_manifest,
)
from quant_engine.data.alpaca_data import AlpacaFeedError
from quant_engine.data.alpaca_writer import download_alpaca_range, ensure_alpaca_instrument
from quant_engine.data.contracts import (
    VENUE_ALPACA_STOCKS,
    ArchiveNotFoundError,
    ChecksumMismatchError,
    RateLimitExceededError,
    raw_month_parquet_path,
)
from quant_engine.data.dukascopy_data import (
    download_dukascopy_range,
    ensure_dukascopy_instrument,
)
from quant_engine.data.manifests import DataManifestEntry, DataManifestFile
from quant_engine.data.yahoo_writer import download_yahoo_range, ensure_yahoo_instrument
from quant_engine.db import import_manifests_to_db, session_scope

logger = logging.getLogger(__name__)
MAX_DOWNLOAD_WORKERS = 2


@dataclass
class MonthState:
    month: str
    status: str = "pending"
    bar_count: int = 0
    gap_count: int = 0
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "month": self.month,
            "status": self.status,
            "bar_count": self.bar_count,
            "gap_count": self.gap_count,
            "error": self.error,
        }


@dataclass
class DownloadJob:
    job_id: str
    venue_symbol: str
    interval: str
    months: list[MonthState]
    venue: str = VENUE_BINANCE_SPOT
    status: str = "running"
    done: int = 0
    skipped: int = 0
    failed: int = 0
    error: str | None = None
    sync_warning: str | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)
    total: int = field(init=False)

    def __post_init__(self) -> None:
        self.total = len(self.months)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "venue": self.venue,
            "venue_symbol": self.venue_symbol,
            "interval": self.interval,
            "status": self.status,
            "total": self.total,
            "done": self.done,
            "skipped": self.skipped,
            "failed": self.failed,
            "error": self.error,
            "sync_warning": self.sync_warning,
            "months": [m.to_dict() for m in self.months],
        }


class DownloadJobRegistry:
    """Thread-safe bounded executor of in-flight/completed download jobs."""

    def __init__(self, *, max_workers: int = MAX_DOWNLOAD_WORKERS) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, DownloadJob] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=max(1, max_workers),
            thread_name_prefix="quant-download",
        )

    def shutdown(self) -> None:
        with self._lock:
            for job in self._jobs.values():
                if job.status == "running":
                    job.cancel_event.set()
        self._executor.shutdown(wait=False, cancel_futures=True)

    def start(
        self,
        *,
        data_dir: Path,
        session_factory: sessionmaker[Session],
        venue_symbol: str,
        interval: str,
        months: list[str],
        force: bool,
        venue: str = VENUE_BINANCE_SPOT,
    ) -> DownloadJob:
        job = DownloadJob(
            job_id=uuid.uuid4().hex,
            venue=venue,
            venue_symbol=venue_symbol,
            interval=interval,
            months=[MonthState(month=m) for m in months],
        )
        with self._lock:
            self._jobs[job.job_id] = job
        self._executor.submit(self._run_job, job, data_dir, session_factory, force)
        return job

    def cancel(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return None
            if job.status == "running":
                job.cancel_event.set()
            return job.to_dict()

    def snapshot(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return None if job is None else job.to_dict()

    def latest_failures_by_key(self) -> dict[tuple[str, str, str], int]:
        """Return failed month counts from the latest job per (venue, symbol, interval)."""
        with self._lock:
            jobs = list(self._jobs.values())
        out: dict[tuple[str, str, str], int] = {}
        for job in jobs:
            key = (job.venue, job.venue_symbol, job.interval)
            if job.failed > 0:
                out[key] = job.failed
            elif job.status == "succeeded":
                out.pop(key, None)
        return out

    def _mark_month(self, job: DownloadJob, idx: int, **fields: Any) -> None:
        with self._lock:
            month = job.months[idx]
            for key, value in fields.items():
                setattr(month, key, value)

    def _sync_db(
        self, job: DownloadJob, data_dir: Path, session_factory: sessionmaker[Session]
    ) -> None:
        try:
            with session_scope(session_factory) as session:
                if job.venue == VENUE_YAHOO:
                    ensure_yahoo_instrument(session, job.venue_symbol)
                elif job.venue == VENUE_ALPACA_STOCKS:
                    ensure_alpaca_instrument(session, job.venue_symbol)
                elif job.venue == VENUE_DUKASCOPY:
                    ensure_dukascopy_instrument(session, job.venue_symbol)
                import_manifests_to_db(session, data_dir)
        except Exception as exc:
            logger.exception("Failed syncing manifest to Postgres for job %s", job.job_id)
            with self._lock:
                job.sync_warning = f"Files saved, DB sync failed: {exc}"

    def _finalize_range_job(
        self,
        job: DownloadJob,
        written: list[DataManifestEntry],
        skipped: int,
        data_dir: Path,
        session_factory: sessionmaker[Session],
        label: str,
    ) -> None:
        by_month = {e.month: e for e in written}
        for idx, ms in enumerate(job.months):
            entry = by_month.get(ms.month)
            if entry is not None:
                self._mark_month(
                    job,
                    idx,
                    status=entry.status,
                    bar_count=entry.bar_count,
                    gap_count=entry.gap_count,
                )
                with self._lock:
                    job.done += 1
            else:
                self._mark_month(job, idx, status="skipped", error="No bars returned")
                with self._lock:
                    job.skipped += 1
        if skipped > 0 and job.skipped == 0:
            with self._lock:
                job.skipped = skipped
        if written:
            self._sync_db(job, data_dir, session_factory)
        with self._lock:
            if job.cancel_event.is_set():
                job.status = "cancelled"
            elif not written and skipped == 0:
                job.status = "failed"
                job.error = f"No closed {label} bars for {job.venue_symbol} {job.interval}"
            else:
                job.status = "succeeded"

    def _run_range_job(
        self,
        job: DownloadJob,
        data_dir: Path,
        session_factory: sessionmaker[Session],
        force: bool,
    ) -> None:
        if not job.months:
            with self._lock:
                job.status = "failed"
                job.error = "No months requested"
            return
        start_m, end_m = job.months[0].month, job.months[-1].month
        for idx in range(len(job.months)):
            self._mark_month(job, idx, status="running")
        try:
            if job.venue == VENUE_YAHOO:
                written, skipped = download_yahoo_range(
                    job.venue_symbol,
                    job.interval,
                    start_m,
                    end_m,
                    data_dir=data_dir,
                    force=force,
                    cancel_check=job.cancel_event.is_set,
                )
                label = "Yahoo"
            elif job.venue == VENUE_ALPACA_STOCKS:
                written, skipped = download_alpaca_range(
                    job.venue_symbol,
                    job.interval,
                    start_m,
                    end_m,
                    data_dir=data_dir,
                    force=force,
                    cancel_check=job.cancel_event.is_set,
                )
                label = "Alpaca"
            else:
                written = download_dukascopy_range(
                    job.venue_symbol,
                    job.interval,
                    start_m,
                    end_m,
                    data_dir=data_dir,
                    force=force,
                    cancel_check=job.cancel_event.is_set,
                )
                skipped = 0
                label = "Dukascopy"
            self._finalize_range_job(job, written, skipped, data_dir, session_factory, label)
        except (AlpacaFeedError, RateLimitExceededError, httpx.HTTPError, ValueError, OSError) as e:
            for idx, ms in enumerate(job.months):
                if ms.status == "running":
                    self._mark_month(job, idx, status="failed", error=str(e))
            with self._lock:
                job.failed = len(job.months)
                job.status = "failed"
                job.error = str(e)

    def _run_job(
        self,
        job: DownloadJob,
        data_dir: Path,
        session_factory: sessionmaker[Session],
        force: bool,
    ) -> None:
        if job.venue in (VENUE_YAHOO, VENUE_ALPACA_STOCKS, VENUE_DUKASCOPY):
            self._run_range_job(job, data_dir, session_factory, force)
            return

        downloaded_any = False
        try:
            manifest = load_data_manifest(data_dir)
            for idx, month in enumerate(job.months):
                if job.cancel_event.is_set():
                    self._mark_month(job, idx, status="skipped", error="Cancelled")
                    with self._lock:
                        job.skipped += 1
                    continue
                self._mark_month(job, idx, status="running")
                key = DataManifestFile.key_for(
                    VENUE_BINANCE_SPOT, job.venue_symbol, job.interval, month.month
                )
                existing = manifest.entries.get(key)
                path = raw_month_parquet_path(
                    data_dir,
                    job.venue_symbol,
                    month.month,
                    venue=VENUE_BINANCE_SPOT,
                    interval=job.interval,
                )
                if (
                    existing is not None
                    and existing.status == "ready"
                    and path.exists()
                    and not force
                ):
                    self._mark_month(
                        job,
                        idx,
                        status="skipped",
                        bar_count=existing.bar_count,
                        gap_count=existing.gap_count,
                    )
                    with self._lock:
                        job.skipped += 1
                    continue
                try:
                    entry = download_month_archive(
                        job.venue_symbol,
                        month.month,
                        data_dir=data_dir,
                        interval=job.interval,
                        force=force,
                    )
                    self._mark_month(
                        job,
                        idx,
                        status="ready",
                        bar_count=entry.bar_count,
                        gap_count=entry.gap_count,
                    )
                    with self._lock:
                        job.done += 1
                    downloaded_any = True
                except (
                    ArchiveNotFoundError,
                    ChecksumMismatchError,
                    RateLimitExceededError,
                    httpx.HTTPError,
                    ValueError,
                    OSError,
                ) as exc:
                    self._mark_month(job, idx, status="failed", error=str(exc))
                    with self._lock:
                        job.failed += 1
                time.sleep(0.15)

            if downloaded_any or job.skipped > 0:
                self._sync_db(job, data_dir, session_factory)
            with self._lock:
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                else:
                    job.status = "succeeded" if job.failed == 0 else "failed"
        except Exception as exc:
            logger.exception("Unhandled error in download job %s", job.job_id)
            with self._lock:
                job.status = "failed"
                job.error = str(exc)
