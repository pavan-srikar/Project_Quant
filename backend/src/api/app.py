"""FastAPI application factory, WebSocket /ws/market, and loopback-only uvicorn runner."""

from __future__ import annotations

import asyncio
import contextlib
import time
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import UTC, datetime

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from api.config import AppConfig
from api.data_download_jobs import DownloadJobRegistry
from api.market_hub import MarketWsHub
from api.routes_backtests import router as backtests_router
from api.routes_data import router as data_router
from api.routes_data_upload import router as data_upload_router
from api.routes_futures import router as futures_router
from api.routes_live import router as live_router
from api.routes_market import router as market_router
from api.routes_mcp import router as mcp_router
from api.routes_mt5 import router as mt5_router
from api.routes_multi_asset import router as multi_asset_router
from api.routes_paper import router as paper_router
from api.routes_persistence import router as persistence_router
from api.routes_research import router as research_router
from api.routes_scripts import router as scripts_router
from brokers.paper import PaperBroker
from brokers.paper_brackets import evaluate_tick_brackets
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
    paper_broker = PaperBroker()

    last_bracket_check: dict[str, float] = {}
    inflight_brackets: set[str] = set()
    bracket_tasks: set[asyncio.Task[None]] = set()

    def _run_bracket_check_sync(
        venue_sym: str, bid: float, occurred_ms: int
    ) -> list[dict[str, object]]:
        with session_scope(session_factory) as session:
            return evaluate_tick_brackets(
                session,
                paper_broker,
                venue_sym,
                bid,
                ts=datetime.fromtimestamp(occurred_ms / 1000.0, tz=UTC),
            )

    async def _eval_bracket_async(venue_sym: str, bid: float, occurred_ms: int) -> None:
        try:
            events = await asyncio.to_thread(_run_bracket_check_sync, venue_sym, bid, occurred_ms)
            for ev in events:
                ws_hub.publish_channel_event(str(ev.get("channel", "account")), ev)
        except Exception:
            pass
        finally:
            inflight_brackets.discard(venue_sym)

    def _on_live_tick(display_symbol: str, bid: float, _ask: float, occurred_ms: int) -> None:
        venue_sym = (
            f"{display_symbol}T"
            if display_symbol.endswith("USD") and not display_symbol.endswith("USDT")
            else display_symbol
        )
        now_m = time.monotonic()
        if (
            venue_sym in inflight_brackets
            or (now_m - last_bracket_check.get(venue_sym, 0.0)) < 0.75
        ):
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        last_bracket_check[venue_sym] = now_m
        inflight_brackets.add(venue_sym)
        task = loop.create_task(_eval_bracket_async(venue_sym, bid, occurred_ms))
        bracket_tasks.add(task)
        task.add_done_callback(bracket_tasks.discard)

    ws_hub.set_tick_listener(_on_live_tick)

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
            app_instance.state.download_jobs.shutdown()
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
    app_instance.state.download_jobs = DownloadJobRegistry()

    app_instance.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app_instance.include_router(market_router)
    app_instance.include_router(data_router)
    app_instance.include_router(data_upload_router)
    app_instance.include_router(scripts_router)
    app_instance.include_router(backtests_router)
    app_instance.include_router(research_router)
    app_instance.include_router(persistence_router)
    app_instance.include_router(paper_router)
    app_instance.include_router(live_router)
    app_instance.include_router(futures_router)
    app_instance.include_router(multi_asset_router)
    app_instance.include_router(mt5_router)
    app_instance.include_router(mcp_router)

    @app_instance.websocket("/ws/market")
    async def ws_market(websocket: WebSocket) -> None:
        await websocket.accept()
        slot = ws_hub.register(websocket)

        async def _sender() -> None:
            try:
                while True:
                    batch = await slot.drain_next()
                    for msg in batch:
                        await websocket.send_json(msg)
            except (WebSocketDisconnect, RuntimeError):
                return

        sender_task = asyncio.create_task(_sender())
        try:
            while True:
                await websocket.receive_text()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            sender_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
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
