"""Read-only MCP tools for the local Project Quant backend."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any

from fastapi import Request
from sqlalchemy import or_, select

from api.market_cache import instrument_to_dict
from api.mcp_schemas import TOOL_SCHEMAS
from api.multi_asset_helpers import fetch_multi_asset_quotes
from api.routes_market import _query_candles_payload
from quant_engine.db.models import (
    AccountRow,
    BacktestRunRow,
    Instrument,
    OrderRow,
    PositionRow,
)


def _opt_int(value: Any) -> int | None:
    if value is None:
        return None
    return int(value)


def _iso(value: Any) -> str | None:
    if isinstance(value, datetime):
        return value.isoformat()
    return None if value is None else str(value)


def _num(value: Any) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def list_tools() -> list[dict[str, Any]]:
    """Return the MCP tools/list schema payload."""
    return TOOL_SCHEMAS


def _list_instruments(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    q = str(args.get("query") or "").strip().upper()
    limit = min(max(int(args.get("limit", 100)), 1), 500)
    factory = request.app.state.session_factory
    with factory() as session:
        stmt = select(Instrument).where(Instrument.is_active.is_(True))
        if q:
            needle = f"%{q}%"
            stmt = stmt.where(
                or_(
                    Instrument.display_symbol.ilike(needle),
                    Instrument.venue_symbol.ilike(needle),
                    Instrument.base_asset.ilike(needle),
                )
            )
        rows = (
            session.execute(stmt.order_by(Instrument.display_symbol.asc()).limit(limit))
            .scalars()
            .all()
        )
        return {"instruments": [instrument_to_dict(r) for r in rows]}


def _get_candles(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    symbol = str(args.get("symbol") or "").strip()
    if not symbol:
        raise ValueError("symbol is required")
    timeframe = str(args.get("timeframe") or "1h")
    limit = min(max(int(args.get("limit", 200)), 1), 1000)
    payload = _query_candles_payload(
        request,
        symbol,
        timeframe,
        limit=limit,
        start_ms=_opt_int(args.get("start_ms")),
        end_ms=_opt_int(args.get("end_ms")),
    )
    return {
        "symbol": symbol,
        "timeframe": timeframe,
        "candles": payload["candles"],
        "metadata": payload["metadata"],
    }


def _get_quotes(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    raw = args.get("symbols")
    if not isinstance(raw, list):
        raise ValueError("symbols must be a list of strings")
    symbols = [str(s) for s in raw if str(s).strip()][:20]
    return {"quotes": fetch_multi_asset_quotes(request, symbols)}


def _get_accounts(request: Request, _args: dict[str, Any]) -> dict[str, Any]:
    factory = request.app.state.session_factory
    with factory() as session:
        rows = session.execute(select(AccountRow).limit(100)).scalars().all()
        return {
            "accounts": [
                {
                    "id": r.id,
                    "label": r.label,
                    "venue": r.venue,
                    "quote_currency": r.quote_currency,
                    "cash": _num(r.cash),
                    "initial_cash": _num(r.initial_cash),
                    "status": r.status,
                    "created_at": _iso(r.created_at),
                }
                for r in rows
            ]
        }


def _get_positions(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    account_id = str(args.get("account_id") or "").strip()
    if not account_id:
        raise ValueError("account_id is required")
    factory = request.app.state.session_factory
    with factory() as session:
        rows = (
            session.execute(
                select(PositionRow).where(PositionRow.account_id == account_id).limit(200)
            )
            .scalars()
            .all()
        )
        return {
            "positions": [
                {
                    "id": r.id,
                    "account_id": r.account_id,
                    "instrument_id": r.instrument_id,
                    "side": r.side,
                    "qty": _num(r.qty),
                    "avg_entry": _num(r.avg_entry),
                    "sl_price": _num(r.sl_price),
                    "tp_price": _num(r.tp_price),
                    "opened_at": _iso(r.opened_at),
                }
                for r in rows
            ]
        }


def _get_orders(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    account_id = str(args.get("account_id") or "").strip()
    if not account_id:
        raise ValueError("account_id is required")
    status = str(args.get("status") or "").strip()
    limit = min(max(int(args.get("limit", 50)), 1), 200)
    factory = request.app.state.session_factory
    with factory() as session:
        stmt = select(OrderRow).where(OrderRow.account_id == account_id)
        if status:
            stmt = stmt.where(OrderRow.status == status)
        rows = (
            session.execute(stmt.order_by(OrderRow.created_at.desc()).limit(limit)).scalars().all()
        )
        return {
            "orders": [
                {
                    "id": r.id,
                    "account_id": r.account_id,
                    "instrument_id": r.instrument_id,
                    "side": r.side,
                    "order_type": r.order_type,
                    "qty": _num(r.qty),
                    "price": _num(r.price),
                    "status": r.status,
                    "filled_qty": _num(r.filled_qty),
                    "avg_fill_price": _num(r.avg_fill_price),
                    "created_at": _iso(r.created_at),
                }
                for r in rows
            ]
        }


def _backtest_row(r: BacktestRunRow) -> dict[str, Any]:
    return {
        "id": r.id,
        "job_type": r.job_type,
        "status": r.status,
        "interval": r.interval,
        "venue": r.venue,
        "instrument_ids": list(r.instrument_ids or []),
        "start_ts": _iso(r.start_ts),
        "end_ts": _iso(r.end_ts),
        "metrics": r.metrics_json,
        "error_message": r.error_message,
        "created_at": _iso(r.created_at),
        "finished_at": _iso(r.finished_at),
    }


def _list_backtests(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    status = str(args.get("status") or "").strip()
    limit = min(max(int(args.get("limit", 20)), 1), 100)
    factory = request.app.state.session_factory
    with factory() as session:
        stmt = select(BacktestRunRow)
        if status:
            stmt = stmt.where(BacktestRunRow.status == status)
        rows = (
            session.execute(stmt.order_by(BacktestRunRow.created_at.desc()).limit(limit))
            .scalars()
            .all()
        )
        return {"backtests": [_backtest_row(r) for r in rows]}


def _get_backtest(request: Request, args: dict[str, Any]) -> dict[str, Any]:
    run_id = str(args.get("run_id") or "").strip()
    if not run_id:
        raise ValueError("run_id is required")
    factory = request.app.state.session_factory
    with factory() as session:
        row = session.get(BacktestRunRow, run_id)
        if row is None:
            raise ValueError(f"backtest run not found: {run_id}")
        out = _backtest_row(row)
        out["params"] = row.params_json
        out["artifact_dir"] = row.artifact_dir
        return out


_TOOL_FUNCS: dict[str, Callable[[Request, dict[str, Any]], dict[str, Any]]] = {
    "list_instruments": _list_instruments,
    "get_candles": _get_candles,
    "get_quotes": _get_quotes,
    "get_accounts": _get_accounts,
    "get_positions": _get_positions,
    "get_orders": _get_orders,
    "list_backtests": _list_backtests,
    "get_backtest": _get_backtest,
}


def call_tool(request: Request, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Dispatch one MCP tools/call by name; raises ValueError for unknown tools."""
    func = _TOOL_FUNCS.get(name)
    if func is None:
        raise ValueError(f"unknown tool: {name}")
    return func(request, arguments)
