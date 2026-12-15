"""Shared SQLAlchemy DeclarativeBase and UTC timestamp helper."""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy.orm import DeclarativeBase


def utc_now() -> datetime:
    """Timezone-aware UTC timestamp helper."""
    return datetime.now(tz=UTC)


class Base(DeclarativeBase):
    """Declarative base for all Project Quant tables."""
