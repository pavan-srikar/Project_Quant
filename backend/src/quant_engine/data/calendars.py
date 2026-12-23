"""Market session calendars for America/New_York equities, Forex (17:00 ET), and 24/7 crypto."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

NY_TZ = ZoneInfo("America/New_York")
IST_TZ = ZoneInfo("Asia/Kolkata")

EQUITY_OPEN_ET = time(9, 30)
EQUITY_CLOSE_ET = time(16, 0)
EQUITY_EARLY_CLOSE_ET = time(13, 0)
NSE_OPEN_IST = time(9, 15)
NSE_CLOSE_IST = time(15, 30)
FOREX_ROLLOVER_ET = time(17, 0)

_FX_CODES = ("EUR", "USD", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD", "INR", "SGD", "CNH")


def _easter_sunday(year: int) -> date:
    """Anonymous Gregorian algorithm returning Easter Sunday date."""
    a = year % 19
    b = year // 100
    c = year % 100
    d = b // 4
    e = b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i = c // 4
    k = c % 4
    ell = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * ell) // 451
    month = (h + ell - 7 * m + 114) // 31
    day = ((h + ell - 7 * m + 114) % 31) + 1
    return date(year, month, day)


def _observed(d: date) -> date:
    if d.weekday() == 5:  # Saturday -> Friday
        return d - timedelta(days=1)
    if d.weekday() == 6:  # Sunday -> Monday
        return d + timedelta(days=1)
    return d


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + (n - 1) * 7)


def _last_weekday(year: int, month: int, weekday: int) -> date:
    if month == 12:
        last = date(year + 1, 1, 1) - timedelta(days=1)
    else:
        last = date(year, month + 1, 1) - timedelta(days=1)
    offset = (last.weekday() - weekday) % 7
    return last - timedelta(days=offset)


def nyse_holidays(year: int) -> set[date]:
    """Return observed NYSE full market holidays for a given calendar year."""
    holidays = {
        _observed(date(year, 1, 1)),
        _nth_weekday(year, 1, 0, 3),  # MLK Jr Day (3rd Monday Jan)
        _nth_weekday(year, 2, 0, 3),  # Presidents Day (3rd Monday Feb)
        _easter_sunday(year) - timedelta(days=2),  # Good Friday
        _last_weekday(year, 5, 0),  # Memorial Day (last Monday May)
        _observed(date(year, 7, 4)),  # Independence Day
        _nth_weekday(year, 9, 0, 1),  # Labor Day (1st Monday Sep)
        _nth_weekday(year, 11, 3, 4),  # Thanksgiving (4th Thursday Nov)
        _observed(date(year, 12, 25)),
    }
    if year >= 2022:
        holidays.add(_observed(date(year, 6, 19)))  # Juneteenth
    # Exclude next-year New Year's observed falling on Dec 31 if applicable cleanly handled per year
    next_ny = _observed(date(year + 1, 1, 1))
    if next_ny.year == year:
        holidays.add(next_ny)
    return holidays


def nyse_early_closes(year: int) -> set[date]:
    """Return scheduled 13:00 ET NYSE early close dates (best-effort standard calendar)."""
    holidays = nyse_holidays(year)
    early: set[date] = set()
    thanksgiving = _nth_weekday(year, 11, 3, 4)
    early.add(thanksgiving + timedelta(days=1))  # Day after Thanksgiving
    jul3 = date(year, 7, 3)
    if jul3.weekday() < 5 and jul3 not in holidays and date(year, 7, 4).weekday() < 5:
        early.add(jul3)
    dec24 = date(year, 12, 24)
    if dec24.weekday() < 5 and dec24 not in holidays:
        early.add(dec24)
    return early


def is_nyse_trading_day(day: date) -> bool:
    return day.weekday() < 5 and day not in nyse_holidays(day.year)


# Curated movable NSE market holidays (extend annually when NSE publishes circulars)
_NSE_VARIABLE_HOLIDAYS: dict[int, set[date]] = {
    2024: {
        date(2024, 3, 8),
        date(2024, 3, 25),
        date(2024, 4, 11),
        date(2024, 4, 17),
        date(2024, 6, 17),
        date(2024, 7, 17),
        date(2024, 11, 1),
        date(2024, 11, 15),
    },
    2025: {
        date(2025, 2, 26),
        date(2025, 3, 14),
        date(2025, 3, 31),
        date(2025, 4, 10),
        date(2025, 4, 14),
        date(2025, 8, 27),
        date(2025, 10, 21),
        date(2025, 10, 22),
        date(2025, 11, 5),
    },
    2026: {
        date(2026, 3, 3),
        date(2026, 3, 26),
        date(2026, 3, 31),
        date(2026, 4, 14),
        date(2026, 5, 28),
        date(2026, 6, 26),
        date(2026, 9, 14),
        date(2026, 10, 20),
        date(2026, 11, 10),
        date(2026, 11, 24),
    },
    2027: {
        date(2027, 3, 22),
        date(2027, 4, 14),
        date(2027, 10, 29),
    },
}


def nse_holidays(year: int) -> set[date]:
    """Return fixed national + curated movable NSE equity trading holidays for a year."""
    fixed = {
        date(year, 1, 26),  # Republic Day
        date(year, 5, 1),  # Maharashtra Day
        date(year, 8, 15),  # Independence Day
        date(year, 10, 2),  # Gandhi Jayanti
        date(year, 12, 25),  # Christmas
        _easter_sunday(year) - timedelta(days=2),  # Good Friday
    }
    return fixed | _NSE_VARIABLE_HOLIDAYS.get(year, set())


def is_nse_trading_day(day: date) -> bool:
    return day.weekday() < 5 and day not in nse_holidays(day.year)


def annualization_days(asset_class: str) -> float:
    """Return annualization period factor for daily Sharpe & covariance by asset class."""
    ac = asset_class.strip().lower()
    if ac in ("equities", "equity", "stock", "stocks", "etf"):
        return 252.0
    if ac in ("forex", "fx", "cfd"):
        return 260.0
    return 365.0


def resolve_exchange_profile(symbol: str = "", asset_class: str = "crypto", venue: str = "") -> str:
    """Resolve exchange session profile: nse | nyse | forex | crypto."""
    sym = symbol.strip().upper()
    v = venue.strip().lower()
    ac = asset_class.strip().lower()
    if sym.endswith((".NS", ".BO")):
        return "nse"
    base_fx = sym.removesuffix("=X")
    is_fx_pair = len(base_fx) == 6 and base_fx[:3] in _FX_CODES and base_fx[3:] in _FX_CODES
    if ac in ("forex", "fx") or v == "mt5" or sym.endswith("=X") or is_fx_pair:
        return "forex"
    if (
        ac in ("equities", "equity", "stock", "stocks", "etf", "cfd")
        or v in ("alpaca_stocks", "yahoo")
        or sym.endswith("=F")
        or sym.startswith("^")
    ):
        return "nyse"
    return "crypto"


def is_market_open(
    ts: datetime, asset_class: str = "crypto", symbol: str = "", venue: str = ""
) -> bool:
    """Return True if regular trading session is open at `ts` for the symbol/asset class."""
    profile = resolve_exchange_profile(symbol, asset_class=asset_class, venue=venue)
    if profile == "crypto":
        return True
    utc_dt = ts.astimezone(UTC) if ts.tzinfo else ts.replace(tzinfo=UTC)
    if profile == "nse":
        ist_dt = utc_dt.astimezone(IST_TZ)
        if not is_nse_trading_day(ist_dt.date()):
            return False
        return NSE_OPEN_IST <= ist_dt.time() < NSE_CLOSE_IST
    ny_dt = utc_dt.astimezone(NY_TZ)
    d = ny_dt.date()
    t = ny_dt.time()
    if profile == "nyse":
        if not is_nyse_trading_day(d):
            return False
        close_t = EQUITY_EARLY_CLOSE_ET if d in nyse_early_closes(d.year) else EQUITY_CLOSE_ET
        return EQUITY_OPEN_ET <= t < close_t
    if profile == "forex":
        if d in (date(d.year, 12, 25), date(d.year, 1, 1)):
            return False
        wd = ny_dt.weekday()  # Mon=0 .. Sun=6
        if wd == 5:  # Saturday closed all day
            return False
        if wd == 6:  # Sunday opens 17:00 ET
            return t >= FOREX_ROLLOVER_ET
        if wd == 4:  # Friday closes 17:00 ET
            return t < FOREX_ROLLOVER_ET
        return True
    return True


def get_symbol_session_metadata(
    symbol: str,
    asset_class: str = "crypto",
    venue: str = "",
    *,
    delayed_minutes: int = 0,
    has_live_stream: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Return structured session clock metadata for chart header & candle countdown."""
    cur = now.astimezone(UTC) if now and now.tzinfo else (now or datetime.now(tz=UTC))
    delay = max(0, int(delayed_minutes))
    effective_cur = cur - timedelta(minutes=delay)
    profile = resolve_exchange_profile(symbol, asset_class=asset_class, venue=venue)
    meta_map = {
        "nse": ("NSE", "Asia/Kolkata", "09:15", "15:30"),
        "nyse": ("US Equities", "America/New_York", "09:30", "16:00"),
        "forex": ("Forex", "America/New_York", "17:00", "17:00"),
        "crypto": ("Crypto", "UTC", "00:00", "24:00"),
    }
    ex_label, tz_name, open_str, close_str = meta_map[profile]
    return {
        "exchange": profile,
        "exchangeLabel": "BSE" if symbol.strip().upper().endswith(".BO") else ex_label,
        "timezone": tz_name,
        "openTime": open_str,
        "closeTime": close_str,
        "marketOpen": is_market_open(
            effective_cur, asset_class=asset_class, symbol=symbol, venue=venue
        ),
        "realMarketOpen": is_market_open(cur, asset_class=asset_class, symbol=symbol, venue=venue),
        "delayedMinutes": delay,
        "hasLiveStream": has_live_stream,
    }


