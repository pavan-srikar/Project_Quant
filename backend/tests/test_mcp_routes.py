"""Offline tests for the loopback-only MCP endpoint (/mcp)."""

from __future__ import annotations

import json
from typing import Any

from fastapi.testclient import TestClient

from api.app import create_app
from api.config import AppConfig


def _client() -> TestClient:
    app = create_app(AppConfig(seed_on_startup=False, enable_upstream_rest=False))
    return TestClient(app, base_url="http://127.0.0.1:8000")


def _post(client: TestClient, payload: Any, headers: dict[str, str] | None = None) -> Any:
    return client.post("/mcp", json=payload, headers=headers or {})


def test_initialize_and_ping() -> None:
    with _client() as client:
        init = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "test", "version": "0.1"},
                },
            },
        )
        assert init.status_code == 200
        result = init.json()["result"]
        assert result["protocolVersion"] == "2025-03-26"
        assert result["serverInfo"]["name"] == "project-quant"
        assert "tools" in result["capabilities"]

        unknown_version = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "initialize",
                "params": {"protocolVersion": "1999"},
            },
        )
        assert unknown_version.json()["result"]["protocolVersion"] == "2025-06-18"

        note = _post(client, {"jsonrpc": "2.0", "method": "notifications/initialized"})
        assert note.status_code == 202

        ping = _post(client, {"jsonrpc": "2.0", "id": 3, "method": "ping"})
        assert ping.json()["result"] == {}


def test_tools_list_and_unknown_method() -> None:
    with _client() as client:
        resp = _post(client, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        tools = resp.json()["result"]["tools"]
        names = {t["name"] for t in tools}
        assert {
            "list_instruments",
            "get_candles",
            "get_quotes",
            "get_accounts",
            "get_positions",
            "get_orders",
            "list_backtests",
            "get_backtest",
        } <= names
        for tool in tools:
            assert tool["inputSchema"]["type"] == "object"

        bad = _post(client, {"jsonrpc": "2.0", "id": 2, "method": "does/not/exist"})
        assert bad.json()["error"]["code"] == -32601

        invalid = _post(client, {"jsonrpc": "1.0", "id": 3, "method": "ping"})
        assert invalid.json()["error"]["code"] == -32600


def test_tools_call_errors_are_tool_level() -> None:
    with _client() as client:
        unknown = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "nope", "arguments": {}},
            },
        )
        result = unknown.json()["result"]
        assert result["isError"] is True
        assert "unknown tool" in result["content"][0]["text"]

        missing_symbol = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "get_candles", "arguments": {}},
            },
        )
        assert missing_symbol.json()["result"]["isError"] is True

        bad_tf = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "get_candles",
                    "arguments": {"symbol": "BTCUSD", "timeframe": "9m"},
                },
            },
        )
        text = bad_tf.json()["result"]["content"][0]["text"]
        assert bad_tf.json()["result"]["isError"] is True
        assert "Unsupported timeframe" in text

        missing_account = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "get_positions", "arguments": {}},
            },
        )
        assert missing_account.json()["result"]["isError"] is True


def test_batch_requests_and_loopback_guard() -> None:
    with _client() as client:
        batch = _post(
            client,
            [
                {"jsonrpc": "2.0", "id": 1, "method": "ping"},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            ],
        )
        assert batch.status_code == 200
        assert len(batch.json()) == 2

        bad_host = _post(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "ping"},
            headers={"host": "evil.example:8000"},
        )
        assert bad_host.status_code == 403

        bad_origin = _post(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "ping"},
            headers={"origin": "https://evil.example"},
        )
        assert bad_origin.status_code == 403

        ok_origin = _post(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "ping"},
            headers={"origin": "http://localhost:5173"},
        )
        assert ok_origin.status_code == 200

        get_resp = client.get("/mcp")
        assert get_resp.status_code == 405

        parse_err = client.post(
            "/mcp", content=b"{not-json", headers={"content-type": "application/json"}
        )
        assert parse_err.status_code == 400
        assert parse_err.json()["error"]["code"] == -32700


def test_tool_call_result_format() -> None:
    with _client() as client:
        resp = _post(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "get_backtest", "arguments": {"run_id": "missing-id"}},
            },
        )
        result = resp.json()["result"]
        assert result["isError"] is True
        assert "not found" in result["content"][0]["text"]
        payload = json.loads(json.dumps(result))
        assert payload["content"][0]["type"] == "text"
