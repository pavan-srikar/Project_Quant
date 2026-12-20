"""JSON schemas for the Project Quant MCP tools."""

from __future__ import annotations

from typing import Any

TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "name": "list_instruments",
        "description": (
            "List active instruments (symbol, venue, asset class). "
            "Optional query filters by symbol."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Optional symbol filter"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 100},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_candles",
        "description": (
            "Fetch OHLCV candles for any symbol (spot/futures/equities/forex) and timeframe."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "timeframe": {"type": "string", "default": "1h"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 1000, "default": 200},
                "start_ms": {"type": "integer"},
                "end_ms": {"type": "integer"},
            },
            "required": ["symbol"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_quotes",
        "description": (
            "Latest price and daily % change for non-crypto symbols (equities/forex/indices)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "symbols": {"type": "array", "items": {"type": "string"}, "maxItems": 20}
            },
            "required": ["symbols"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_accounts",
        "description": "List paper/live trading accounts with cash and status.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "get_positions",
        "description": "Open positions for one account.",
        "inputSchema": {
            "type": "object",
            "properties": {"account_id": {"type": "string"}},
            "required": ["account_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_orders",
        "description": "Orders for one account, newest first. Optional status filter.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "account_id": {"type": "string"},
                "status": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
            },
            "required": ["account_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_backtests",
        "description": "Recent backtest/research runs with status and metrics summary.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_backtest",
        "description": "Full metadata and metrics for one backtest run.",
        "inputSchema": {
            "type": "object",
            "properties": {"run_id": {"type": "string"}},
            "required": ["run_id"],
            "additionalProperties": False,
        },
    },
]