def trading_session_date(
    ts: datetime, asset_class: str = "crypto", *, is_daily: bool = False
) -> str:
    """Map an observation timestamp to its canonical YYYY-MM-DD market close session date."""
    utc_dt = ts.astimezone(UTC) if ts.tzinfo else ts.replace(tzinfo=UTC)
    ac = asset_class.strip().lower()
    if ac == "crypto" or is_daily:
        return utc_dt.date().isoformat()
    if (
        utc_dt.hour == 0
        and utc_dt.minute == 0
        and utc_dt.second == 0
        and ac
        not in (
            "equities",
            "equity",
            "stock",
            "stocks",
            "etf",
            "forex",
            "fx",
            "cfd",
        )
    ):
        return utc_dt.date().isoformat()
    ny_dt = utc_dt.astimezone(NY_TZ)
    if ac in ("forex", "fx", "cfd"):
        # Forex day rolls at 17:00 ET: Sunday 18:00 ET belongs to Monday's trade date.
        session_d = (
            ny_dt.date() + timedelta(days=1) if ny_dt.time() >= FOREX_ROLLOVER_ET else ny_dt.date()
        )
        if session_d.weekday() == 5:
            session_d += timedelta(days=2)
        elif session_d.weekday() == 6:
            session_d += timedelta(days=1)
        return session_d.isoformat()
    return ny_dt.date().isoformat()


