"""Constant-time Bearer token authentication for the Windows MT5 Bridge."""

from __future__ import annotations

import hmac
import os

from fastapi import Header, HTTPException, status

MT5_TOKEN_ENV = "MT5_BRIDGE_TOKEN"


def require_bridge_token(
    authorization: str | None = Header(default=None),
    configured_token: str | None = None,
) -> str:
    """Validate Bearer token with constant-time comparison; reject empty configuration."""
    expected = (
        configured_token
        if configured_token is not None
        else os.environ.get(MT5_TOKEN_ENV, "")
    ).strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"{MT5_TOKEN_ENV} is not configured on MT5 Bridge host",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Bearer token",
        )
    provided = authorization.removeprefix("Bearer ").strip()
    if not provided or not hmac.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid MT5 Bridge token",
        )
    return provided
