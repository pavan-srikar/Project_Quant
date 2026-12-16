"""Market session calendars for America/New_York equities, Forex (17:00 ET), and 24/7 crypto."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

NY_TZ = ZoneInfo("America/New_York")

EQUITY_OPEN_ET = time(9, 30)
EQUITY_CLOSE_ET = time(16, 0)
EQUITY_EARLY_CLOSE_ET = time(13, 0)
FOREX_ROLLOVER_ET = time(17, 0)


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


def annualization_days(asset_class: str) -> float:
    """Return annualization period factor for daily Sharpe & covariance by asset class."""
    ac = asset_class.strip().lower()
    if ac in ("equities", "equity", "stock", "stocks", "etf"):
        return 252.0
    if ac in ("forex", "fx", "cfd"):
        return 260.0
    return 365.0


def is_market_open(ts: datetime, asset_class: str = "crypto") -> bool:
    """Return True if regular trading session is open at `ts` for the asset class."""
    ac = asset_class.strip().lower()
    if ac == "crypto":
        return True
    utc_dt = ts.astimezone(UTC) if ts.tzinfo else ts.replace(tzinfo=UTC)
    ny_dt = utc_dt.astimezone(NY_TZ)
    d = ny_dt.date()
    t = ny_dt.time()
    if ac in ("equities", "equity", "stock", "stocks", "etf"):
        if not is_nyse_trading_day(d):
            return False
        close_t = EQUITY_EARLY_CLOSE_ET if d in nyse_early_closes(d.year) else EQUITY_CLOSE_ET
        return EQUITY_OPEN_ET <= t < close_t
    if ac in ("forex", "fx", "cfd"):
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


def trading_session_date(ts: datetime, asset_class: str = "crypto") -> str:
    """Map an observation timestamp to its canonical YYYY-MM-DD market close session date."""
    utc_dt = ts.astimezone(UTC) if ts.tzinfo else ts.replace(tzinfo=UTC)
    ac = asset_class.strip().lower()
    if ac == "crypto" or (utc_dt.hour == 0 and utc_dt.minute == 0 and utc_dt.second == 0):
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


def session_status_summary(now: datetime | None = None) -> dict[str, Any]:
    """Return live open/closed session state & annualization table for UI/API."""
    cur = now.astimezone(UTC) if now and now.tzinfo else (now or datetime.now(tz=UTC))
    ny_now = cur.astimezone(NY_TZ)
    return {
        "utc_now": cur.isoformat(),
        "ny_now": ny_now.isoformat(),
        "markets": {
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
