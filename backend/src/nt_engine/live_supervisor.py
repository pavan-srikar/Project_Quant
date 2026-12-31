"""Subprocess lifecycle supervisor for NautilusTrader live strategy nodes."""

from __future__ import annotations

import ctypes
import os
import signal
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from quant_engine.db.models import LiveStrategyRunRow
from quant_engine.db.session import session_scope

DEFAULT_RUN_DIR = Path.home() / ".config" / "project_quant" / "live_runs"


def _stop_flag_path(run_dir: Path, run_id: str) -> Path:
    return run_dir / f"{run_id}.stop"


def _pid_path(run_dir: Path, run_id: str) -> Path:
    return run_dir / f"{run_id}.pid"


def _win32_pid_alive(pid: int) -> bool:
    """Liveness probe for Windows.

    os.kill(pid, 0) is NOT a probe there: signal 0 is CTRL_C_EVENT, so CPython fires
    GenerateConsoleCtrlEvent at that process group. Ask the kernel instead.
    """
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]  # win32-only symbol
    process_query_limited_information = 0x1000
    still_active = 259
    # HANDLE is pointer-sized: without restype the 64-bit handle truncates to c_int.
    kernel32.OpenProcess.restype = ctypes.c_void_p
    kernel32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    kernel32.GetExitCodeProcess.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong)]
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel32.OpenProcess(process_query_limited_information, False, pid)
    if not handle:
        return False
    try:
        code = ctypes.c_ulong(0)
        if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return False
        return code.value == still_active
    finally:
        kernel32.CloseHandle(handle)


def _win32_kill_tree(pid: int) -> bool:
    """Force-kill a pid and its children. Windows has no process groups for killpg."""
    try:
        out = subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return out.returncode == 0


def _pid_matches_run(pid: int, run_id: str) -> bool:
    if sys.platform == "win32":
        # No /proc on Windows; read the command line through CIM (one shot, kill() only).
        try:
            out = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine",
                ],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            return False
        return out.returncode == 0 and run_id in out.stdout
    cmdline_path = Path(f"/proc/{pid}/cmdline")
    if not cmdline_path.exists():
        return False
    try:
        cmdline = cmdline_path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return False
    return run_id in cmdline


def _unlink_quiet(path: Path) -> None:
    try:
        if path.exists():
            path.unlink()
    except OSError:
        pass


def is_pid_alive(pid: int, *, run_id: str | None = None) -> bool:
    if pid <= 0:
        return False
    if sys.platform == "win32":
        # poll_health() runs per HTTP request, so no subprocess spawn here and no run_id
        # check: kill() re-verifies the command line before terminating.
        return _win32_pid_alive(pid)
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    stat_path = Path(f"/proc/{pid}/stat")
    if stat_path.exists():
        try:
            raw = stat_path.read_text(encoding="utf-8")
            state = raw.rsplit(")", 1)[1].strip().split(" ", 1)[0]
            if state == "Z":
                return False
        except Exception:
            pass
    if run_id is not None and not _pid_matches_run(pid, run_id):
        return False
    return True


