"""FastAPI configuration (strictly localhost-bound by default)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _parse_cors_origins() -> list[str]:
    raw = os.environ.get("QUANT_CORS_ORIGINS", "").strip()
    if not raw:
        return ["http://localhost:5173"]
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


@dataclass(frozen=True)
class AppConfig:
    """Server runtime configuration."""

    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("QUANT_DATA_DIR", "data")))
    database_url: str | None = field(
        default_factory=lambda: os.environ.get("QUANT_DATABASE_URL") or None
    )
    cors_origins: list[str] = field(default_factory=_parse_cors_origins)
    host: str = "127.0.0.1"
    port: int = field(default_factory=lambda: int(os.environ.get("QUANT_API_PORT", "8000")))
    enable_upstream_ws: bool = field(
        default_factory=lambda: os.environ.get("QUANT_UPSTREAM_WS", "0") == "1"
    )
    enable_upstream_rest: bool = field(
        default_factory=lambda: (
            False
            if "PYTEST_CURRENT_TEST" in os.environ
            else os.environ.get("QUANT_UPSTREAM_REST", "1") == "1"
        )
    )
    seed_on_startup: bool = True
