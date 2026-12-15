"""FastAPI application factory, WebSocket /ws/market, and loopback-only uvicorn runner."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from api.config import AppConfig
from api.market_hub import MarketWsHub
from api.routes_backtests import router as backtests_router
from api.routes_market import router as market_router
from api.routes_persistence import router as persistence_router
from quant_engine.db import (
    create_db_engine,
    create_session_factory,
    import_manifests_to_db,
    seed_builtin_scripts,
    seed_default_instruments,
    session_scope,
)


def create_app(config: AppConfig | None = None) -> FastAPI:
    """Build the Project Quant FastAPI application."""
    cfg = config or AppConfig()
    engine = create_db_engine(cfg.database_url)
    session_factory = create_session_factory(engine)
    ws_hub = MarketWsHub()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI) -> AsyncGenerator[None, None]:
        if cfg.seed_on_startup:
            with session_scope(session_factory) as session:
                seed_default_instruments(session)
                seed_builtin_scripts(session)
                if (cfg.data_dir / "manifests").exists():
                    import_manifests_to_db(session, cfg.data_dir)
        if cfg.enable_upstream_ws:
            await ws_hub.start_upstream()
        try:
            yield
        finally:
            await ws_hub.stop_upstream()
            engine.dispose()

    app_instance = FastAPI(
        title="Project Quant API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app_instance.state.config = cfg
    app_instance.state.engine = engine
    app_instance.state.session_factory = session_factory
    app_instance.state.ws_hub = ws_hub

    app_instance.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app_instance.include_router(market_router)
    app_instance.include_router(backtests_router)
    app_instance.include_router(persistence_router)

    @app_instance.websocket("/ws/market")
    async def ws_market(websocket: WebSocket) -> None:
        await websocket.accept()
        slot = ws_hub.register(websocket)

        async def _sender() -> None:
            while True:
                batch = await slot.drain_next()
                for msg in batch:
                    await websocket.send_json(msg)

        sender_task = asyncio.create_task(_sender())
        try:
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            sender_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await sender_task
            ws_hub.unregister(websocket)

    return app_instance


def main() -> None:
    """Run FastAPI strictly bound to 127.0.0.1:8000 (never 0.0.0.0)."""
    cfg = AppConfig()
    if cfg.host != "127.0.0.1":
        raise ValueError("API must bind strictly to 127.0.0.1")
    uvicorn.run(create_app(cfg), host="127.0.0.1", port=cfg.port)


if __name__ == "__main__":
    main()
