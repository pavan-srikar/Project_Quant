"""Phase 7 FastAPI routes: session clocks, Alpaca IEX/SIP, & corporate actions."""

from __future__ import annotations

from dataclasses import asdict
from datetime import UTC
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request

from api.routes_multi_asset_schemas import AlpacaIngestRequest, CorporateActionsRequest
from quant_engine.data.alpaca_data import (
    AlpacaFeedError,
    fetch_alpaca_bars,
    verify_alpaca_feed_policy,
    write_venue_monthly_parquets,
)
from quant_engine.data.calendars import session_status_summary
from quant_engine.data.contracts import VENUE_ALPACA_STOCKS, validate_venue_symbol
from quant_engine.data.corporate_actions import (
    DividendAction,
    SplitAction,
    load_corporate_actions,
    save_corporate_actions,
)
from quant_engine.db.models import Instrument

router = APIRouter(prefix="/api/multi-asset", tags=["multi-asset"])


def _sf(request: Request) -> Any:
    return request.app.state.session_factory


def _data_dir(request: Request) -> Path:
    data_dir: Path = request.app.state.config.data_dir
    return data_dir


def _alpaca_transport(request: Request) -> httpx.BaseTransport | None:
    return getattr(request.app.state, "alpaca_transport", None)


@router.get("/sessions")
def get_sessions_status() -> dict[str, Any]:
    return {
        **session_status_summary(),
        "alpaca_feeds": {
            "iex": asdict(verify_alpaca_feed_policy("iex")),
            "sip": asdict(verify_alpaca_feed_policy("sip")),
        },
    }


@router.get("/alpaca/feed-check")
def check_alpaca_feed(
    feed: str = Query(default="iex"),
    has_paid_sip: bool = Query(default=False),
) -> dict[str, Any]:
    try:
        policy = verify_alpaca_feed_policy(feed, has_paid_sip=has_paid_sip)
    except AlpacaFeedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return asdict(policy)


@router.post("/alpaca/ingest")
def ingest_alpaca_symbol(body: AlpacaIngestRequest, request: Request) -> dict[str, Any]:
    start_ts = body.start.astimezone(UTC) if body.start.tzinfo else body.start.replace(tzinfo=UTC)
    end_ts = body.end.astimezone(UTC) if body.end.tzinfo else body.end.replace(tzinfo=UTC)
    if end_ts <= start_ts:
        raise HTTPException(status_code=400, detail="end must be after start")
    try:
        sym = validate_venue_symbol(body.symbol, venue=VENUE_ALPACA_STOCKS)
        policy = verify_alpaca_feed_policy(
            body.feed,
            has_paid_sip=body.has_paid_sip,
            api_key=body.api_key,
            api_secret=body.api_secret,
        )
        df = fetch_alpaca_bars(
            sym,
            start_ts=start_ts,
            end_ts=end_ts,
            interval=body.interval,
            feed=body.feed,
            adjustment=body.adjustment,
            has_paid_sip=body.has_paid_sip,
            api_key=body.api_key,
            api_secret=body.api_secret,
            transport=_alpaca_transport(request),
        )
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
