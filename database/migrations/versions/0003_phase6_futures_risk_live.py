"""Phase 6 schema update: Risk Guard configs and live order reconciliation journal.

Revision ID: 0003_phase6_futures_risk_live
Revises: 0002_phase5_research_jobs
Create Date: 2026-12-16
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_phase6_futures_risk_live"
down_revision: str | Sequence[str] | None = "0002_phase5_research_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "risk_guard_configs",
        sa.Column("account_id", sa.String(64), sa.ForeignKey("accounts.id"), primary_key=True),
        sa.Column(
            "max_order_notional",
            sa.Numeric(24, 8),
            nullable=False,
            server_default="10000",
        ),
        sa.Column(
            "max_position_notional",
            sa.Numeric(24, 8),
            nullable=False,
            server_default="25000",
        ),
        sa.Column(
            "daily_drawdown_limit_pct",
            sa.Numeric(10, 4),
            nullable=False,
            server_default="5.0",
        ),
        sa.Column("symbol_whitelist_json", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("kill_switch_active", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column(
            "allow_custom_scripts_live",
            sa.Boolean(),
            nullable=False,
            server_default="false",
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "live_order_reconciliations",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "account_id", sa.String(64), sa.ForeignKey("accounts.id"), nullable=False, index=True
        ),
        sa.Column("venue", sa.String(32), nullable=False),
        sa.Column("venue_symbol", sa.String(32), nullable=False, index=True),
        sa.Column("client_order_id", sa.String(64), nullable=False, unique=True),
        sa.Column("exchange_order_id", sa.String(64), nullable=True),
        sa.Column("side", sa.String(8), nullable=False),
        sa.Column("order_type", sa.String(16), nullable=False),
        sa.Column("requested_qty", sa.Numeric(24, 10), nullable=False),
        sa.Column("executed_qty", sa.Numeric(24, 10), nullable=False, server_default="0"),
        sa.Column("avg_fill_price", sa.Numeric(24, 10), nullable=True),
        sa.Column("state", sa.String(24), nullable=False, server_default="placed", index=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("live_order_reconciliations")
    op.drop_table("risk_guard_configs")
