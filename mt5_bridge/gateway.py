"""MetaTrader5 gateway contract & Windows-native implementation (no fake fallback)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol


class MT5UnavailableError(RuntimeError):
    """Raised when MetaTrader5 terminal/package is unavailable (e.g. non-Windows host)."""


@dataclass(frozen=True, slots=True)
class MT5OrderPayload:
    symbol: str
    side: str
    order_type: str
    volume: float
    price: float | None = None
    sl: float | None = None
    tp: float | None = None
    client_order_id: str = ""
    magic: int = 202607


class MT5Gateway(Protocol):
    """Interface implemented by RealMT5Gateway (Windows) or injected test gateways."""

    def health(self) -> dict[str, Any]: ...
    def account_info(self) -> dict[str, Any]: ...
    def symbol_info(self, symbol: str) -> dict[str, Any]: ...
    def quote(self, symbol: str) -> dict[str, Any]: ...
    def copy_rates(
        self, symbol: str, timeframe: str, count: int
    ) -> list[dict[str, Any]]: ...
    def positions(self) -> list[dict[str, Any]]: ...
    def orders(self) -> list[dict[str, Any]]: ...
    def send_order(self, req: MT5OrderPayload) -> dict[str, Any]: ...
    def close_position(
        self, ticket: int, volume: float | None = None
    ) -> dict[str, Any]: ...
    def cancel_all(self) -> dict[str, Any]: ...


_TF_ATTRS: dict[str, str] = {
    "1m": "TIMEFRAME_M1",
    "5m": "TIMEFRAME_M5",
    "15m": "TIMEFRAME_M15",
    "30m": "TIMEFRAME_M30",
    "1h": "TIMEFRAME_H1",
    "4h": "TIMEFRAME_H4",
    "1d": "TIMEFRAME_D1",
    "1w": "TIMEFRAME_W1",
}


class RealMT5Gateway:
    """Thin wrapper around the Windows MetaTrader5 Python package."""

    def _mt5(self) -> Any:
        try:
            import MetaTrader5 as mt5  # type: ignore[import-not-found]
        except ImportError as exc:
            raise MT5UnavailableError(
                "MetaTrader5 Python package requires Windows with MT5 terminal installed"
            ) from exc
        if not mt5.initialize():
            err = mt5.last_error()
            raise MT5UnavailableError(f"MetaTrader5 initialize() failed: {err}")
        return mt5

    def health(self) -> dict[str, Any]:
        mt5 = self._mt5()
        term = mt5.terminal_info()
        return {
            "connected": bool(term is not None and getattr(term, "connected", False)),
            "trade_allowed": bool(getattr(term, "trade_allowed", False))
            if term
            else False,
            "build": int(getattr(term, "build", 0)) if term else 0,
        }

    def account_info(self) -> dict[str, Any]:
        mt5 = self._mt5()
        info = mt5.account_info()
        if info is None:
            raise MT5UnavailableError(
                f"MT5 account_info() returned None: {mt5.last_error()}"
            )
        return {
            "login": int(info.login),
            "currency": str(info.currency),
            "balance": float(info.balance),
            "equity": float(info.equity),
            "margin": float(info.margin),
            "free_margin": float(info.margin_free),
            "leverage": int(info.leverage),
        }

    def symbol_info(self, symbol: str) -> dict[str, Any]:
        mt5 = self._mt5()
        info = mt5.symbol_info(symbol)
        if info is None:
            raise ValueError(f"MT5 symbol '{symbol}' not found")
        return {
            "symbol": str(info.name),
            "digits": int(info.digits),
            "tick_size": float(info.trade_tick_size or info.point),
            "volume_step": float(info.volume_step),
            "volume_min": float(info.volume_min),
            "volume_max": float(info.volume_max),
            "contract_size": float(info.trade_contract_size),
            "spread_points": int(info.spread),
            "swap_long": float(info.swap_long),
            "swap_short": float(info.swap_short),
            "currency_profit": str(info.currency_profit),
        }

    def quote(self, symbol: str) -> dict[str, Any]:
        mt5 = self._mt5()
        tick = mt5.symbol_info_tick(symbol)
        if tick is None:
            raise ValueError(f"No live tick for MT5 symbol '{symbol}'")
        info = mt5.symbol_info(symbol)
        point = float(getattr(info, "point", 0.0001) or 0.0001)
        spread_pts = (
            round((float(tick.ask) - float(tick.bid)) / point) if point > 0 else 0
        )
        return {
            "symbol": symbol,
            "bid": float(tick.bid),
            "ask": float(tick.ask),
            "spread_points": int(spread_pts),
            "time_msc": int(getattr(tick, "time_msc", int(tick.time) * 1000)),
        }

    def copy_rates(
        self, symbol: str, timeframe: str, count: int
    ) -> list[dict[str, Any]]:
        mt5 = self._mt5()
        attr = _TF_ATTRS.get(timeframe)
        if attr is None:
            raise ValueError(f"Unsupported timeframe '{timeframe}'")
        rates = mt5.copy_rates_from_pos(symbol, getattr(mt5, attr), 0, count)
        if rates is None:
            return []
        return [
            {
                "time_sec": int(r["time"]),
                "open": float(r["open"]),
                "high": float(r["high"]),
                "low": float(r["low"]),
                "close": float(r["close"]),
                "tick_volume": float(r["tick_volume"]),
                "spread": int(r["spread"]),
                "real_volume": float(r["real_volume"]),
            }
            for r in rates
        ]

    def positions(self) -> list[dict[str, Any]]:
        mt5 = self._mt5()
        rows = mt5.positions_get() or []
        return [
            {
                "ticket": int(p.ticket),
                "symbol": str(p.symbol),
                "side": "BUY" if int(p.type) == 0 else "SELL",
                "volume": float(p.volume),
                "price_open": float(p.price_open),
                "price_current": float(p.price_current),
                "sl": float(p.sl) if p.sl else None,
                "tp": float(p.tp) if p.tp else None,
                "swap": float(p.swap),
                "profit": float(p.profit),
            }
            for p in rows
        ]

    def orders(self) -> list[dict[str, Any]]:
        mt5 = self._mt5()
        rows = mt5.orders_get() or []
        return [
            {
                "ticket": int(o.ticket),
                "symbol": str(o.symbol),
                "volume": float(o.volume_current),
                "price_open": float(o.price_open),
                "sl": float(o.sl) if o.sl else None,
                "tp": float(o.tp) if o.tp else None,
                "comment": str(o.comment),
            }
            for o in rows
        ]

    def send_order(self, req: MT5OrderPayload) -> dict[str, Any]:
        mt5 = self._mt5()
        tick = mt5.symbol_info_tick(req.symbol)
        if tick is None:
            raise ValueError(f"No quote for MT5 symbol '{req.symbol}'")
        is_buy = req.side.upper() == "BUY"
        fill_px = (
            req.price
            if req.price is not None
            else float(tick.ask if is_buy else tick.bid)
        )
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": req.symbol,
            "volume": float(req.volume),
            "type": mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL,
            "price": fill_px,
            "magic": req.magic,
            "comment": req.client_order_id[:31],
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": mt5.ORDER_FILLING_IOC,
        }
        if req.sl is not None:
            request["sl"] = float(req.sl)
        if req.tp is not None:
            request["tp"] = float(req.tp)
        res = mt5.order_send(request)
        if res is None or int(res.retcode) not in (mt5.TRADE_RETCODE_DONE, 10009):
            raise RuntimeError(
                f"MT5 order_send failed: {getattr(res, 'retcode', mt5.last_error())}"
            )
        return {
            "ticket": int(res.order),
            "deal": int(res.deal),
            "price": float(res.price or fill_px),
            "volume": float(res.volume or req.volume),
            "retcode": int(res.retcode),
        }

    def close_position(
        self, ticket: int, volume: float | None = None
    ) -> dict[str, Any]:
        mt5 = self._mt5()
        rows = mt5.positions_get(ticket=ticket) or []
        if not rows:
            raise ValueError(f"MT5 position {ticket} not found")
        pos = rows[0]
        close_side = "SELL" if int(pos.type) == 0 else "BUY"
        return self.send_order(
            MT5OrderPayload(
                symbol=str(pos.symbol),
                side=close_side,
                order_type="MARKET",
                volume=float(volume if volume is not None else pos.volume),
                client_order_id=f"close_{ticket}",
            )
        )

    def cancel_all(self) -> dict[str, Any]:
        mt5 = self._mt5()
        canceled = 0
        for order in mt5.orders_get() or []:
            res = mt5.order_send(
                {"action": mt5.TRADE_ACTION_REMOVE, "order": int(order.ticket)}
            )
            if res is not None and int(res.retcode) in (mt5.TRADE_RETCODE_DONE, 10009):
                canceled += 1
        closed = 0
        for pos in mt5.positions_get() or []:
            self.close_position(int(pos.ticket))
            closed += 1
        return {"canceled_orders": canceled, "closed_positions": closed}
