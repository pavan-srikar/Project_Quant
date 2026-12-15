"""SQLAlchemy 2.0 ORM models for trading accounts, credentials, orders, fills, and positions."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import DateTime, ForeignKey, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from quant_engine.db.models_base import Base, utc_now


class AccountRow(Base):
    """Paper or live trading account header."""

    __tablename__ = "accounts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    label: Mapped[str] = mapped_column(String(128))
    venue: Mapped[str] = mapped_column(String(32), default="binance_spot")
    quote_currency: Mapped[str] = mapped_column(String(16), default="USDT")
    initial_cash: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    cash: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class BrokerCredentialRow(Base):
    """Encrypted broker API key store (master key lives outside DB/repo)."""

    __tablename__ = "broker_credentials"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    venue: Mapped[str] = mapped_column(String(32), index=True)
    label: Mapped[str] = mapped_column(String(128))
    encrypted_payload: Mapped[str] = mapped_column(Text)
    key_id: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class OrderRow(Base):
    """Persisted order lifecycle record."""

    __tablename__ = "orders"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), index=True)
    client_order_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    side: Mapped[str] = mapped_column(String(8))
    order_type: Mapped[str] = mapped_column(String(16))
    qty: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    sl_price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    tp_price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    status: Mapped[str] = mapped_column(String(24), index=True)
    filled_qty: Mapped[Decimal] = mapped_column(Numeric(24, 10), default=Decimal("0"))
    avg_fill_price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class FillRow(Base):
    """Executed fill record."""

    __tablename__ = "fills"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), index=True)
    side: Mapped[str] = mapped_column(String(8))
    source: Mapped[str] = mapped_column(String(24))
    raw_price: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    fill_price: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    qty: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    notional: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    fee: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    realized_pnl: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class PositionRow(Base):
    """Open position record."""

    __tablename__ = "positions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    instrument_id: Mapped[str] = mapped_column(ForeignKey("instruments.id"), index=True)
    side: Mapped[str] = mapped_column(String(8), default="LONG")
    qty: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    avg_entry: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    sl_price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    tp_price: Mapped[Decimal | None] = mapped_column(Numeric(24, 10), nullable=True)
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class LedgerEntryRow(Base):
    """Cash ledger movement."""

    __tablename__ = "ledger_entries"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    fill_id: Mapped[str | None] = mapped_column(ForeignKey("fills.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(24))
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    cash_after: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
