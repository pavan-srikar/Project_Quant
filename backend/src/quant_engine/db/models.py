"""SQLAlchemy 2.0 ORM models for instruments, manifests, persistence, and fenced queue."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from quant_engine.db.models_base import Base, utc_now
from quant_engine.db.models_live import LiveOrderReconciliationRow, RiskGuardConfigRow
from quant_engine.db.models_trading import (
    AccountRow,
    BrokerCredentialRow,
    FillRow,
    LedgerEntryRow,
    OrderRow,
    PositionRow,
)

__all__ = [
    "AccountRow",
    "BacktestRunRow",
    "Base",
    "BrokerCredentialRow",
    "ChartDrawingRow",
    "ChartTemplateRow",
    "DataManifestRow",
    "FillRow",
    "Instrument",
    "LedgerEntryRow",
    "LiveOrderReconciliationRow",
    "OrderRow",
    "PositionRow",
    "PythonScriptRow",
    "RiskGuardConfigRow",
    "UniverseSnapshotRow",
    "WatchlistRow",
    "WorkspaceStateRow",
    "utc_now",
]


class Instrument(Base):
    """Canonical instrument registry keyed by {venue}:{venue_symbol}."""

    __tablename__ = "instruments"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_symbol: Mapped[str] = mapped_column(String(32), index=True)
    venue: Mapped[str] = mapped_column(String(32), index=True)
    venue_symbol: Mapped[str] = mapped_column(String(32), index=True)
    asset_class: Mapped[str] = mapped_column(String(16), default="crypto")
    base_asset: Mapped[str] = mapped_column(String(16))
    quote_asset: Mapped[str] = mapped_column(String(16))
    tick_size: Mapped[Decimal] = mapped_column(Numeric(20, 10))
    step_size: Mapped[Decimal] = mapped_column(Numeric(20, 10))
    min_notional: Mapped[Decimal] = mapped_column(Numeric(20, 8))
    taker_fee_bps: Mapped[Decimal] = mapped_column(Numeric(10, 4), default=Decimal("10"))
    listed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delisted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    timezone: Mapped[str] = mapped_column(String(32), default="UTC")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_custom: Mapped[bool] = mapped_column(Boolean, default=False)
    extra_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class DataManifestRow(Base):
    """Parquet monthly archive manifest imported from data/manifests/data_manifest.json."""

    __tablename__ = "data_manifest"

    venue: Mapped[str] = mapped_column(String(32), primary_key=True)
    venue_symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    interval: Mapped[str] = mapped_column(String(16), primary_key=True)
    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    sha256: Mapped[str] = mapped_column(String(64))
    first_bar_ts: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    last_bar_ts: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    bar_count: Mapped[int] = mapped_column(Integer)
    gap_count: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default="ready")


class UniverseSnapshotRow(Base):
    """Survivorship-aware symbol presence per (month, venue)."""

    __tablename__ = "universe_snapshots"

    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    venue: Mapped[str] = mapped_column(String(32), primary_key=True)
    venue_symbol: Mapped[str] = mapped_column(String(32), primary_key=True)


class WatchlistRow(Base):
    """User watchlists persisted from oc_user_watchlists."""

    __tablename__ = "watchlists"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    symbols_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class WorkspaceStateRow(Base):
    """DB-backed terminal workspace keys (oc_active_watchlist_id, oc_flagged_symbols)."""

    __tablename__ = "workspace_state"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value_json: Mapped[Any] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class ChartDrawingRow(Base):
    """Per-symbol chart drawings persisted from oc_drawings_${symbol}."""

    __tablename__ = "chart_drawings"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    drawing_json: Mapped[dict[str, Any]] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class ChartTemplateRow(Base):
    """Saved chart templates persisted from oc_chart_templates."""

    __tablename__ = "chart_templates"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), unique=True)
    layout_type: Mapped[str] = mapped_column(String(32), default="SINGLE")
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    panels_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class PythonScriptRow(Base):
    """Built-in or vetted Python strategy scripts."""

    __tablename__ = "python_scripts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[str] = mapped_column(Text, default="")
    mode: Mapped[str] = mapped_column(String(16), default="on_bar")
    source_code: Mapped[str] = mapped_column(Text)
    source_hash: Mapped[str] = mapped_column(String(64))
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class BacktestRunRow(Base):
    """Fenced durable backtest job queue and run metadata."""

    __tablename__ = "backtest_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_type: Mapped[str] = mapped_column(String(32), default="backtest", index=True)
    status: Mapped[str] = mapped_column(String(16), default="queued", index=True)
    claimed_by: Mapped[str | None] = mapped_column(String(128), nullable=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    lease_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    script_id: Mapped[str | None] = mapped_column(
        ForeignKey("python_scripts.id"), nullable=True, index=True
    )
    strategy_source_hash: Mapped[str] = mapped_column(String(64))
    engine_version: Mapped[str] = mapped_column(String(32))
    cleaner_version: Mapped[str] = mapped_column(String(32))
    sdk_version: Mapped[str] = mapped_column(String(32))
    data_manifest_hash: Mapped[str] = mapped_column(String(64))
    universe_snapshot_id: Mapped[str] = mapped_column(String(64))
    instrument_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    interval: Mapped[str] = mapped_column(String(16))
    start_ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end_ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    params_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    seed: Mapped[int | None] = mapped_column(Integer, nullable=True)
    venue: Mapped[str] = mapped_column(String(32))
    fee_slippage_model: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    metrics_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    artifact_dir: Mapped[str] = mapped_column(String(256))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
