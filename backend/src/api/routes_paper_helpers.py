"""Request schemas and live pricing/broadcast helpers for PaperBroker routes."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field

from brokers.paper_state import DEFAULT_PAPER_ACCOUNT_ID
from quant_engine.data import load_candles
from quant_engine.db.models import Instrument


class PlacePaperOrderRequest(BaseModel):
    accountId: str = DEFAULT_PAPER_ACCOUNT_ID
    symbol: str = Field(..., min_length=1, max_length=32)
    side: str
    type: str = "MARKET"
    quantity: float = Field(..., gt=0)
    price: float | None = None
    takeProfit: float | None = None
    stopLoss: float | None = None
    clientOrderId: str | None = None


class ClosePositionRequest(BaseModel):
    quantity: float | None = Field(default=None, gt=0)


class ModifyPositionRequest(BaseModel):
    takeProfit: float | None = None
    stopLoss: float | None = None


def resolve_live_price(request: Request, inst: Instrument, side: str) -> Decimal:
    """Resolve current execution price from WS tick, active bar, or latest 1m candle."""
    hub = request.app.state.ws_hub
    tick = hub.latest_tick(inst.display_symbol) or hub.latest_tick(inst.venue_symbol)
    if tick is not None:
        raw = tick["ask"] if side == "BUY" else tick["bid"]
        if float(raw) > 0:
            return Decimal(str(raw))

    active_bar = hub.active_bar(inst.venue_symbol)
    if active_bar is not None and float(active_bar["close"]) > 0:
        return Decimal(str(active_bar["close"]))

    data_dir: Path = request.app.state.config.data_dir
    df = load_candles(data_dir, inst.venue_symbol, interval="1m", venue=inst.venue)
    if not df.is_empty():
        last_close = float(df.tail(1).item(0, "close"))
        if last_close > 0:
            return Decimal(str(last_close))

    raise HTTPException(
        status_code=400,
        detail=f"No live tick or historical bar available to price '{inst.display_symbol}'",
    )


def broadcast_events(request: Request, events: list[dict[str, Any]]) -> None:
    """Publish PaperBroker events onto the live MarketWsHub channels."""
    hub = request.app.state.ws_hub
    for ev in events:
        hub.publish_channel_event(str(ev.get("channel", "account")), ev)
