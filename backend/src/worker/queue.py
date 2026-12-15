"""Fenced durable job queue over Postgres backtest_runs (SKIP LOCKED + lease_token)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from quant_engine.db.models import BacktestRunRow


@dataclass(frozen=True)
class ClaimedJob:
    """Fenced job lease claimed by a worker supervisor."""

    run_id: str
    job_type: str
    lease_token: str
    attempts: int
    script_id: str | None
    instrument_ids: list[str]
    interval: str
    start_ts: datetime
    end_ts: datetime
    params_json: dict[str, Any]
    seed: int | None
    venue: str
    artifact_dir: str


def claim_next_job(
    session: Session,
    worker_id: str,
    *,
    lease_seconds: int = 30,
    now: datetime | None = None,
) -> ClaimedJob | None:
    """Atomically claim one queued or lease-expired backtest job with a new UUID lease_token."""
    current = now or datetime.now(tz=UTC)
    stmt = (
        select(BacktestRunRow)
        .where(
            (BacktestRunRow.status == "queued")
            | ((BacktestRunRow.status == "running") & (BacktestRunRow.lease_expires_at < current))
        )
        .order_by(BacktestRunRow.created_at.asc())
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    row = session.execute(stmt).scalar_one_or_none()
    if row is None:
        return None

    token = str(uuid.uuid4())
    row.status = "running"
    row.claimed_by = worker_id
    row.claimed_at = current
    if row.started_at is None:
        row.started_at = current
    row.heartbeat_at = current
    row.lease_expires_at = current + timedelta(seconds=lease_seconds)
    row.lease_token = token
    row.attempts = row.attempts + 1
    session.flush()

    return ClaimedJob(
        run_id=row.id,
        job_type=row.job_type,
        lease_token=token,
        attempts=row.attempts,
        script_id=row.script_id,
        instrument_ids=list(row.instrument_ids),
        interval=row.interval,
        start_ts=row.start_ts,
        end_ts=row.end_ts,
        params_json=dict(row.params_json),
        seed=row.seed,
        venue=row.venue,
        artifact_dir=row.artifact_dir,
    )


def renew_heartbeat(
    session: Session,
    run_id: str,
    lease_token: str,
    *,
    lease_seconds: int = 30,
    now: datetime | None = None,
) -> tuple[bool, bool]:
    """Extend lease conditional on matching lease_token.

    Returns (lease_valid, cancel_requested). If lease_valid is False, the caller is a zombie.
    """
    current = now or datetime.now(tz=UTC)
    stmt = (
        update(BacktestRunRow)
        .where(
            BacktestRunRow.id == run_id,
            BacktestRunRow.status == "running",
            BacktestRunRow.lease_token == lease_token,
        )
        .values(
            heartbeat_at=current,
            lease_expires_at=current + timedelta(seconds=lease_seconds),
        )
        .returning(BacktestRunRow.cancel_requested)
    )
    result = session.execute(stmt).first()
    if result is None:
        return False, False
    return True, bool(result[0])


def finish_job(
    session: Session,
    run_id: str,
    lease_token: str,
    *,
    status: str,
    metrics_json: dict[str, Any] | None = None,
    error_message: str | None = None,
    now: datetime | None = None,
) -> bool:
    """Finalize job conditional on matching lease_token (fences out zombie workers)."""
    if status not in ("succeeded", "failed", "canceled"):
        raise ValueError(f"Invalid terminal status '{status}'")
    current = now or datetime.now(tz=UTC)
    stmt = (
        update(BacktestRunRow)
        .where(
            BacktestRunRow.id == run_id,
            BacktestRunRow.status == "running",
            BacktestRunRow.lease_token == lease_token,
        )
        .values(
            status=status,
            metrics_json=metrics_json,
            error_message=error_message,
            finished_at=current,
        )
        .returning(BacktestRunRow.id)
    )
    updated = session.execute(stmt).first()
    return updated is not None
