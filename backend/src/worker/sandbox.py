"""Child subprocess sandbox limits (RLIMIT_CPU, optional RLIMIT_AS, output cap)."""

from __future__ import annotations

import subprocess
import sys
import threading
from collections.abc import Callable
from pathlib import Path
from typing import IO

if sys.platform != "win32":
    import resource

    def _build_posix_preexec(cpu_seconds: int, memory_mb: int | None) -> Callable[[], None]:
        def _apply() -> None:
            if cpu_seconds > 0:
                resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
            if memory_mb is not None and memory_mb > 0:
                limit_bytes = int(memory_mb) * 1024 * 1024
                try:
                    _soft, hard = resource.getrlimit(resource.RLIMIT_AS)
                    target = (
                        limit_bytes if hard == resource.RLIM_INFINITY else min(limit_bytes, hard)
                    )
                    resource.setrlimit(resource.RLIMIT_AS, (target, target))
                except (ValueError, OSError):
                    # Host hard cap may already be below requested RLIMIT_AS
                    pass

        return _apply


MAX_CHILD_OUTPUT_BYTES = 262_144


def make_rlimit_preexec(
    *,
    cpu_seconds: int = 30,
    memory_mb: int | None = None,
) -> Callable[[], None] | None:
    """Build a POSIX preexec_fn applying RLIMIT_CPU and optional RLIMIT_AS (None on Windows)."""
    if sys.platform != "win32":
        return _build_posix_preexec(cpu_seconds, memory_mb)
    return None


def read_capped_streams(
    proc: subprocess.Popen[bytes],
    *,
    max_bytes: int = MAX_CHILD_OUTPUT_BYTES,
) -> tuple[str, str, bool]:
    """Drain stdout/stderr concurrently and cap retained bytes.

    A child that outruns the OS pipe buffer (4 KB on Windows, 64 KB on Linux) blocks in
    write(), so reading stdout then stderr after wait() deadlocks. Read both at once and
    close the pipes once capped so the child stops blocking.
    """
    chunks: dict[str, bytes] = {}

    def _drain(key: str, stream: IO[bytes] | None) -> None:
        if stream is None:
            chunks[key] = b""
            return
        chunks[key] = stream.read(max_bytes + 1)
        stream.close()  # unblock a child still writing past the cap

    threads = [
        threading.Thread(target=_drain, args=("stdout", proc.stdout), daemon=True),
        threading.Thread(target=_drain, args=("stderr", proc.stderr), daemon=True),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    stdout_bytes = chunks.get("stdout", b"")
    stderr_bytes = chunks.get("stderr", b"")
    truncated = len(stdout_bytes) > max_bytes or len(stderr_bytes) > max_bytes
    stdout_text = stdout_bytes[:max_bytes].decode("utf-8", "replace")
    stderr_text = stderr_bytes[:max_bytes].decode("utf-8", "replace")
    return stdout_text, stderr_text, truncated


def read_capped_file(path: Path, *, max_bytes: int = MAX_CHILD_OUTPUT_BYTES) -> tuple[str, bool]:
    """Read up to max_bytes from the tail of a child log file without pipe deadlock."""
    if not path.exists():
        return "", False
    size = path.stat().st_size
    truncated = size > max_bytes
    with path.open("rb") as fh:
        if truncated:
            fh.seek(size - max_bytes)
        data = fh.read(max_bytes)
    return data.decode("utf-8", "replace"), truncated
