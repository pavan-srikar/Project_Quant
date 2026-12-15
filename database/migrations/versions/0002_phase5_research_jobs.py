"""Phase 5 schema update: research job_type and nullable script_id on backtest_runs.

Revision ID: 0002_phase5_research_jobs
Revises: 0001_phase3_core_schema
Create Date: 2026-12-15
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_phase5_research_jobs"
down_revision: str | Sequence[str] | None = "0001_phase3_core_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "backtest_runs",
        sa.Column(
            "job_type",
            sa.String(32),
            nullable=False,
            server_default="backtest",
        ),
    )
    op.create_index("ix_backtest_runs_job_type", "backtest_runs", ["job_type"])
    op.alter_column("backtest_runs", "script_id", existing_type=sa.String(64), nullable=True)


def downgrade() -> None:
    op.alter_column("backtest_runs", "script_id", existing_type=sa.String(64), nullable=False)
    op.drop_index("ix_backtest_runs_job_type", table_name="backtest_runs")
    op.drop_column("backtest_runs", "job_type")