class LiveNodeSupervisor:
    """Spawns, monitors, stops, and recovers single-strategy live_node subprocesses."""

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        *,
        run_dir: Path | None = None,
        spawn_cmd: list[str] | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._run_dir = run_dir or DEFAULT_RUN_DIR
        self._run_dir.mkdir(parents=True, exist_ok=True)
        self._spawn_cmd = spawn_cmd
        self._procs: dict[str, subprocess.Popen[bytes]] = {}

    def start(self, run_id: str) -> int:
        """Spawn a detached live_node subprocess for an existing LiveStrategyRunRow."""
        flag = _stop_flag_path(self._run_dir, run_id)
        if flag.exists():
            flag.unlink()
        cmd = (
            list(self._spawn_cmd)
            if self._spawn_cmd is not None
            else [
                sys.executable,
                "-m",
                "nt_engine.live_node",
                "--run-id",
                run_id,
                "--stop-file",
                str(flag),
            ]
        )
        env = dict(os.environ)
        node_id = f"node-{uuid.uuid4().hex[:12]}"
        proc = subprocess.Popen(cmd, env=env, start_new_session=True)
        self._procs[run_id] = proc
        _pid_path(self._run_dir, run_id).write_text(str(proc.pid), encoding="utf-8")
        with session_scope(self._session_factory) as session:
            row = session.get(LiveStrategyRunRow, run_id)
            if row is not None:
                row.status = "starting"
                row.node_instance_id = node_id
                row.started_at = datetime.now(tz=UTC)
                row.error_message = None
        return proc.pid

    def request_stop(self, run_id: str) -> bool:
        """Write stop flag and transition active row to stopping (no-op on terminal rows)."""
        with session_scope(self._session_factory) as session:
            row = session.get(LiveStrategyRunRow, run_id)
            if row is None:
                return False
            if row.status in ("starting", "running"):
                _stop_flag_path(self._run_dir, run_id).write_text("stop", encoding="utf-8")
                row.status = "stopping"
            return True

    def request_stop_for_account(self, account_id: str) -> int:
        """Request stop for all active live nodes belonging to account_id."""
        with session_scope(self._session_factory) as session:
            ids = (
                session.execute(
                    select(LiveStrategyRunRow.id).where(
                        LiveStrategyRunRow.account_id == account_id,
                        LiveStrategyRunRow.status.in_(("starting", "running")),
                    )
                )
                .scalars()
                .all()
            )
        count = 0
        for rid in ids:
            if self.request_stop(rid):
                count += 1
        return count

    def kill(self, run_id: str) -> None:
        """Force-terminate a live_node process group by handle or verified PID file."""
        proc = self._procs.pop(run_id, None)
        if proc is not None and proc.poll() is None:
            if sys.platform == "win32":
                if not _win32_kill_tree(proc.pid):
                    proc.kill()
            else:
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                except OSError:
                    proc.send_signal(signal.SIGKILL)
            try:
                proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=3.0)
            return
        pid_file = _pid_path(self._run_dir, run_id)
        if pid_file.exists():
            try:
                pid = int(pid_file.read_text(encoding="utf-8").strip())
                alive = is_pid_alive(pid, run_id=run_id)
                if alive and sys.platform == "win32":
                    # is_pid_alive() skips the cmdline check on Windows (poll_health hammers
                    # it per request), so verify the run here before killing.
                    alive = _pid_matches_run(pid, run_id)
                if alive:
                    if sys.platform == "win32":
                        if not _win32_kill_tree(pid):
                            os.kill(pid, signal.SIGTERM)
                    else:
                        try:
                            os.killpg(os.getpgid(pid), signal.SIGKILL)
                        except OSError:
                            os.kill(pid, signal.SIGKILL)
            except (ValueError, OSError):
                pass

    def poll_health(self, run_id: str) -> str | None:
        """Reconcile subprocess liveness into LiveStrategyRunRow.status."""
        proc = self._procs.get(run_id)
        dead = False
        rc: int | None = None
        if proc is not None:
            rc = proc.poll()
            if rc is not None:
                dead = True
                self._procs.pop(run_id, None)
        else:
            pid_file = _pid_path(self._run_dir, run_id)
            if pid_file.exists():
                try:
                    pid = int(pid_file.read_text(encoding="utf-8").strip())
                except ValueError:
                    pid = -1
                if not is_pid_alive(pid, run_id=run_id):
                    dead = True
        if not dead:
            return None
        _unlink_quiet(_pid_path(self._run_dir, run_id))
        _unlink_quiet(_stop_flag_path(self._run_dir, run_id))

        with session_scope(self._session_factory) as session:
            row = session.get(LiveStrategyRunRow, run_id)
            if row is None:
                return None
            if row.status in ("starting", "running"):
                row.status = "failed"
                row.error_message = f"Live node exited unexpectedly (rc={rc})"
                row.stopped_at = datetime.now(tz=UTC)
            elif row.status == "stopping":
                row.status = "stopped"
                row.stopped_at = datetime.now(tz=UTC)
            return row.status
