"""Fenced worker supervisor managing child job subprocesses, heartbeats, timeout, & cancel."""

from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from quant_engine.db.models import Instrument, PythonScriptRow
from quant_engine.db.session import create_db_engine, create_session_factory, session_scope
from worker.queue import ClaimedJob, claim_next_job, finish_job, renew_heartbeat
from worker.sandbox import make_rlimit_preexec, read_capped_file

logger = logging.getLogger("quant.worker")


def _log_event(run_id: str, status: str, duration_ms: int, error: str | None = None) -> None:
    record = {
        "run_id": run_id,
        "status": status,
        "duration_ms": duration_ms,
        "error": error,
    }
    logger.info(json.dumps(record))


def _kill_process(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=2.0)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=2.0)


def _build_job_payload(session: Session, job: ClaimedJob, data_dir: Path) -> dict[str, Any]:
    if job.job_type in ("monte_carlo", "efficient_frontier"):
        venue_symbols: list[str] = []
        instrument_specs: list[dict[str, str]] = []
        for inst_id in job.instrument_ids:
            inst = session.get(Instrument, inst_id)
            if inst is None:
                raise ValueError(f"Unknown instrument '{inst_id}'")
            venue_symbols.append(inst.venue_symbol)
            instrument_specs.append(
                {
                    "venue": inst.venue,
                    "venue_symbol": inst.venue_symbol,
                    "asset_class": inst.asset_class,
                }
            )
        return {
            "run_id": job.run_id,
            "job_type": job.job_type,
            "data_dir": str(data_dir),
            "venue": job.venue,
            "venue_symbols": venue_symbols,
            "instrument_specs": instrument_specs,
            "interval": job.interval,
            "start_ts": job.start_ts.isoformat(),
            "end_ts": job.end_ts.isoformat(),
            "params": job.params_json,
            "seed": job.seed,
        }

    if not job.script_id:
        raise ValueError("Backtest job missing script_id")
    script = session.get(PythonScriptRow, job.script_id)
    if script is None:
        raise ValueError(f"Unknown script_id '{job.script_id}'")
    if not job.instrument_ids:
        raise ValueError("Backtest job has empty instrument_ids")

    inst_id = job.instrument_ids[0]
    inst = session.get(Instrument, inst_id)
    if inst is None:
        raise ValueError(f"Unknown instrument '{inst_id}'")

    payload: dict[str, Any] = {
        "run_id": job.run_id,
        "job_type": job.job_type,
        "engine": job.engine,
        "data_dir": str(data_dir),
        "script_id": job.script_id,
        "is_builtin": bool(script.is_builtin),
        "source_code": script.source_code,
        "mode": script.mode,
        "venue": inst.venue,
        "venue_symbol": inst.venue_symbol,
        "asset_class": inst.asset_class,
        "display_symbol": inst.display_symbol,
        "base_asset": inst.base_asset,
        "quote_asset": inst.quote_asset,
        "interval": job.interval,
        "start_ts": job.start_ts.isoformat(),
        "end_ts": job.end_ts.isoformat(),
        "params": job.params_json,
        "tick_size": str(inst.tick_size),
        "step_size": str(inst.step_size),
        "min_notional": str(inst.min_notional),
        "taker_fee_bps": str(inst.taker_fee_bps),
        "slippage_bps": "0",
        "initial_cash": str(job.params_json.get("initial_cash", "10000")),
        "enforce_universe": bool(job.params_json.get("enforce_universe", True)),
    }
    extra = inst.extra_json or {}
    for key in (
        "expiration_ns",
        "activation_ns",
        "multiplier",
        "underlying",
        "margin_init",
        "margin_maint",
    ):
        if key in extra:
            payload[key] = extra[key]
    return payload


def _sanitized_child_env() -> dict[str, str]:
    """Strip DB DSN and secrets from child script runner environment."""
    allowed = {}
    # SYSTEMROOT/TEMP/TMP are required on Windows for Winsock (_overlapped) & temp files.
    for key in (
        "PATH",
        "HOME",
        "LANG",
        "LC_ALL",
        "VIRTUAL_ENV",
        "PYTHONPATH",
        "SYSTEMROOT",
        "WINDIR",
        "TEMP",
        "TMP",
    ):
        val = os.environ.get(key)
        if val is not None:
            allowed[key] = val
    return allowed


