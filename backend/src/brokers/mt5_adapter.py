"""MT5BridgeAdapter implementing BrokerAdapter against Windows mt5_bridge/."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

import httpx
import polars as pl

from brokers.adapter import AdapterOrderRequest, AdapterQuote, AdapterSymbolSpec


class MT5BridgeError(RuntimeError):
    """Raised when the Windows MT5 Bridge rejects a request or is unreachable."""


def _infer_mt5_asset_class(symbol: str) -> str:
    upper = symbol.strip().upper()
    fx_ccys = ("USD", "EUR", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD")
    if len(upper) == 6 and upper[:3] in fx_ccys and upper[3:] in fx_ccys:
        return "forex"
    return "cfd"


class MT5BridgeAdapter:
    """Backend BrokerAdapter communicating with authenticated Windows mt5_bridge/."""

    def __init__(
        self,
        base_url: str,
        token: str,
        *,
        timeout: float = 10.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        cleaned = base_url.strip().rstrip("/")
        if not cleaned:
            raise ValueError("MT5 bridge base_url must not be empty")
        if not token.strip():
            raise ValueError("MT5 bridge token must not be empty")
        self._base_url = cleaned
        self._headers = {"Authorization": f"Bearer {token.strip()}"}
        self._timeout = timeout
        self._transport = transport

    @property
    def venue(self) -> str:
        return "mt5"

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> Any:
        with httpx.Client(
            base_url=self._base_url,
            headers=self._headers,
            timeout=self._timeout,
            transport=self._transport,
        ) as client:
            resp = client.request(method, path, params=params, json=json_body)
        if resp.status_code >= 400:
            raise MT5BridgeError(f"MT5 Bridge HTTP {resp.status_code}: {resp.text}")
        return resp.json()

    def health(self) -> dict[str, Any]:
        return dict(self._request("GET", "/health"))

    def get_account_info(self) -> dict[str, Any]:
        return dict(self._request("GET", "/account"))

    def get_symbol_spec(self, symbol: str) -> AdapterSymbolSpec:
        raw = dict(self._request("GET", f"/symbol/{symbol.strip()}"))
        sym = str(raw["symbol"])
        return AdapterSymbolSpec(
            symbol=sym,
            venue=self.venue,
            asset_class=_infer_mt5_asset_class(sym),
            digits=int(raw.get("digits", 5)),
            tick_size=float(raw["tick_size"]),
            step_size=float(raw["volume_step"]),
            min_lot=float(raw["volume_min"]),
            contract_size=float(raw.get("contract_size", 100_000.0)),
            spread_points=int(raw.get("spread_points", 0)),
            swap_long=float(raw.get("swap_long", 0.0)),
            swap_short=float(raw.get("swap_short", 0.0)),
            quote_currency=str(raw.get("currency_profit", "USD")),
        )

    def get_quote(self, symbol: str) -> AdapterQuote:
        raw = dict(self._request("GET", f"/quote/{symbol.strip()}"))
        return AdapterQuote(
            symbol=str(raw["symbol"]),
            bid=float(raw["bid"]),
            ask=float(raw["ask"]),
            spread_points=int(raw.get("spread_points", 0)),
            timestamp_ms=int(raw["time_msc"]),
        )

    def get_bars(self, symbol: str, interval: str = "1h", limit: int = 500) -> list[dict[str, Any]]:
        data = dict(
            self._request(
                "GET",
                f"/bars/{symbol.strip()}",
                params={"timeframe": interval, "count": limit},
            )
        )
        return list(data.get("bars", []))

    def get_bars_df(
        self, symbol: str, interval: str = "1h", limit: int = 500
    ) -> tuple[pl.DataFrame, pl.DataFrame]:
        """Return canonical OHLCV DataFrame plus native MT5 spread_points metadata DataFrame."""
        raw_bars = self.get_bars(symbol, interval=interval, limit=limit)
        if not raw_bars:
            empty = pl.DataFrame(
                schema={
                    "ts": pl.Datetime("ms", "UTC"),
                    "open": pl.Float64(),
                    "high": pl.Float64(),
                    "low": pl.Float64(),
                    "close": pl.Float64(),
                    "volume": pl.Float64(),
                    "quote_volume": pl.Float64(),
                    "trade_count": pl.Int64(),
                }
            )
            return empty, pl.DataFrame(
                schema={"ts": pl.Datetime("ms", "UTC"), "spread_points": pl.Int64()}
            )
        rows = []
        spread_rows = []
        for bar in raw_bars:
            ts = datetime.fromtimestamp(int(bar["time_sec"]), tz=UTC)
            vol = float(bar.get("real_volume") or bar.get("tick_volume") or 0.0)
            close_px = float(bar["close"])
            rows.append(
                {
                    "ts": ts,
                    "open": float(bar["open"]),
                    "high": float(bar["high"]),
                    "low": float(bar["low"]),
                    "close": close_px,
                    "volume": vol,
                    "quote_volume": vol * close_px,
                    "trade_count": int(bar.get("tick_volume") or 0),
                }
            )
            spread_rows.append({"ts": ts, "spread_points": int(bar.get("spread", 0))})
        df = pl.DataFrame(rows).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC"))).sort("ts")
        spread_df = (
            pl.DataFrame(spread_rows)
            .with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))
            .sort("ts")
        )
        return df, spread_df

    def get_positions(self) -> list[dict[str, Any]]:
        return list(self._request("GET", "/positions"))

    def get_orders(self) -> list[dict[str, Any]]:
        return list(self._request("GET", "/orders"))

    def place_order(self, req: AdapterOrderRequest) -> dict[str, Any]:
        cid = req.client_order_id or f"pq_mt5_{uuid.uuid4().hex[:16]}"
        return dict(
            self._request(
                "POST",
                "/orders",
                json_body={
                    "symbol": req.symbol,
                    "side": req.side,
                    "order_type": req.order_type,
                    "volume": req.quantity,
                    "price": req.price,
                    "sl": req.sl,
                    "tp": req.tp,
                    "client_order_id": cid,
                },
            )
        )

    def close_position(self, ticket: int, volume: float | None = None) -> dict[str, Any]:
        body = {"volume": volume} if volume is not None else {}
        return dict(self._request("POST", f"/positions/{ticket}/close", json_body=body))

    def cancel_all(self) -> dict[str, Any]:
        return dict(self._request("POST", "/cancel-all"))
