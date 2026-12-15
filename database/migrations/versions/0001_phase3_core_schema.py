"""Phase 3 core schema: instruments, manifests, snapshots, persistence, and fenced queue.

Revision ID: 0001_phase3_core_schema
Revises:
Create Date: 2026-12-15
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_phase3_core_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "instruments",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("display_symbol", sa.String(32), nullable=False),
        sa.Column("venue", sa.String(32), nullable=False),
        sa.Column("venue_symbol", sa.String(32), nullable=False),
        sa.Column("asset_class", sa.String(16), nullable=False),
        sa.Column("base_asset", sa.String(16), nullable=False),
        sa.Column("quote_asset", sa.String(16), nullable=False),
        sa.Column("tick_size", sa.Numeric(20, 10), nullable=False),
        sa.Column("step_size", sa.Numeric(20, 10), nullable=False),
        sa.Column("min_notional", sa.Numeric(20, 8), nullable=False),
        sa.Column("taker_fee_bps", sa.Numeric(10, 4), nullable=False),
        sa.Column("listed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("delisted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("timezone", sa.String(32), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("is_custom", sa.Boolean(), nullable=False),
        sa.Column("extra_json", sa.JSON(), nullable=False),
    )
    op.create_index("ix_instruments_display_symbol", "instruments", ["display_symbol"])
    op.create_index("ix_instruments_venue", "instruments", ["venue"])
    op.create_index("ix_instruments_venue_symbol", "instruments", ["venue_symbol"])

    op.create_table(
        "data_manifest",
        sa.Column("venue", sa.String(32), primary_key=True),
        sa.Column("venue_symbol", sa.String(32), primary_key=True),
        sa.Column("interval", sa.String(16), primary_key=True),
        sa.Column("month", sa.String(7), primary_key=True),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("first_bar_ts", sa.BigInteger(), nullable=True),
        sa.Column("last_bar_ts", sa.BigInteger(), nullable=True),
        sa.Column("bar_count", sa.Integer(), nullable=False),
        sa.Column("gap_count", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
    )

    op.create_table(
        "universe_snapshots",
        sa.Column("month", sa.String(7), primary_key=True),
        sa.Column("venue", sa.String(32), primary_key=True),
        sa.Column("venue_symbol", sa.String(32), primary_key=True),
    )

    op.create_table(
        "accounts",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("label", sa.String(128), nullable=False),
        sa.Column("venue", sa.String(32), nullable=False),
        sa.Column("quote_currency", sa.String(16), nullable=False),
        sa.Column("initial_cash", sa.Numeric(24, 8), nullable=False),
        sa.Column("cash", sa.Numeric(24, 8), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "broker_credentials",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("venue", sa.String(32), nullable=False),
        sa.Column("label", sa.String(128), nullable=False),
        sa.Column("encrypted_payload", sa.Text(), nullable=False),
        sa.Column("key_id", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_broker_credentials_venue", "broker_credentials", ["venue"])

    op.create_table(
        "orders",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("account_id", sa.String(64), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("instrument_id", sa.String(64), sa.ForeignKey("instruments.id"), nullable=False),
        sa.Column("client_order_id", sa.String(64), nullable=True),
        sa.Column("side", sa.String(8), nullable=False),
        sa.Column("order_type", sa.String(16), nullable=False),
        sa.Column("qty", sa.Numeric(24, 10), nullable=False),
        sa.Column("price", sa.Numeric(24, 10), nullable=True),
        sa.Column("sl_price", sa.Numeric(24, 10), nullable=True),
        sa.Column("tp_price", sa.Numeric(24, 10), nullable=True),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("filled_qty", sa.Numeric(24, 10), nullable=False),
        sa.Column("avg_fill_price", sa.Numeric(24, 10), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_orders_account_id", "orders", ["account_id"])
    op.create_index("ix_orders_instrument_id", "orders", ["instrument_id"])
    op.create_index("ix_orders_status", "orders", ["status"])

    op.create_table(
        "fills",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("order_id", sa.String(64), sa.ForeignKey("orders.id"), nullable=False),
        sa.Column("account_id", sa.String(64), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("instrument_id", sa.String(64), sa.ForeignKey("instruments.id"), nullable=False),
        sa.Column("side", sa.String(8), nullable=False),
        sa.Column("source", sa.String(24), nullable=False),
        sa.Column("raw_price", sa.Numeric(24, 10), nullable=False),
        sa.Column("fill_price", sa.Numeric(24, 10), nullable=False),
        sa.Column("qty", sa.Numeric(24, 10), nullable=False),
        sa.Column("notional", sa.Numeric(24, 8), nullable=False),
        sa.Column("fee", sa.Numeric(24, 8), nullable=False),
        sa.Column("realized_pnl", sa.Numeric(24, 8), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_fills_order_id", "fills", ["order_id"])
    op.create_index("ix_fills_account_id", "fills", ["account_id"])
    op.create_index("ix_fills_instrument_id", "fills", ["instrument_id"])

    op.create_table(
        "positions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("account_id", sa.String(64), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("instrument_id", sa.String(64), sa.ForeignKey("instruments.id"), nullable=False),
        sa.Column("side", sa.String(8), nullable=False),
        sa.Column("qty", sa.Numeric(24, 10), nullable=False),
        sa.Column("avg_entry", sa.Numeric(24, 10), nullable=False),
        sa.Column("sl_price", sa.Numeric(24, 10), nullable=True),
        sa.Column("tp_price", sa.Numeric(24, 10), nullable=True),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_positions_account_id", "positions", ["account_id"])
    op.create_index("ix_positions_instrument_id", "positions", ["instrument_id"])

    op.create_table(
        "ledger_entries",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("account_id", sa.String(64), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("fill_id", sa.String(64), sa.ForeignKey("fills.id"), nullable=True),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("amount", sa.Numeric(24, 8), nullable=False),
        sa.Column("cash_after", sa.Numeric(24, 8), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ledger_entries_account_id", "ledger_entries", ["account_id"])

    op.create_table(
        "watchlists",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("symbols_json", sa.JSON(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "workspace_state",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value_json", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "chart_drawings",
        sa.Column("id", sa.String(128), primary_key=True),
        sa.Column("symbol", sa.String(32), nullable=False),
        sa.Column("drawing_json", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_chart_drawings_symbol", "chart_drawings", ["symbol"])

    op.create_table(
        "chart_templates",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(128), nullable=False, unique=True),
        sa.Column("layout_type", sa.String(32), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("panels_json", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "python_scripts",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("mode", sa.String(16), nullable=False),
        sa.Column("source_code", sa.Text(), nullable=False),
        sa.Column("source_hash", sa.String(64), nullable=False),
        sa.Column("is_builtin", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "backtest_runs",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("claimed_by", sa.String(128), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_token", sa.String(64), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False),
        sa.Column("script_id", sa.String(64), sa.ForeignKey("python_scripts.id"), nullable=False),
        sa.Column("strategy_source_hash", sa.String(64), nullable=False),
        sa.Column("engine_version", sa.String(32), nullable=False),
        sa.Column("cleaner_version", sa.String(32), nullable=False),
        sa.Column("sdk_version", sa.String(32), nullable=False),
        sa.Column("data_manifest_hash", sa.String(64), nullable=False),
        sa.Column("universe_snapshot_id", sa.String(64), nullable=False),
        sa.Column("instrument_ids", sa.JSON(), nullable=False),
        sa.Column("interval", sa.String(16), nullable=False),
        sa.Column("start_ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("end_ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("params_json", sa.JSON(), nullable=False),
        sa.Column("seed", sa.Integer(), nullable=True),
        sa.Column("venue", sa.String(32), nullable=False),
        sa.Column("fee_slippage_model", sa.JSON(), nullable=False),
        sa.Column("metrics_json", sa.JSON(), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("artifact_dir", sa.String(256), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_backtest_runs_status", "backtest_runs", ["status"])
    op.create_index("ix_backtest_runs_lease_expires_at", "backtest_runs", ["lease_expires_at"])
    op.create_index("ix_backtest_runs_script_id", "backtest_runs", ["script_id"])


def downgrade() -> None:
    op.drop_table("backtest_runs")
    op.drop_table("python_scripts")
    op.drop_table("chart_templates")
    op.drop_table("chart_drawings")
    op.drop_table("workspace_state")
    op.drop_table("watchlists")
    op.drop_table("ledger_entries")
    op.drop_table("positions")
    op.drop_table("fills")
    op.drop_table("orders")
    op.drop_table("broker_credentials")
    op.drop_table("accounts")
    op.drop_table("universe_snapshots")
    op.drop_table("data_manifest")
    op.drop_table("instruments")