def run_one_job(
    session_factory: sessionmaker[Session],
    *,
    data_dir: Path,
    worker_id: str | None = None,
    lease_seconds: int = 30,
    heartbeat_interval: float = 0.25,
    run_timeout_seconds: float = 60.0,
) -> str | None:
    """Claim and supervise at most one queued/expired backtest run. Returns run_id or None."""
    wid = worker_id or f"worker-{os.getpid()}-{uuid.uuid4().hex[:8]}"
    with session_scope(session_factory) as session:
        job = claim_next_job(session, wid, lease_seconds=lease_seconds)
        if job is None:
            return None
        try:
            payload = _build_job_payload(session, job, data_dir)
        except Exception as exc:
            finish_job(
                session,
                job.run_id,
                job.lease_token,
                status="failed",
                error_message=str(exc),
            )
            _log_event(job.run_id, "failed", 0, str(exc))
            return job.run_id

    started_monotonic = time.monotonic()
    _log_event(job.run_id, "running", 0)

    with tempfile.TemporaryDirectory(prefix=f"quant_job_{job.run_id}_") as tmp_dir:
        input_path = Path(tmp_dir) / "input.json"
        output_path = Path(tmp_dir) / "output.json"
        stdout_path = Path(tmp_dir) / "stdout.log"
        stderr_path = Path(tmp_dir) / "stderr.log"
        input_path.write_text(json.dumps(payload), encoding="utf-8")

        with stdout_path.open("wb") as out_fh, stderr_path.open("wb") as err_fh:
            proc = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "worker.job_runner",
                    "--input",
                    str(input_path),
                    "--output",
                    str(output_path),
                ],
                env=_sanitized_child_env(),
                preexec_fn=make_rlimit_preexec(cpu_seconds=max(10, int(run_timeout_seconds))),
                stdout=out_fh,
                stderr=err_fh,
            )

        while proc.poll() is None:
            time.sleep(heartbeat_interval)
            elapsed = time.monotonic() - started_monotonic

            with session_scope(session_factory) as session:
                lease_valid, cancel_requested = renew_heartbeat(
                    session, job.run_id, job.lease_token, lease_seconds=lease_seconds
                )

            if not lease_valid:
                _kill_process(proc)
                duration_ms = int((time.monotonic() - started_monotonic) * 1000)
                _log_event(job.run_id, "fenced_out", duration_ms, "Lost lease_token to reclaim")
                return job.run_id

            if cancel_requested:
                _kill_process(proc)
                duration_ms = int((time.monotonic() - started_monotonic) * 1000)
                with session_scope(session_factory) as session:
                    finish_job(
                        session,
                        job.run_id,
                        job.lease_token,
                        status="canceled",
                        error_message="Canceled by request",
                    )
                _log_event(job.run_id, "canceled", duration_ms, "Canceled by request")
                return job.run_id

            if elapsed > run_timeout_seconds:
                _kill_process(proc)
                duration_ms = int(elapsed * 1000)
                err = f"Exceeded run_timeout={run_timeout_seconds}s"
                with session_scope(session_factory) as session:
                    finish_job(
                        session,
                        job.run_id,
                        job.lease_token,
                        status="failed",
                        error_message=err,
                    )
                _log_event(job.run_id, "failed", duration_ms, err)
                return job.run_id

        duration_ms = int((time.monotonic() - started_monotonic) * 1000)
        rc = proc.returncode
        stderr_text, _truncated = read_capped_file(stderr_path)

        with session_scope(session_factory) as session:
            if rc == 0 and output_path.exists():
                result_json = json.loads(output_path.read_text(encoding="utf-8"))
                metrics = result_json.get("metrics")
                ok = finish_job(
                    session,
                    job.run_id,
                    job.lease_token,
                    status="succeeded",
                    metrics_json=metrics,
                )
                _log_event(job.run_id, "succeeded" if ok else "fenced_out", duration_ms)
            else:
                err = stderr_text.strip() or f"Child exited with code {rc}"
                ok = finish_job(
                    session,
                    job.run_id,
                    job.lease_token,
                    status="failed",
                    error_message=err[-2000:],
                )
                _log_event(job.run_id, "failed" if ok else "fenced_out", duration_ms, err[-200:])

    return job.run_id


def serve_forever(
    *,
    data_dir: Path = Path("data"),
    poll_interval: float = 0.5,
    lease_seconds: int = 30,
    run_timeout_seconds: float = 120.0,
) -> None:
    """Poll Postgres fenced queue continuously."""
    engine = create_db_engine()
    factory = create_session_factory(engine)
    while True:
        ran = run_one_job(
            factory,
            data_dir=data_dir,
            lease_seconds=lease_seconds,
            run_timeout_seconds=run_timeout_seconds,
        )
        if ran is None:
            time.sleep(poll_interval)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    serve_forever()
