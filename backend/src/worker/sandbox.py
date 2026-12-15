"""Child subprocess sandbox limits (RLIMIT_CPU, optional RLIMIT_AS, output cap)."""

from __future__ import annotations

import resource
import subprocess
from collections.abc import Callable

MAX_CHILD_OUTPUT_BYTES = 262_144


def make_rlimit_preexec(
    *,
    cpu_seconds: int = 30,
    memory_mb: int | None = None,
) -> Callable[[], None]:
    """Build a POSIX preexec_fn applying RLIMIT_CPU and optional RLIMIT_AS."""

    def _apply() -> None:
        if cpu_seconds > 0:
            resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
        if memory_mb is not None and memory_mb > 0:
            limit_bytes = int(memory_mb) * 1024 * 1024
            try:
                _soft, hard = resource.getrlimit(resource.RLIMIT_AS)
                target = limit_bytes if hard == resource.RLIM_INFINITY else min(limit_bytes, hard)
                resource.setrlimit(resource.RLIMIT_AS, (target, target))
            except (ValueError, OSError):
                # Host hard cap may already be below requested RLIMIT_AS
                pass

    return _apply


def read_capped_streams(
    proc: subprocess.Popen[bytes],
    *,
    max_bytes: int = MAX_CHILD_OUTPUT_BYTES,
) -> tuple[str, str, bool]:
    """Read stdout/stderr from a finished subprocess, capping total retained bytes."""
    stdout_bytes = proc.stdout.read(max_bytes + 1) if proc.stdout else b""
    stderr_bytes = proc.stderr.read(max_bytes + 1) if proc.stderr else b""
    truncated = len(stdout_bytes) > max_bytes or len(stderr_bytes) > max_bytes
    stdout_text = stdout_bytes[:max_bytes].decode("utf-8", "replace")
    stderr_text = stderr_bytes[:max_bytes].decode("utf-8", "replace")
    return stdout_text, stderr_text, truncated
