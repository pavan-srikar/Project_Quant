"""Regression tests: Yahoo historical chunks must not absorb the trailing live quote bar."""

from __future__ import annotations

import json
from datetime import UTC, datetime

import httpx

from quant_engine.data.yahoo_cleaner import cleanup_yahoo_bars
from quant_engine.data.yahoo_data import fetch_yahoo_bars


def test_cleaner_never_folds_cross_day_zero_volume_print() -> None:
    prev_ts = datetime(2026, 8, 21, 9, 45, tzinfo=UTC)
    bogus_ts = datetime(2026, 12, 18, 10, 0, tzinfo=UTC)
    bars = [
        {
            "ts": prev_ts,
            "open": 278.15,
            "high": 279.0,
            "low": 278.15,
            "close": 279.0,
            "volume": 426873.0,
            "quote_volume": 0.0,
            "trade_count": 0,
        },
        {
            "ts": bogus_ts,
            "open": 230.74,
            "high": 230.74,
            "low": 230.74,
            "close": 230.74,
            "volume": 0.0,
            "quote_volume": 0.0,
            "trade_count": 0,
        },
    ]
    cleaned = cleanup_yahoo_bars(bars, is_daily=False, is_currency=False)
    assert len(cleaned) == 2
    assert cleaned[0]["low"] == 278.15
    assert cleaned[0]["close"] == 279.0


def _yahoo_payload() -> dict[str, object]:
    # 60m bars for 2026-08-21 + the bogus live-quote bar stamped 2026-12-18.
    ts = [int(datetime(2026, 8, 21, h, 45, tzinfo=UTC).timestamp()) for h in (3, 4, 5, 6, 7, 8, 9)]
    o = [269.7, 274.2, 273.55, 273.8, 278.75, 278.5, 278.15]
    hi = [276.5, 275.0, 273.8, 278.85, 279.7, 278.8, 279.0]
    lo = [269.4, 273.4, 272.9, 273.7, 277.05, 277.3, 278.15]
    c = [274.2, 273.55, 273.75, 278.7, 278.2, 278.1, 279.0]
    v = [0, 1667236, 2720834, 3271489, 2798002, 3307946, 426873]
    ts.append(int(datetime(2026, 12, 18, 10, 0, tzinfo=UTC).timestamp()))
    o.append(230.74)
    hi.append(230.74)
    lo.append(230.74)
    c.append(230.74)
    v.append(0)
    return {
        "chart": {
            "result": [
                {
                    "meta": {"symbol": "VEDL.NS", "exchangeTimezoneName": "Asia/Kolkata"},
                    "timestamp": ts,
                    "indicators": {
                        "quote": [
                            {
                                "open": o,
                                "high": hi,
                                "low": lo,
                                "close": c,
                                "volume": v,
                            }
                        ]
                    },
                }
            ],
            "error": None,
        }
    }


def test_historical_chunk_drops_future_live_bar_after_resample() -> None:
    def _handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=json.dumps(_yahoo_payload()).encode())

    end_ms = int(datetime(2026, 8, 24, 0, 0, tzinfo=UTC).timestamp() * 1000)
    start_ms = int(datetime(2026, 8, 20, 0, 0, tzinfo=UTC).timestamp() * 1000)
    res = fetch_yahoo_bars(
        "VEDL.NS",
        interval="4h",
        start_ms=start_ms,
        end_ms=end_ms,
        transport=httpx.MockTransport(_handler),
    )
    df = res.df
    assert df.height == 2
    assert df.tail(1).item(0, "ts") <= datetime(2026, 8, 24, tzinfo=UTC)
    assert df["low"].min() == 269.4
    assert df.item(1, "close") == 279.0
