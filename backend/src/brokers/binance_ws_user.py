"""Binance User Data WS listenKey lifecycle, keepalive, and execution report parser."""

from __future__ import annotations

import asyncio
import contextlib
from decimal import Decimal
from typing import Any

import httpx


def _listen_key_path(is_futures: bool) -> str:
    return "/fapi/v1/listenKey" if is_futures else "/api/v3/userDataStream"


def create_listen_key(
    http: httpx.Client, base_url: str, api_key: str, *, is_futures: bool = False
) -> str:
    resp = http.post(
        f"{base_url.rstrip('/')}{_listen_key_path(is_futures)}",
        headers={"X-MBX-APIKEY": api_key},
    )
    resp.raise_for_status()
    return str(resp.json()["listenKey"])


def keepalive_listen_key(
    http: httpx.Client,
    base_url: str,
    api_key: str,
    listen_key: str,
    *,
    is_futures: bool = False,
) -> bool:
    resp = http.put(
        f"{base_url.rstrip('/')}{_listen_key_path(is_futures)}",
        params={"listenKey": listen_key},
        headers={"X-MBX-APIKEY": api_key},
    )
    resp.raise_for_status()
    return True


def close_listen_key(
    http: httpx.Client,
    base_url: str,
    api_key: str,
    listen_key: str,
    *,
    is_futures: bool = False,
) -> None:
    http.delete(
        f"{base_url.rstrip('/')}{_listen_key_path(is_futures)}",
        params={"listenKey": listen_key},
        headers={"X-MBX-APIKEY": api_key},
    )


def parse_user_data_event(payload: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize Spot executionReport or Futures ORDER_TRADE_UPDATE partial/full fill."""
    event_type = str(payload.get("e") or "")
    if event_type == "executionReport":
        return {
            "client_order_id": str(payload.get("c") or ""),
            "exchange_order_id": str(payload.get("i") or ""),
            "venue_symbol": str(payload.get("s") or ""),
            "side": str(payload.get("S") or ""),
            "status": str(payload.get("X") or ""),
            "last_executed_qty": Decimal(str(payload.get("l") or "0")),
            "cumulative_executed_qty": Decimal(str(payload.get("z") or "0")),
            "last_price": Decimal(str(payload.get("L") or "0")),
        }
    if event_type == "ORDER_TRADE_UPDATE":
        order = payload.get("o") or {}
        return {
            "client_order_id": str(order.get("c") or ""),
            "exchange_order_id": str(order.get("i") or ""),
            "venue_symbol": str(order.get("s") or ""),
            "side": str(order.get("S") or ""),
            "status": str(order.get("X") or ""),
            "last_executed_qty": Decimal(str(order.get("l") or "0")),
            "cumulative_executed_qty": Decimal(str(order.get("z") or "0")),
            "last_price": Decimal(str(order.get("L") or "0")),
        }
    return None


async def run_listen_key_keepalive(
    http: httpx.Client,
    base_url: str,
    api_key: str,
    listen_key: str,
    stop_event: asyncio.Event,
    *,
    is_futures: bool = False,
    interval_seconds: float = 1500.0,
) -> None:
    """Periodically renew listenKey (every 25m by default) until stopped."""
    while not stop_event.is_set():
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop_event.wait(), timeout=interval_seconds)
        if stop_event.is_set():
            break
        await asyncio.to_thread(
            keepalive_listen_key,
            http,
            base_url,
            api_key,
            listen_key,
            is_futures=is_futures,
        )
