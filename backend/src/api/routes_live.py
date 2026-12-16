"""Phase 6 FastAPI routes: Risk Guard, encrypted credentials, live orders/kill-all, & Futures."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from api.routes_live_schemas import (
    DEFAULT_PAPER_ACCOUNT_ID,
    KillAllRequest,
    PlaceLiveOrderRequest,
    ReconcileRequest,
    RiskConfigUpdateRequest,
    StoreCredentialRequest,
)
from brokers.binance_live import (
    BINANCE_FUTURES_TESTNET,
    BINANCE_SPOT_TESTNET,
    ClockDriftError,
    cancel_all_live_orders,
    check_clock_sync,
    place_live_order,
    reconcile_unknown_orders,
)
from brokers.binance_signing import to_reconciliation_dict
from brokers.credentials import decrypt_credentials, mask_api_key, store_broker_credential
from brokers.risk_guard import RiskViolationError, get_or_create_risk_config
from quant_engine.db.models import BrokerCredentialRow, LiveOrderReconciliationRow

router = APIRouter(prefix="/api", tags=["live"])


def _sf(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _http_client(request: Request) -> httpx.Client | None:
    return getattr(request.app.state, "live_http_client", None)


def _venue_base_url(venue: str, testnet: bool) -> str:
    is_futures = "futures" in venue
    if testnet:
        return BINANCE_FUTURES_TESTNET if is_futures else BINANCE_SPOT_TESTNET
    return "https://fapi.binance.com" if is_futures else "https://api.binance.com"


def _norm_futures_symbol(symbol: str) -> str:
    upper = symbol.strip().upper()
    return f"{upper}T" if upper.endswith("USD") and not upper.endswith("USDT") else upper


@router.get("/live/risk-config")
def get_risk_config(
    request: Request, account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID)
) -> dict[str, Any]:
    with _sf(request)() as session:
        cfg = get_or_create_risk_config(session, account_id)
        return {
            "account_id": cfg.account_id,
            "max_order_notional": float(cfg.max_order_notional),
            "max_position_notional": float(cfg.max_position_notional),
            "daily_drawdown_limit_pct": float(cfg.daily_drawdown_limit_pct),
            "symbol_whitelist": cfg.symbol_whitelist_json or [],
            "kill_switch_active": cfg.kill_switch_active,
            "allow_custom_scripts_live": cfg.allow_custom_scripts_live,
            "updated_at": cfg.updated_at.isoformat(),
        }


@router.put("/live/risk-config")
def update_risk_config(body: RiskConfigUpdateRequest, request: Request) -> dict[str, Any]:
    with _sf(request)() as session:
        cfg = get_or_create_risk_config(session, body.account_id)
        cfg.max_order_notional = body.max_order_notional
        cfg.max_position_notional = body.max_position_notional
        cfg.daily_drawdown_limit_pct = body.daily_drawdown_limit_pct
        cfg.symbol_whitelist_json = [s.strip().upper() for s in body.symbol_whitelist if s.strip()]
        cfg.kill_switch_active = body.kill_switch_active
        cfg.allow_custom_scripts_live = False  # Enforced built-in/vetted only in live mode
        session.commit()
        session.refresh(cfg)
        return {
            "account_id": cfg.account_id,
            "max_order_notional": float(cfg.max_order_notional),
            "max_position_notional": float(cfg.max_position_notional),
            "daily_drawdown_limit_pct": float(cfg.daily_drawdown_limit_pct),
            "symbol_whitelist": cfg.symbol_whitelist_json or [],
            "kill_switch_active": cfg.kill_switch_active,
            "allow_custom_scripts_live": cfg.allow_custom_scripts_live,
        }


@router.get("/live/credentials")
def list_credentials(request: Request) -> list[dict[str, Any]]:
    with _sf(request)() as session:
        rows = (
            session.execute(
                select(BrokerCredentialRow).order_by(BrokerCredentialRow.created_at.desc())
            )
            .scalars()
            .all()
        )
        out: list[dict[str, Any]] = []
        for r in rows:
            try:
                api_key, _ = decrypt_credentials(r.encrypted_payload)
                preview = mask_api_key(api_key)
            except Exception:
                preview = "****"
            out.append(
                {
                    "id": r.id,
                    "venue": r.venue,
                    "label": r.label,
                    "key_id": r.key_id,
                    "masked_key": preview,
                    "created_at": r.created_at.isoformat(),
                }
            )
        return out


@router.post("/live/credentials")
def create_credential(body: StoreCredentialRequest, request: Request) -> dict[str, Any]:
    with _sf(request)() as session:
        row = store_broker_credential(
            session,
            venue=body.venue,
            label=body.label,
            api_key=body.api_key,
            api_secret=body.api_secret,
        )
        return {
            "id": row.id,
            "venue": row.venue,
            "label": row.label,
            "key_id": row.key_id,
            "masked_key": mask_api_key(body.api_key),
        }


@router.delete("/live/credentials/{credential_id}")
def delete_credential(credential_id: str, request: Request) -> dict[str, bool]:
    with _sf(request)() as session:
        row = session.get(BrokerCredentialRow, credential_id)
        if row is not None:
            session.delete(row)
            session.commit()
        return {"deleted": True}


@router.get("/live/clock-check")
def live_clock_check(
    request: Request,
    venue: str = Query(default="binance_spot"),
    testnet: bool = Query(default=True),
) -> dict[str, Any]:
    base_url = _venue_base_url(venue, testnet)
    injected = _http_client(request)
    http = injected or httpx.Client(timeout=4.0)
    try:
        return check_clock_sync(http, base_url, is_futures=("futures" in venue))
    except ClockDriftError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Clock check failed: {exc}") from exc
    finally:
        if injected is None:
            http.close()


@router.get("/live/orders")
def list_live_orders(
    request: Request, account_id: str = Query(default=DEFAULT_PAPER_ACCOUNT_ID)
) -> list[dict[str, Any]]:
    with _sf(request)() as session:
        rows = (
            session.execute(
                select(LiveOrderReconciliationRow)
                .where(LiveOrderReconciliationRow.account_id == account_id)
                .order_by(LiveOrderReconciliationRow.created_at.desc())
                .limit(50)
            )
            .scalars()
            .all()
        )
        return [to_reconciliation_dict(r) for r in rows]


@router.post("/live/orders")
def submit_live_order(body: PlaceLiveOrderRequest, request: Request) -> dict[str, Any]:
    venue_sym = _norm_futures_symbol(body.symbol)
    injected = _http_client(request)
    http = injected or httpx.Client(timeout=5.0)
    try:
        with _sf(request)() as session:
            cred = session.get(BrokerCredentialRow, body.credential_id)
            if cred is None:
                raise HTTPException(status_code=404, detail="Unknown credential_id")
            api_key, api_secret = decrypt_credentials(cred.encrypted_payload)
            return place_live_order(
                session,
                http,
                account_id=body.account_id,
                venue=cred.venue,
                venue_symbol=venue_sym,
                display_symbol=body.symbol.strip().upper(),
                side=body.side,
                qty=body.qty,
                reference_price=body.reference_price,
                api_key=api_key,
                api_secret=api_secret,
                base_url=_venue_base_url(cred.venue, body.testnet),
                client_order_id=body.client_order_id,
                order_type=body.order_type,
                script_id=body.script_id,
            )
    except RiskViolationError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ClockDriftError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=400, detail=exc.response.text[:300]) from exc
    finally:
        if injected is None:
            http.close()


@router.post("/live/reconcile")
def trigger_reconciliation(body: ReconcileRequest, request: Request) -> list[dict[str, Any]]:
    injected = _http_client(request)
    http = injected or httpx.Client(timeout=5.0)
    try:
        with _sf(request)() as session:
            cred = session.get(BrokerCredentialRow, body.credential_id)
            if cred is None:
                raise HTTPException(status_code=404, detail="Unknown credential_id")
            api_key, api_secret = decrypt_credentials(cred.encrypted_payload)
            return reconcile_unknown_orders(
                session,
                http,
                account_id=body.account_id,
                venue=cred.venue,
                api_key=api_key,
                api_secret=api_secret,
                base_url=_venue_base_url(cred.venue, body.testnet),
            )
    except ClockDriftError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=400, detail=exc.response.text[:300]) from exc
    finally:
        if injected is None:
            http.close()


@router.post("/live/kill-all")
def emergency_kill_all(body: KillAllRequest, request: Request) -> dict[str, Any]:
    injected = _http_client(request)
    http = injected or httpx.Client(timeout=5.0)
    try:
        with _sf(request)() as session:
            venue = "binance_spot"
            api_key: str | None = None
            api_secret: str | None = None
            if body.credential_id:
                cred = session.get(BrokerCredentialRow, body.credential_id)
                if cred is not None:
                    venue = cred.venue
                    api_key, api_secret = decrypt_credentials(cred.encrypted_payload)
            syms = [_norm_futures_symbol(s) for s in body.symbols]
            return cancel_all_live_orders(
                session,
                http,
                account_id=body.account_id,
                venue=venue,
                symbols=syms,
                api_key=api_key,
                api_secret=api_secret,
                base_url=_venue_base_url(venue, body.testnet),
            )
    finally:
        if injected is None:
            http.close()
