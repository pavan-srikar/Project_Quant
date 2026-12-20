"""Yahoo Finance bar normalization helpers (0-vol close prints, FX daily/intraday cleanup)."""

from __future__ import annotations

from typing import Any


def cleanup_yahoo_bars(
    raw_bars: list[dict[str, Any]], *, is_daily: bool, is_currency: bool
) -> list[dict[str, Any]]:
    """Fold 0-vol session close prints & fix Yahoo FX daily/intraday bars cleanly."""
    if not raw_bars:
        return []
    bars = sorted(raw_bars, key=lambda b: b["ts"])
    if not is_daily:
        cleaned: list[dict[str, Any]] = []
        for idx, b in enumerate(bars):
            prev = cleaned[-1] if cleaned else None
            nxt = bars[idx + 1] if idx + 1 < len(bars) else None
            is_close_print = (
                b["volume"] == 0
                and b["open"] == b["close"]
                and b["high"] == b["low"]
                and prev is not None
                and prev["volume"] > 0
                and prev["ts"].date() == b["ts"].date()
                and (nxt is None or nxt["ts"].date() != b["ts"].date())
            )
            if is_close_print and prev is not None:
                prev["close"] = b["close"]
                prev["high"] = max(prev["high"], b["close"])
                prev["low"] = min(prev["low"], b["close"])
                continue
            cleaned.append(b)
        bars = cleaned

    if is_currency and is_daily:
        # Daily Yahoo FX bars frequently arrive with close == open; use next open cleanly.
        for i in range(len(bars) - 1):
            if abs(bars[i]["close"] - bars[i]["open"]) < 1e-12:
                next_open = bars[i + 1]["open"]
                bars[i]["close"] = next_open
                bars[i]["high"] = max(bars[i]["high"], next_open)
                bars[i]["low"] = min(bars[i]["low"], next_open)
    elif is_currency and not is_daily:
        for i in range(1, len(bars)):
            if abs(bars[i]["high"] - bars[i]["low"]) < 1e-12:
                bars[i]["open"] = bars[i - 1]["close"]
                bars[i]["high"] = max(bars[i]["open"], bars[i]["close"])
                bars[i]["low"] = min(bars[i]["open"], bars[i]["close"])
    return bars
