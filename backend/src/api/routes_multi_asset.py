"""Phase 7 FastAPI routes: session clocks, Alpaca IEX/SIP, & corporate actions."""

from __future__ import annotations

import threading
import time
from dataclasses import asdict
from datetime import UTC
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request

from api.multi_asset_helpers import fetch_multi_asset_quotes
from api.multi_asset_market import raise_rate_limit_http, resolve_alpaca_credentials
from api.routes_multi_asset_schemas import AlpacaIngestRequest, CorporateActionsRequest
from quant_engine.data.alpaca_data import (
    AlpacaFeedError,
    fetch_alpaca_bars,
    verify_alpaca_feed_policy,
    write_venue_monthly_parquets,
)
from quant_engine.data.calendars import session_status_summary
from quant_engine.data.contracts import (
    VENUE_ALPACA_STOCKS,
    RateLimitExceededError,
    validate_venue_symbol,
)
from quant_engine.data.corporate_actions import (
    DividendAction,
    SplitAction,
    load_corporate_actions,
    save_corporate_actions,
)
from quant_engine.data.yahoo_data import yahoo_search
from quant_engine.db.models import BrokerCredentialRow, Instrument

router = APIRouter(prefix="/api/multi-asset", tags=["multi-asset"])

_SEARCH_CACHE_TTL_SEC = 60.0
_search_cache_lock = threading.Lock()
_search_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def _sf(request: Request) -> Any:
    return request.app.state.session_factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _alpaca_transport(request: Request) -> httpx.BaseTransport | None:
    return getattr(request.app.state, "alpaca_transport", None)


@router.get("/sessions")
def get_sessions_status(request: Request) -> dict[str, Any]:
    with _sf(request)() as session:
        key, sec = resolve_alpaca_credentials(session)
    return {
        **session_status_summary(),
        "alpaca_configured": bool(key and sec),
        "alpaca_feeds": {
            "iex": asdict(verify_alpaca_feed_policy("iex", api_key=key, api_secret=sec)),
            "sip": asdict(
                verify_alpaca_feed_policy(
                    "sip", allow_delayed_sip=True, api_key=key, api_secret=sec
                )
            ),
        },
    }


@router.get("/search")
def search_multi_asset(
    request: Request, q: str = Query(..., min_length=1, max_length=32)
) -> dict[str, Any]:
    transport = getattr(request.app.state, "yahoo_transport", None)
    with _sf(request)() as session:
        key, sec = resolve_alpaca_credentials(session)
        has_alpaca = bool(key and sec)
        mt5_creds = (
            session.query(BrokerCredentialRow).filter(BrokerCredentialRow.venue == "mt5").first()
        )
        has_mt5 = mt5_creds is not None
    cache_key = q.strip().upper()
    cached_items: list[dict[str, Any]] | None = None
    if transport is None and cache_key:
        with _search_cache_lock:
            cached = _search_cache.get(cache_key)
            if cached is not None and (time.monotonic() - cached[0]) < _SEARCH_CACHE_TTL_SEC:
                cached_items = cached[1]
    if cached_items is not None:
        items = cached_items
    else:
        items = []
        try:
            items = yahoo_search(q, limit=20, transport=transport)
            if not items and transport is None:
                tokens = [t for t in q.strip().split() if len(t) >= 3]
                if len(tokens) > 1:
                    items = yahoo_search(tokens[0], limit=20, transport=transport)
            if transport is None and cache_key and items:
                with _search_cache_lock:
                    if len(_search_cache) >= 256:
                        _search_cache.clear()
                    _search_cache[cache_key] = (time.monotonic(), items)
        except RateLimitExceededError as exc:
            raise_rate_limit_http(exc)
        except Exception:
            items = []

    results = []
    for item in items:
        sym = str(item["symbol"]).upper()
        ac = str(item["assetClass"])
        if ac == "forex":
            venue = "mt5" if has_mt5 else "yahoo"
            app_sym = sym.removesuffix("=X") if has_mt5 else sym
        elif ac == "equities" and "." not in sym and not sym.startswith("^") and has_alpaca:
            venue = "alpaca_stocks"
            app_sym = sym
        else:
            venue = "yahoo"
            app_sym = sym
        results.append(
            {
                "symbol": app_sym,
                "displayName": item["displayName"],
                "exchange": item["exchange"],
                "assetClass": ac,
                "venue": venue,
                "tickSize": 0.0001 if ac == "forex" else 0.01,
            }
        )
    return {"results": results}