_INTERVAL_MS: dict[str, int] = {
    "1m": 60_000,
    "5m": 300_000,
    "15m": 900_000,
    "30m": 1_800_000,
    "1h": 3_600_000,
    "4h": 14_400_000,
    "1d": 86_400_000,
    "1w": 604_800_000,
}


def count_missing_session_gaps(
    ts_ms: list[int],
    *,
    profile: str = "crypto",
    interval: str = "1m",
) -> int:
    """Count missing bars strictly inside open market sessions (avoids weekend/holiday noise)."""
    step_ms = _INTERVAL_MS.get(interval)
    if step_ms is None or len(ts_ms) < 2:
        return 0
    if profile == "crypto":
        gaps = 0
        for prev_t, cur_t in zip(ts_ms, ts_ms[1:], strict=False):
            diff = cur_t - prev_t
            if diff > step_ms:
                gaps += (diff // step_ms) - 1
        return gaps

    ac = "forex" if profile == "forex" else "equities"
    sym = ".NS" if profile == "nse" else ""
    gaps = 0
    for prev_t, cur_t in zip(ts_ms, ts_ms[1:], strict=False):
        diff = cur_t - prev_t
        if diff <= step_ms:
            continue
        if interval in ("1d", "1w"):
            if interval == "1w":
                if diff > step_ms:
                    gaps += (diff // step_ms) - 1
                continue
            d = datetime.fromtimestamp(prev_t / 1000.0, tz=UTC).date() + timedelta(days=1)
            end_d = datetime.fromtimestamp(cur_t / 1000.0, tz=UTC).date()
            while d < end_d:
                if profile == "nyse":
                    if is_nyse_trading_day(d):
                        gaps += 1
                elif profile == "nse":
                    if is_nse_trading_day(d):
                        gaps += 1
                elif d.weekday() < 5:
                    if not (profile == "forex" and d in (date(d.year, 12, 25), date(d.year, 1, 1))):
                        gaps += 1
                d += timedelta(days=1)
            continue

        # Intraday: cap expensive per-step scan at 10k steps per gap to stay O(reasonable)
        missing_slots = (diff // step_ms) - 1
        if missing_slots > 10_000:
            probe_t = prev_t + step_ms
            while probe_t < cur_t:
                dt = datetime.fromtimestamp(probe_t / 1000.0, tz=UTC)
                if is_market_open(dt, asset_class=ac, symbol=sym):
                    gaps += 1
                probe_t += max(step_ms, 3_600_000)
            continue
        probe_t = prev_t + step_ms
        while probe_t < cur_t:
            dt = datetime.fromtimestamp(probe_t / 1000.0, tz=UTC)
            if is_market_open(dt, asset_class=ac, symbol=sym):
                gaps += 1
            probe_t += step_ms
    return gaps


def session_status_summary(now: datetime | None = None) -> dict[str, Any]:
    """Return live open/closed session state & annualization table for UI/API."""
    cur = now.astimezone(UTC) if now and now.tzinfo else (now or datetime.now(tz=UTC))
    ny_now = cur.astimezone(NY_TZ)
    return {
        "utc_now": cur.isoformat(),
        "ny_now": ny_now.isoformat(),
        "markets": {
            "nse": {
                "timezone": "Asia/Kolkata",
                "session": "09:15-15:30 IST (Mon-Fri)",
                "open": is_market_open(cur, "equities", symbol=".NS"),
                "annualization_days": annualization_days("equities"),
            },
            "equities": {
                "timezone": "America/New_York",
                "session": "09:30-16:00 ET (Mon-Fri excl. NYSE holidays)",
                "open": is_market_open(cur, "equities"),
                "annualization_days": annualization_days("equities"),
            },
            "forex": {
                "timezone": "America/New_York",
                "session": "Sun 17:00 ET - Fri 17:00 ET",
                "open": is_market_open(cur, "forex"),
                "annualization_days": annualization_days("forex"),
            },
            "crypto": {
                "timezone": "UTC",
                "session": "24/7 Continuous",
                "open": True,
                "annualization_days": annualization_days("crypto"),
            },
        },
    }
