"""SQLAlchemy 2.0 ORM models for Phase 6 Risk Guard and live order reconciliation."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from quant_engine.db.models_base import Base, utc_now


class RiskGuardConfigRow(Base):
    """Per-account pre-trade Risk Guard limits, whitelist, and kill-switch."""

    __tablename__ = "risk_guard_configs"

    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    max_order_notional: Mapped[Decimal] = mapped_column(Numeric(24, 8), default=Decimal("10000"))
    max_position_notional: Mapped[Decimal] = mapped_column(Numeric(24, 8), default=Decimal("25000"))
    daily_drawdown_limit_pct: Mapped[Decimal] = mapped_column(
        Numeric(10, 4), default=Decimal("5.0")
    )
    symbol_whitelist_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    kill_switch_active: Mapped[bool] = mapped_column(Boolean, default=False)
    allow_custom_scripts_live: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class LiveOrderReconciliationRow(Base):
    """Order state machine persisted across placed -> unknown -> reconciled / canceled."""

    __tablename__ = "live_order_reconciliations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    venue: Mapped[str] = mapped_column(String(32))
    venue_symbol: Mapped[str] = mapped_column(String(32), index=True)
    client_order_id: Mapped[str] = mapped_column(String(64), unique=True)
    exchange_order_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    side: Mapped[str] = mapped_column(String(8))
    order_type: Mapped[str] = mapped_column(String(16))
    requested_qty: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    executed_qty: Mapped[Decimal] = mapped_column(Numeric(24, 10), default=Decimal("0"))
    avg_fill_price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    state: Mapped[str] = mapped_column(String(24), index=True, default="placed")
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )
