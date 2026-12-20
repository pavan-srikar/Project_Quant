"""Loopback-only MCP (Streamable HTTP JSON-RPC) endpoint for local AI agents."""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse

from api import mcp_tools

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
_LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})

router = APIRouter(tags=["mcp"])


def _is_loopback(request: Request) -> bool:
    host = (request.headers.get("host") or "").split(":")[0].strip("[]").lower()
    if host not in _LOOPBACK:
        return False
    origin = request.headers.get("origin")
    if origin:
        origin_host = (urlparse(origin).hostname or "").lower()
        if origin_host not in _LOOPBACK:
            return False
    return True


def _rpc_result(mid: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def _rpc_error(mid: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": code, "message": message}}


def _initialize(params: dict[str, Any]) -> dict[str, Any]:
    requested = str(params.get("protocolVersion") or "")
    version = requested if requested in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
    return {
        "protocolVersion": version,
        "capabilities": {"tools": {"listChanged": False}},
        "serverInfo": {"name": "project-quant", "version": "0.1.0"},
    }


def _tool_call(request: Request, params: dict[str, Any]) -> dict[str, Any]:
    name = str(params.get("name") or "")
    raw_args = params.get("arguments")
    args = raw_args if isinstance(raw_args, dict) else {}
    try:
        out = mcp_tools.call_tool(request, name, args)
        return {
            "content": [{"type": "text", "text": json.dumps(out, default=str)}],
            "isError": False,
        }
    except Exception as exc:
        return {
            "content": [{"type": "text", "text": f"tool error: {exc}"}],
            "isError": True,
        }


def _dispatch(request: Request, msg: dict[str, Any]) -> dict[str, Any] | None:
    mid = msg.get("id")
    method = msg.get("method")
    if msg.get("jsonrpc") != "2.0" or not isinstance(method, str):
        return _rpc_error(mid, -32600, "Invalid Request")
    raw_params = msg.get("params")
    params = raw_params if isinstance(raw_params, dict) else {}
    if method.startswith("notifications/"):
        return None
    if method == "initialize":
        return _rpc_result(mid, _initialize(params))
    if method == "ping":
        return _rpc_result(mid, {})
    if method == "tools/list":
        return _rpc_result(mid, {"tools": mcp_tools.list_tools()})
    if method == "tools/call":
        return _rpc_result(mid, _tool_call(request, params))
    return _rpc_error(mid, -32601, f"Method not found: {method}")


@router.post("/mcp")
async def mcp_post(request: Request) -> Response:
    """Handle JSON-RPC messages (single or batch) over Streamable HTTP on loopback."""
    if not _is_loopback(request):
        return JSONResponse({"error": "MCP is loopback-only"}, status_code=403)
    raw_body = await request.body()
    try:
        body: Any = json.loads(raw_body) if raw_body else None
    except json.JSONDecodeError:
        return JSONResponse(_rpc_error(None, -32700, "Parse error"), status_code=400)
    if isinstance(body, list):
        responses: list[dict[str, Any]] = []
        for item in body:
            if isinstance(item, dict):
                res = _dispatch(request, item)
                if res is not None:
                    responses.append(res)
        if not responses:
            return Response(status_code=202)
        return JSONResponse(responses)
    if not isinstance(body, dict):
        return JSONResponse(_rpc_error(None, -32600, "Invalid Request"), status_code=400)
    res = _dispatch(request, body)
    if res is None:
        return Response(status_code=202)
    return JSONResponse(res)


@router.get("/mcp")
def mcp_get() -> Response:
    """This server speaks JSON responses only, not SSE — GET is not allowed."""
    return JSONResponse({"error": "POST JSON-RPC only"}, status_code=405)
