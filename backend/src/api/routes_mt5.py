"""Phase 7 FastAPI routes: authenticated Windows MT5 Bridge connect, sync, orders & kill-all."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request

from api.routes_multi_asset_schemas import (
    Mt5ConnectRequest,
    Mt5KillAllRequest,
    Mt5PlaceOrderRequest,
    Mt5SyncSymbolRequest,
)
from brokers.adapter import AdapterOrderRequest
from brokers.credentials import decrypt_credentials, store_broker_credential
from brokers.mt5_adapter import MT5BridgeAdapter, MT5BridgeError
from brokers.risk_guard import (
    RiskViolationError,
    get_or_create_risk_config,
    validate_pre_trade_risk,
)
from quant_engine.data.alpaca_data import write_venue_monthly_parquets
from quant_engine.data.contracts import VENUE_MT5
from quant_engine.db.models import BrokerCredentialRow, Instrument

router = APIRouter(prefix="/api/multi-asset/mt5", tags=["mt5"])


def _sf(request: Request) -> Any:
    return request.app.state.session_factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _mt5_transport(request: Request) -> httpx.BaseTransport | None:
    return getattr(request.app.state, "mt5_transport", None)


def _load_mt5_adapter(request: Request, session: Any, credential_id: str) -> MT5BridgeAdapter:
    row = session.get(BrokerCredentialRow, credential_id)
    if row is None or row.venue != VENUE_MT5:
        raise HTTPException(status_code=404, detail=f"MT5 credential '{credential_id}' not found")
    base_url, token = decrypt_credentials(row.encrypted_payload)
    return MT5BridgeAdapter(base_url, token, transport=_mt5_transport(request))


@router.post("/connect")
def connect_mt5_bridge(body: Mt5ConnectRequest, request: Request) -> dict[str, Any]:
    try:
        adapter = MT5BridgeAdapter(body.base_url, body.token, transport=_mt5_transport(request))
        health = adapter.health()
        account = adapter.get_account_info()
    except (ValueError, MT5BridgeError, httpx.HTTPError) as exc:
        raise HTTPException(status_code=502, detail=f"MT5 Bridge connection failed: {exc}") from exc

    with _sf(request)() as session:
        row = store_broker_credential(
            session, venue=VENUE_MT5, label=body.label, api_key=body.base_url, api_secret=body.token
        )
        cred_id = row.id
    return {"credential_id": cred_id, "venue": VENUE_MT5, "health": health, "account": account}


@router.post("/sync-symbol")
def sync_mt5_symbol(body: Mt5SyncSymbolRequest, request: Request) -> dict[str, Any]:
    with _sf(request)() as session:
        adapter = _load_mt5_adapter(request, session, body.credential_id)
        try:
            spec = adapter.get_symbol_spec(body.symbol)
            bars_df, spread_df = adapter.get_bars_df(
                body.symbol, interval=body.interval, limit=body.count
            )
        except (ValueError, MT5BridgeError, httpx.HTTPError) as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        written = write_venue_monthly_parquets(
            _data_dir(request), spec.symbol, bars_df, venue=VENUE_MT5, interval=body.interval
        )
        inst_id = f"{VENUE_MT5}:{spec.symbol}"
        inst = session.get(Instrument, inst_id)
        extra = {
            "market": spec.asset_class,
            "contract_size": spec.contract_size,
            "spread_points": spec.spread_points,
            "swap_long": spec.swap_long,
            "swap_short": spec.swap_short,
        }
        if inst is None:
            inst = Instrument(
                id=inst_id,
                display_symbol=spec.symbol,
                venue=VENUE_MT5,
                venue_symbol=spec.symbol,
                asset_class=spec.asset_class,
                base_asset=spec.symbol[:3],
                quote_asset=spec.quote_currency,
                tick_size=Decimal(str(spec.tick_size)),
                step_size=Decimal(str(spec.step_size)),
                min_notional=Decimal("1"),
                taker_fee_bps=Decimal("0"),
                timezone="America/New_York",
                is_active=True,
                is_custom=True,
                extra_json=extra,
            )
            session.add(inst)
        else:
            inst.extra_json = {**(inst.extra_json or {}), **extra}
        session.commit()
        return {
            "instrument_id": inst_id,
            "symbol": spec.symbol,
            "asset_class": spec.asset_class,
            "spread_points": spec.spread_points,
            "swap_long": spec.swap_long,
            "swap_short": spec.swap_short,
            "bars_written": int(bars_df.height),
            "spread_rows": int(spread_df.height),
            "partitions": len(written),
        }


@router.post("/orders")
def place_mt5_order(body: Mt5PlaceOrderRequest, request: Request) -> dict[str, Any]:
    with _sf(request)() as session:
        adapter = _load_mt5_adapter(request, session, body.credential_id)
        try:
            spec = adapter.get_symbol_spec(body.symbol)
            quote = adapter.get_quote(body.symbol)
            ref_px = (
                body.price
                if body.price is not None
                else (quote.ask if body.side == "BUY" else quote.bid)
            )
            units = Decimal(str(body.quantity)) * Decimal(str(spec.contract_size))
            price_dec = Decimal(str(ref_px))
            cur_notional = Decimal("0")
            for pos in adapter.get_positions():
                if str(pos.get("symbol", "")).upper() == spec.symbol.upper():
                    sign = (
                        Decimal("1")
                        if str(pos.get("side", "BUY")).upper() == "BUY"
                        else Decimal("-1")
                    )
                    cur_notional += (
                        sign
                        * Decimal(str(pos.get("volume", 0)))
                        * Decimal(str(spec.contract_size))
                        * price_dec
                    )
            validate_pre_trade_risk(
                session,
                account_id=body.account_id,
                venue_symbol=spec.symbol,
                display_symbol=spec.symbol,
                side=body.side,
                qty=units,
                price=price_dec,
                current_position_notional=cur_notional,
                bidirectional=True,
                script_id=body.script_id,
            )
            res = adapter.place_order(
                AdapterOrderRequest(
                    symbol=spec.symbol,
                    side=body.side,
                    order_type=body.order_type,
                    quantity=body.quantity,
                    price=body.price,
                    sl=body.sl,
                    tp=body.tp,
                    client_order_id=body.client_order_id or "",
                )
            )
        except RiskViolationError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except (ValueError, MT5BridgeError, httpx.HTTPError) as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        return {
            "venue": VENUE_MT5,
            "symbol": spec.symbol,
            "notional_usd": float(units * price_dec),
            "result": res,
        }


@router.post("/kill-all")
def kill_all_mt5(body: Mt5KillAllRequest, request: Request) -> dict[str, Any]:
    with _sf(request)() as session:
        cfg = get_or_create_risk_config(session, body.account_id)
        cfg.kill_switch_active = True
        bridge_res: dict[str, Any] = {"canceled_orders": 0, "closed_positions": 0}
        if body.credential_id:
            adapter = _load_mt5_adapter(request, session, body.credential_id)
            try:
                bridge_res = adapter.cancel_all()
            except (MT5BridgeError, httpx.HTTPError) as exc:
                session.commit()
                raise HTTPException(
                    status_code=502, detail=f"Kill switch locked, bridge failed: {exc}"
                ) from exc
        session.commit()
        return {"kill_switch_active": True, **bridge_res}
