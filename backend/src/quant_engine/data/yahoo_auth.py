"""Yahoo Finance session cookie + crumb management for query1/query2 endpoints."""

from __future__ import annotations

import threading
import time

import httpx

YAHOO_HOSTS = ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com")
YAHOO_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_YAHOO_CRUMB_TTL_SEC = 1800.0

_auth_lock = threading.Lock()
_auth_cache: tuple[dict[str, str], str, float] | None = None


def get_yahoo_auth(*, force_refresh: bool = False) -> tuple[dict[str, str], str]:
    """Fetch and cache Yahoo Finance session cookies + crumb required by query1/query2."""
    global _auth_cache
    with _auth_lock:
        now = time.monotonic()
        if (
            not force_refresh
            and _auth_cache is not None
            and (now - _auth_cache[2]) < _YAHOO_CRUMB_TTL_SEC
        ):
            return dict(_auth_cache[0]), _auth_cache[1]

        headers = {"User-Agent": YAHOO_UA, "Accept": "*/*"}
        cookies: dict[str, str] = {}
        crumb = ""
        try:
            with httpx.Client(follow_redirects=True, headers=headers, timeout=10.0) as c:
                c.get("https://fc.yahoo.com")
                cookies = dict(c.cookies)
                for host in YAHOO_HOSTS:
                    resp = c.get(f"{host}/v1/test/getcrumb")
                    text = resp.text.strip()
                    if resp.status_code == 200 and text and "Too Many Requests" not in text:
                        crumb = text
                        cookies = dict(c.cookies)
                        break
        except httpx.HTTPError:
            pass

        if crumb:
            _auth_cache = (dict(cookies), crumb, now)
        elif force_refresh:
            _auth_cache = None
        return cookies, crumb


def append_crumb(path_and_query: str, crumb: str) -> str:
    """Attach a URL-encoded Yahoo crumb query parameter when non-empty."""
    if not crumb or "crumb=" in path_and_query:
        return path_and_query
    sep = "&" if "?" in path_and_query else "?"
    encoded = str(httpx.QueryParams({"crumb": crumb}))
    return f"{path_and_query}{sep}{encoded}"
