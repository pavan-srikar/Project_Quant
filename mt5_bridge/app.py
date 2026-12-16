"""FastAPI entrypoint for the authenticated Windows MetaTrader 5 Bridge."""

from __future__ import annotations

from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field

from mt5_bridge.auth import require_bridge_token
from mt5_bridge.gateway import (
    MT5Gateway,
    MT5OrderPayload,
    MT5UnavailableError,
    RealMT5Gateway,
)


class BridgeOrderRequest(BaseModel):
    symbol: str = Field(..., min_length=2, max_length=32)
    side: str = Field(..., pattern="^(BUY|SELL)$")
    order_type: str = Field(default="MARKET")
    volume: float = Field(..., gt=0)
    price: float | None = Field(default=None, gt=0)
    sl: float | None = Field(default=None, gt=0)
    tp: float | None = Field(default=None, gt=0)
    client_order_id: str = Field(default="", max_length=64)


class ClosePositionRequest(BaseModel):
    volume: float | None = Field(default=None, gt=0)


def create_mt5_bridge_app(
    gateway: MT5Gateway | None = None,
    *,
    configured_token: str | None = None,
) -> FastAPI:
    """Create the authenticated FastAPI bridge app wrapping an MT5Gateway."""
    app = FastAPI(title="Project Quant Windows MT5 Bridge", version="0.1.0")
    gw: MT5Gateway = gateway or RealMT5Gateway()

    def _auth(authorization: str | None = Header(default=None)) -> str:
        return require_bridge_token(
            authorization=authorization, configured_token=configured_token
        )

    def _call(fn: Any, *args: Any, **kwargs: Any) -> Any:
        try:
            return fn(*args, **kwargs)
        except MT5UnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/health")
    def health(_token: str = Depends(_auth)) -> dict[str, Any]:
        return dict(_call(gw.health))

    @app.get("/account")
    def account(_token: str = Depends(_auth)) -> dict[str, Any]:
        return dict(_call(gw.account_info))

    @app.get("/symbol/{symbol}")
    def symbol_info(symbol: str, _token: str = Depends(_auth)) -> dict[str, Any]:
        return dict(_call(gw.symbol_info, symbol.strip()))

    @app.get("/quote/{symbol}")
    def quote(symbol: str, _token: str = Depends(_auth)) -> dict[str, Any]:
        return dict(_call(gw.quote, symbol.strip()))

    @app.get("/bars/{symbol}")
    def bars(
        symbol: str,
        timeframe: str = Query(default="1h"),
        count: int = Query(default=500, ge=1, le=50_000),
        _token: str = Depends(_auth),
    ) -> dict[str, Any]:
        return {
            "symbol": symbol.strip(),
            "timeframe": timeframe,
            "bars": _call(gw.copy_rates, symbol.strip(), timeframe, count),
        }

    @app.get("/positions")
    def positions(_token: str = Depends(_auth)) -> list[dict[str, Any]]:
        return list(_call(gw.positions))

    @app.get("/orders")
    def orders(_token: str = Depends(_auth)) -> list[dict[str, Any]]:
        return list(_call(gw.orders))

    @app.post("/orders")
    def send_order(
        body: BridgeOrderRequest, _token: str = Depends(_auth)
    ) -> dict[str, Any]:
        payload = MT5OrderPayload(
            symbol=body.symbol.strip(),
            side=body.side,
            order_type=body.order_type,
            volume=body.volume,
            price=body.price,
            sl=body.sl,
            tp=body.tp,
            client_order_id=body.client_order_id,
        )
        return dict(_call(gw.send_order, payload))

    @app.post("/positions/{ticket}/close")
    def close_pos(
        ticket: int,
        body: ClosePositionRequest | None = None,
        _token: str = Depends(_auth),
    ) -> dict[str, Any]:
        vol = body.volume if body is not None else None
        return dict(_call(gw.close_position, ticket, vol))

    @app.post("/cancel-all")
    def cancel_all(_token: str = Depends(_auth)) -> dict[str, Any]:
        return dict(_call(gw.cancel_all))

    return app


app = create_mt5_bridge_app()
