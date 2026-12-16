"""Live Binance Spot/Futures adapter with idempotency, reconciliation, and emergency cancel-all."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from brokers.binance_signing import (
    ClockDriftError,
    check_clock_sync,
    endpoint_prefix,
    extract_fill_stats,
    sign_binance_query,
    to_reconciliation_dict,
)
from brokers.risk_guard import (
    compute_live_position_notional,
    get_or_create_risk_config,
    validate_pre_trade_risk,
)
from quant_engine.db.models import LiveOrderReconciliationRow

BINANCE_SPOT_TESTNET = "https://testnet.binance.vision"
BINANCE_FUTURES_TESTNET = "https://testnet.binancefuture.com"

__all__ = [
    "BINANCE_FUTURES_TESTNET",
    "BINANCE_SPOT_TESTNET",
    "AmbiguousOrderStateError",
    "ClockDriftError",
    "cancel_all_live_orders",
    "check_clock_sync",
    "place_live_order",
    "reconcile_unknown_orders",
    "sign_binance_query",
]


class AmbiguousOrderStateError(RuntimeError):
    """Raised when exchange HTTP call leaves order in `unknown` state pending reconciliation."""


def place_live_order(
    session: Session,
    http: httpx.Client,
    *,
    account_id: str,
    venue: str,
    venue_symbol: str,
    display_symbol: str,
    side: str,
    qty: Decimal,
    reference_price: Decimal,
    api_key: str,
    api_secret: str,
    base_url: str | None = None,
    client_order_id: str | None = None,
    order_type: str = "MARKET",
    script_id: str | None = None,
    max_drift_ms: int = 1000,
) -> dict[str, Any]:
    """Place idempotent live/testnet order behind RiskGuard, clock sync, and reconciliation."""
    is_futures = "futures" in venue
    target_url = base_url or (BINANCE_FUTURES_TESTNET if is_futures else BINANCE_SPOT_TESTNET)
    cid = client_order_id or f"pq_{uuid.uuid4().hex[:20]}"

    existing = session.execute(
        select(LiveOrderReconciliationRow).where(LiveOrderReconciliationRow.client_order_id == cid)
    ).scalar_one_or_none()
    if existing is not None:
        return to_reconciliation_dict(existing)

    current_exposure = compute_live_position_notional(
        session, account_id, venue_symbol, reference_price
    )
    validate_pre_trade_risk(
        session,
        account_id=account_id,
        venue_symbol=venue_symbol,
        display_symbol=display_symbol,
        side=side,
        qty=qty,
        price=reference_price,
        current_position_notional=current_exposure,
        script_id=script_id,
    )
    clock = check_clock_sync(http, target_url, is_futures=is_futures, max_drift_ms=max_drift_ms)

    row = LiveOrderReconciliationRow(
        id=str(uuid.uuid4()),
        account_id=account_id,
        venue=venue,
        venue_symbol=venue_symbol,
        client_order_id=cid,
        side=side.upper(),
        order_type=order_type.upper(),
        requested_qty=qty,
        executed_qty=Decimal("0"),
        state="placed",
    )
    session.add(row)
    session.commit()

    params = {
        "symbol": venue_symbol,
        "side": side.upper(),
        "type": order_type.upper(),
        "quantity": str(qty),
        "newClientOrderId": cid,
        "timestamp": int(clock["server_time_ms"]),
        "recvWindow": 5000,
    }
    signed = sign_binance_query(params, api_secret)
    prefix = endpoint_prefix(is_futures)
    headers = {"X-MBX-APIKEY": api_key}

    try:
        resp = http.post(f"{target_url.rstrip('/')}{prefix}/order?{signed}", headers=headers)
        if resp.status_code >= 500:
            raise AmbiguousOrderStateError(f"Exchange HTTP {resp.status_code}")
        resp.raise_for_status()
        payload = resp.json()
    except (httpx.TimeoutException, httpx.TransportError, AmbiguousOrderStateError) as exc:
        row.state = "unknown"
        row.last_error = str(exc)
        session.commit()
        session.refresh(row)
        return to_reconciliation_dict(row)
    except httpx.HTTPStatusError as exc:
        row.state = "canceled"
        row.last_error = exc.response.text[:300]
        session.commit()
        raise

    ex_status = str(payload.get("status") or "NEW").upper()
    executed, avg_price = extract_fill_stats(payload)
    row.exchange_order_id = str(payload.get("orderId") or "")
    row.executed_qty = executed
    row.avg_fill_price = avg_price
    row.state = "canceled" if ex_status in {"CANCELED", "EXPIRED", "REJECTED"} else "reconciled"
    session.commit()
    session.refresh(row)
    return to_reconciliation_dict(row)


def reconcile_unknown_orders(
    session: Session,
    http: httpx.Client,
    *,
    account_id: str,
    venue: str,
    api_key: str,
    api_secret: str,
    base_url: str | None = None,
) -> list[dict[str, Any]]:
    """Transition `unknown` live orders to `reconciled` or `canceled` by exchange query."""
    is_futures = "futures" in venue
    target_url = base_url or (BINANCE_FUTURES_TESTNET if is_futures else BINANCE_SPOT_TESTNET)
    rows = (
        session.execute(
            select(LiveOrderReconciliationRow).where(
                LiveOrderReconciliationRow.account_id == account_id,
                LiveOrderReconciliationRow.state == "unknown",
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        return []

    prefix = endpoint_prefix(is_futures)
    headers = {"X-MBX-APIKEY": api_key}
    clock = check_clock_sync(http, target_url, is_futures=is_futures, max_drift_ms=5000)

    out: list[dict[str, Any]] = []
    for row in rows:
        signed = sign_binance_query(
            {
                "symbol": row.venue_symbol,
                "origClientOrderId": row.client_order_id,
                "timestamp": int(clock["server_time_ms"]),
                "recvWindow": 5000,
            },
            api_secret,
        )
        resp = http.get(f"{target_url.rstrip('/')}{prefix}/order?{signed}", headers=headers)
        if resp.status_code == 400 and "-2013" in resp.text:
            row.state = "canceled"
            row.last_error = "Not found on exchange (-2013)"
        else:
            resp.raise_for_status()
            payload = resp.json()
            ex_status = str(payload.get("status") or "").upper()
            executed, avg_price = extract_fill_stats(payload)
            row.exchange_order_id = str(payload.get("orderId") or row.exchange_order_id or "")
            row.executed_qty = executed
            row.avg_fill_price = avg_price
            row.state = (
                "canceled" if ex_status in {"CANCELED", "EXPIRED", "REJECTED"} else "reconciled"
            )
            row.last_error = None
        session.commit()
        out.append(to_reconciliation_dict(row))
    return out


def cancel_all_live_orders(
    session: Session,
    http: httpx.Client | None,
    *,
    account_id: str,
    venue: str,
    symbols: list[str],
    api_key: str | None = None,
    api_secret: str | None = None,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Server-side emergency Cancel-All + engage Risk Guard kill-switch."""
    cfg = get_or_create_risk_config(session, account_id)
    cfg.kill_switch_active = True

    canceled_exchange = 0
    if http is not None and api_key and api_secret and symbols:
        is_futures = "futures" in venue
        target_url = base_url or (BINANCE_FUTURES_TESTNET if is_futures else BINANCE_SPOT_TESTNET)
        path = "/fapi/v1/allOpenOrders" if is_futures else "/api/v3/openOrders"
        clock = check_clock_sync(http, target_url, is_futures=is_futures, max_drift_ms=5000)
        headers = {"X-MBX-APIKEY": api_key}
        for sym in symbols:
            signed = sign_binance_query(
                {
                    "symbol": sym.upper(),
                    "timestamp": int(clock["server_time_ms"]),
                    "recvWindow": 5000,
                },
                api_secret,
            )
            resp = http.delete(f"{target_url.rstrip('/')}{path}?{signed}", headers=headers)
            if resp.status_code in (200, 400):
                canceled_exchange += 1

    pending = (
        session.execute(
            select(LiveOrderReconciliationRow).where(
                LiveOrderReconciliationRow.account_id == account_id,
                LiveOrderReconciliationRow.state.in_(["placed", "unknown"]),
            )
        )
        .scalars()
        .all()
    )
    for row in pending:
        row.state = "canceled"
    session.commit()
    return {
        "kill_switch_active": True,
        "exchange_cancel_requests": canceled_exchange,
        "local_records_canceled": len(pending),
    }