@router.get("/alpaca/feed-check")
def check_alpaca_feed(
    request: Request,
    feed: str = Query(default="iex"),
    has_paid_sip: bool = Query(default=False),
    allow_delayed_sip: bool = Query(default=False),
) -> dict[str, Any]:
    with _sf(request)() as session:
        key, sec = resolve_alpaca_credentials(session)
    try:
        policy = verify_alpaca_feed_policy(
            feed,
            has_paid_sip=has_paid_sip,
            allow_delayed_sip=allow_delayed_sip,
            api_key=key,
            api_secret=sec,
        )
    except AlpacaFeedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return asdict(policy)


@router.post("/alpaca/ingest")
def ingest_alpaca_symbol(body: AlpacaIngestRequest, request: Request) -> dict[str, Any]:
    start_ts = body.start.astimezone(UTC) if body.start.tzinfo else body.start.replace(tzinfo=UTC)
    end_ts = body.end.astimezone(UTC) if body.end.tzinfo else body.end.replace(tzinfo=UTC)
    if end_ts <= start_ts:
        raise HTTPException(status_code=400, detail="end must be after start")
    with _sf(request)() as session:
        stored_k, stored_s = resolve_alpaca_credentials(session)
    use_key = body.api_key if body.api_key is not None else stored_k
    use_sec = body.api_secret if body.api_secret is not None else stored_s
    try:
        sym = validate_venue_symbol(body.symbol, venue=VENUE_ALPACA_STOCKS)
        policy = verify_alpaca_feed_policy(
            body.feed,
            has_paid_sip=body.has_paid_sip,
            allow_delayed_sip=body.allow_delayed_sip,
            api_key=use_key,
            api_secret=use_sec,
        )
        df = fetch_alpaca_bars(
            sym,
            start_ts=start_ts,
            end_ts=end_ts,
            interval=body.interval,
            feed=body.feed,
            adjustment=body.adjustment,
            has_paid_sip=body.has_paid_sip,
            allow_delayed_sip=body.allow_delayed_sip,
            api_key=use_key,
            api_secret=use_sec,
            transport=_alpaca_transport(request),
        )
    except RateLimitExceededError as exc:
        raise_rate_limit_http(exc)
    except (AlpacaFeedError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Alpaca upstream error: {exc}") from exc

    written = write_venue_monthly_parquets(
        _data_dir(request), sym, df, venue=VENUE_ALPACA_STOCKS, interval=body.interval
    )
    inst_id = f"{VENUE_ALPACA_STOCKS}:{sym}"
    with _sf(request)() as session:
        existing = session.get(Instrument, inst_id)
        if existing is None:
            existing = Instrument(
                id=inst_id,
                display_symbol=sym,
                venue=VENUE_ALPACA_STOCKS,
                venue_symbol=sym,
                asset_class="equities",
                base_asset=sym,
                quote_asset="USD",
                tick_size=Decimal("0.01"),
                step_size=Decimal("1"),
                min_notional=Decimal("1"),
                taker_fee_bps=Decimal("0"),
                timezone="America/New_York",
                is_active=True,
                is_custom=True,
                extra_json={"feed": policy.feed, "adjustment": body.adjustment},
            )
            session.add(existing)
        else:
            existing.extra_json = {**(existing.extra_json or {}), "feed": policy.feed}
        session.commit()
    return {
        "instrument_id": inst_id,
        "symbol": sym,
        "feed": policy.feed,
        "bars_written": int(df.height),
        "partitions": len(written),
        "coverage_note": policy.coverage_note,
    }


@router.get("/corporate-actions/{symbol}")
def get_corporate_actions(symbol: str, request: Request) -> dict[str, Any]:
    sym = symbol.strip().upper()
    splits, divs = load_corporate_actions(_data_dir(request), sym)
    return {
        "symbol": sym,
        "splits": [
            {
                "ex_date": s.ex_date.isoformat(),
                "numerator": s.numerator,
                "denominator": s.denominator,
            }
            for s in splits
        ],
        "dividends": [{"ex_date": d.ex_date.isoformat(), "amount": d.amount} for d in divs],
    }


@router.put("/corporate-actions/{symbol}")
def put_corporate_actions(
    symbol: str, body: CorporateActionsRequest, request: Request
) -> dict[str, Any]:
    sym = symbol.strip().upper()
    splits = [
        SplitAction(ex_date=s.ex_date, numerator=s.numerator, denominator=s.denominator)
        for s in body.splits
    ]
    divs = [DividendAction(ex_date=d.ex_date, amount=d.amount) for d in body.dividends]
    path = save_corporate_actions(_data_dir(request), sym, splits, divs)
    return {"symbol": sym, "splits": len(splits), "dividends": len(divs), "path": str(path)}


@router.get("/quotes")
def get_multi_asset_quotes(
    request: Request, symbols: str = Query(..., min_length=1, max_length=512)
) -> dict[str, Any]:
    sym_list = [s.strip() for s in symbols.split(",") if s.strip()]
    return {"quotes": fetch_multi_asset_quotes(request, sym_list)}
