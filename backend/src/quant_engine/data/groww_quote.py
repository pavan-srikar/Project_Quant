"""Key-free Groww live quote fallback for NSE symbols (used when NSE blocks)."""

from __future__ import annotations

from typing import Any

import httpx

from quant_engine.data.nse_india import nse_symbol

GROWW_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_GROWW_URL = (
    "https://groww.in/v1/api/stocks_data/v1/tr_live_prices/exchange/NSE/segment/CASH/{code}/latest"
)


def _num(raw: Any) -> float:
    try:
        return float(str(raw).replace(",", "").strip())
    except (TypeError, ValueError):
        return 0.0


def fetch_groww_quote(
    symbol: str, transport: httpx.BaseTransport | None = None
) -> dict[str, float] | None:
    """Fetch one NSE quote from Groww's public live-prices endpoint -> quote dict or None."""
    code = nse_symbol(symbol)
    if code is None:
        return None
    try:
        with httpx.Client(transport=transport, timeout=10.0) as client:
            resp = client.get(
                _GROWW_URL.format(code=code),
                headers={"User-Agent": GROWW_UA, "Accept": "application/json"},
            )
            resp.raise_for_status()
            payload = resp.json()
    except (httpx.HTTPError, ValueError):
        return None
    if not isinstance(payload, dict):
        return None
    last = _num(payload.get("ltp"))
    if last <= 0:
        return None
    change = _num(payload.get("dayChangePerc"))
    return {
        "price": last,
        "bid": last,
        "ask": last,
        "change24h": round(change, 4),
    }
