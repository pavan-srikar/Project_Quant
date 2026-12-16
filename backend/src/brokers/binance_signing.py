"""HMAC-SHA256 signing, clock-sync verification, & payload parsers for Binance live/testnet."""

from __future__ import annotations

import hashlib
import hmac
import time
from decimal import Decimal
from typing import Any
from urllib.parse import urlencode

import httpx

from quant_engine.db.models import LiveOrderReconciliationRow


class ClockDriftError(RuntimeError):
    """Raised when local system clock drifts past allowed threshold vs Binance serverTime."""


def endpoint_prefix(is_futures: bool) -> str:
    return "/fapi/v1" if is_futures else "/api/v3"


def sign_binance_query(params: dict[str, Any], api_secret: str) -> str:
    query = urlencode(params)
    sig = hmac.new(api_secret.encode("utf-8"), query.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{query}&signature={sig}"


def check_clock_sync(
    http: httpx.Client,
    base_url: str,
    *,
    is_futures: bool = False,
    max_drift_ms: int = 1000,
) -> dict[str, int | bool]:
    """Compare local epoch ms against Binance /time and reject excessive clock drift."""
    prefix = endpoint_prefix(is_futures)
    t_before = int(time.time() * 1000)
    resp = http.get(f"{base_url.rstrip('/')}{prefix}/time")
    resp.raise_for_status()
    t_after = int(time.time() * 1000)
    server_ms = int(resp.json()["serverTime"])
    local_mid = (t_before + t_after) // 2
    drift_ms = local_mid - server_ms
    if abs(drift_ms) > max_drift_ms:
        raise ClockDriftError(
            f"Clock drift {drift_ms}ms exceeds limit +/-{max_drift_ms}ms against Binance serverTime"
        )
    return {
        "server_time_ms": server_ms,
        "local_time_ms": local_mid,
        "drift_ms": drift_ms,
        "ok": True,
    }


def extract_fill_stats(data: dict[str, Any]) -> tuple[Decimal, Decimal | None]:
    executed = Decimal(str(data.get("executedQty") or "0"))
    avg_price: Decimal | None = None
    if executed > Decimal("0"):
        cum_quote = Decimal(str(data.get("cummulativeQuoteQty") or data.get("cumQuote") or "0"))
        if cum_quote > Decimal("0"):
            avg_price = (cum_quote / executed).quantize(Decimal("0.00000001"))
        elif data.get("avgPrice") and Decimal(str(data["avgPrice"])) > Decimal("0"):
            avg_price = Decimal(str(data["avgPrice"]))
        elif data.get("price") and Decimal(str(data["price"])) > Decimal("0"):
            avg_price = Decimal(str(data["price"]))
    return executed, avg_price


def to_reconciliation_dict(row: LiveOrderReconciliationRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "account_id": row.account_id,
        "venue": row.venue,
        "venue_symbol": row.venue_symbol,
        "client_order_id": row.client_order_id,
        "exchange_order_id": row.exchange_order_id,
        "side": row.side,
        "order_type": row.order_type,
        "requested_qty": float(row.requested_qty),
        "executed_qty": float(row.executed_qty),
        "avg_fill_price": float(row.avg_fill_price) if row.avg_fill_price is not None else None,
        "state": row.state,
        "last_error": row.last_error,
        "updated_at": row.updated_at.isoformat(),
    }
