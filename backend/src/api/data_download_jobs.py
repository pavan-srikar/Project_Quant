"""In-process background job runner for Binance Vision crypto data downloads."""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy.orm import Session, sessionmaker

from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    download_month_archive,
    load_data_manifest,
)
from quant_engine.data.contracts import (
    ArchiveNotFoundError,
    ChecksumMismatchError,
    RateLimitExceededError,
    raw_month_parquet_path,
)
from quant_engine.data.manifests import DataManifestFile
from quant_engine.db import import_manifests_to_db, session_scope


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
    status: str = "running"
    done: int = 0
    skipped: int = 0
    failed: int = 0
    error: str | None = None
    total: int = field(init=False)

    def __post_init__(self) -> None:
        self.total = len(self.months)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "venue_symbol": self.venue_symbol,
            "interval": self.interval,
            "status": self.status,
            "total": self.total,
            "done": self.done,
            "skipped": self.skipped,
            "failed": self.failed,
            "error": self.error,
            "months": [m.to_dict() for m in self.months],
        }


class DownloadJobRegistry:
    """Thread-safe registry of in-flight/completed download jobs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, DownloadJob] = {}

    def start(
        self,
        *,
        data_dir: Path,
        session_factory: sessionmaker[Session],
        venue_symbol: str,
        interval: str,
        months: list[str],
        force: bool,
    ) -> DownloadJob:
        job = DownloadJob(
            job_id=uuid.uuid4().hex,
            venue_symbol=venue_symbol,
            interval=interval,
            months=[MonthState(month=m) for m in months],
        )
        with self._lock:
            self._jobs[job.job_id] = job
        thread = threading.Thread(
            target=self._run_job,
            args=(job, data_dir, session_factory, force),
            daemon=True,
            name=f"quant-download-{job.job_id[:8]}",
        )
        thread.start()
        return job

    def snapshot(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return None if job is None else job.to_dict()

    def _mark_month(self, job: DownloadJob, idx: int, **fields: Any) -> None:
        with self._lock:
            month = job.months[idx]
            for key, value in fields.items():
                setattr(month, key, value)

    def _run_job(
        self,
        job: DownloadJob,
        data_dir: Path,
        session_factory: sessionmaker[Session],
        force: bool,
    ) -> None:
        downloaded_any = False
        try:
            manifest = load_data_manifest(data_dir)
            for idx, month in enumerate(job.months):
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

            if downloaded_any:
                try:
                    with session_scope(session_factory) as session:
                        import_manifests_to_db(session, data_dir)
                except Exception:
                    pass
            with self._lock:
                job.status = "succeeded" if job.failed == 0 else "failed"
        except Exception as exc:
            with self._lock:
                job.status = "failed"
                job.error = str(exc)
