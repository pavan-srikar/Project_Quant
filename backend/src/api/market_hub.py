"""Single-upstream Binance WS fan-out hub with slow-consumer coalescing & active bar state."""

from __future__ import annotations

import asyncio
import contextlib
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import websockets
from fastapi import WebSocket


@dataclass
class _ClientSlot:
    """Coalescing per-client buffer keeping only the latest message per key."""

    pending: dict[str, dict[str, Any]] = field(default_factory=dict)
    notify: asyncio.Event = field(default_factory=asyncio.Event)

    def push(self, coalesce_key: str, payload: dict[str, Any]) -> None:
        self.pending[coalesce_key] = payload
        self.notify.set()

    async def drain_next(self) -> list[dict[str, Any]]:
        await self.notify.wait()
        self.notify.clear()
        batch = list(self.pending.values())
        self.pending.clear()
        return batch


class MarketWsHub:
    """Maintains in-memory active bars, latest ticks, and coalesced WS fan-out."""

    def __init__(self, *, upstream_symbols: list[str] | None = None) -> None:
        self._clients: dict[WebSocket, _ClientSlot] = {}
        self._ticks: dict[str, dict[str, Any]] = {}
        self._active_bars: dict[str, dict[str, Any]] = {}
        self._upstream_symbols = upstream_symbols or [
            "btcusdt",
            "ethusdt",
            "solusdt",
            "bnbusdt",
            "xrpusdt",
        ]
        self._upstream_task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._tick_listener: Callable[[str, float, float, int], None] | None = None

    def set_tick_listener(self, cb: Callable[[str, float, float, int], None] | None) -> None:
        self._tick_listener = cb

    def all_ticks(self) -> dict[str, dict[str, Any]]:
        return dict(self._ticks)

    def latest_tick(self, symbol: str) -> dict[str, Any] | None:
        return self._ticks.get(symbol.upper())

    def active_bar(self, venue_symbol: str) -> dict[str, Any] | None:
        return self._active_bars.get(venue_symbol.upper())

    def register(self, ws: WebSocket) -> _ClientSlot:
        slot = _ClientSlot()
        self._clients[ws] = slot
        return slot

    def unregister(self, ws: WebSocket) -> None:
        self._clients.pop(ws, None)

    def publish_channel_event(self, channel: str, payload: dict[str, Any]) -> None:
        """Broadcast an order/position/account lifecycle event without overwriting prior events."""
        msg = dict(payload)
        msg.setdefault("channel", channel)
        key = f"{channel}:{uuid.uuid4().hex}"
        for slot in self._clients.values():
            slot.push(key, msg)

    def publish_tick(self, display_symbol: str, bid: float, ask: float, occurred_ms: int) -> None:
        payload = {
            "channel": "market-data",
            "eventType": "MarketTick",
            "symbol": display_symbol,
            "bid": bid,
            "ask": ask,
            "occurredAt": occurred_ms,
        }
        self._ticks[display_symbol.upper()] = payload
        key = f"tick:{display_symbol.upper()}"
        for slot in self._clients.values():
            slot.push(key, payload)
        if self._tick_listener is not None:
            self._tick_listener(display_symbol, bid, ask, occurred_ms)

    def publish_kline(
        self,
        *,
        display_symbol: str,
        venue_symbol: str,
        timeframe: str,
        open_p: float,
        high_p: float,
        low_p: float,
        close_p: float,
        volume: float,
        timestamp_ms: int,
        is_closed: bool,
    ) -> None:
        bar_payload = {
            "channel": "market-data",
            "eventType": "CandleUpdate",
            "symbol": display_symbol,
            "timeframe": timeframe,
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": volume,
            "timestamp": timestamp_ms,
        }
        self._active_bars[venue_symbol.upper()] = {
            "ts": datetime.fromtimestamp(timestamp_ms / 1000.0, tz=UTC),
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": volume,
        }
        key = f"candle:{display_symbol.upper()}:{timeframe}"
        for slot in self._clients.values():
            slot.push(key, bar_payload)
            if is_closed:
                slot.push(
                    f"closed:{display_symbol.upper()}:{timeframe}",
                    {
                        "channel": "market-data",
                        "eventType": "CandleClosed",
                        "symbol": display_symbol,
                        "timeframe": timeframe,
                    },
                )

    async def start_upstream(self) -> None:
        if self._upstream_task is None:
            self._stop_event.clear()
            self._upstream_task = asyncio.create_task(self._run_upstream_loop())

    async def stop_upstream(self) -> None:
        self._stop_event.set()
        if self._upstream_task is not None:
            self._upstream_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._upstream_task
            self._upstream_task = None

    async def _run_upstream_loop(self) -> None:
        streams = "/".join(f"{s}@bookTicker/{s}@kline_1m" for s in self._upstream_symbols)
        url = f"wss://stream.binance.com:9443/stream?streams={streams}"
        while not self._stop_event.is_set():
            try:
                async with websockets.connect(url, ping_interval=20, ping_timeout=10) as conn:
                    async for raw in conn:
                        if self._stop_event.is_set():
                            break
                        self._handle_upstream_message(raw)
            except asyncio.CancelledError:
                raise
            except Exception:
                await asyncio.sleep(3.0)

    def _handle_upstream_message(self, raw: str | bytes) -> None:
        msg = json.loads(raw)
        data = msg.get("data", msg)
        stream = str(msg.get("stream", ""))
        if "@bookTicker" in stream:
            sym = str(data.get("s", "")).upper()
            display = f"{sym[:-1]}" if sym.endswith("USDT") else sym
            bid = float(data["b"])
            ask = float(data["a"])
            self.publish_tick(display, bid, ask, int(datetime.now(tz=UTC).timestamp() * 1000))
        elif "@kline_" in stream and "k" in data:
            k = data["k"]
            sym = str(k["s"]).upper()
            display = f"{sym[:-1]}" if sym.endswith("USDT") else sym
            self.publish_kline(
                display_symbol=display,
                venue_symbol=sym,
                timeframe=str(k["i"]),
                open_p=float(k["o"]),
                high_p=float(k["h"]),
                low_p=float(k["l"]),
                close_p=float(k["c"]),
                volume=float(k["v"]),
                timestamp_ms=int(k["t"]),
                is_closed=bool(k["x"]),
            )
