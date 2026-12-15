"""Immutable BarContext and bounded History accessor for Strategy.on_bar(ctx)."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from types import MappingProxyType
from typing import Any

import polars as pl


@dataclass(frozen=True)
class Bar:
    """Immutable closed OHLCV bar."""

    ts: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float
    quote_volume: float = 0.0
    trade_count: int = 0


@dataclass(frozen=True)
class PositionSnapshot:
    """Read-only snapshot of an open position visible to Strategy.on_bar(ctx)."""

    venue_symbol: str
    qty: Decimal
    avg_entry: Decimal
    sl_price: Decimal | None = None
    tp_price: Decimal | None = None


class History:
    """Bounded lookback window over closed bars (<= t) preventing lookahead and buffer leaks."""

    def __init__(self, lookback_window: int = 2048) -> None:
        if lookback_window < 1:
            raise ValueError(f"lookback_window must be >= 1, got {lookback_window}")
        self._lookback_window = lookback_window
        self._buf: deque[Bar] = deque(maxlen=lookback_window)

    @property
    def lookback_window(self) -> int:
        return self._lookback_window

    def _append(self, bar: Bar) -> None:
        """Internal engine hook to push the newly closed bar t."""
        self._buf.append(bar)

    def __len__(self) -> int:
        return len(self._buf)

    def __getitem__(self, index: int) -> Bar:
        if not isinstance(index, int):
            raise TypeError("History supports scalar integer indexing only; use history.window(n)")
        return self._buf[index]

    def window(self, n: int) -> list[Bar]:
        """Return a fresh list copy of up to the most recent n closed bars (chronological)."""
        if n < 1:
            raise ValueError(f"window(n) requires n >= 1, got {n}")
        if n > self._lookback_window:
            raise ValueError(
                f"Requested window({n}) exceeds lookback_window={self._lookback_window}; "
                "use vectorized generate_signals(df) for lookbacks > lookback_window"
            )
        items = list(self._buf)
        return items[-n:] if len(items) > n else items

    def window_df(self, n: int) -> pl.DataFrame:
        """Return a fresh Polars DataFrame copy of up to the most recent n closed bars."""
        bars = self.window(n)
        return pl.DataFrame(
            {
                "ts": [b.ts for b in bars],
                "open": [b.open for b in bars],
                "high": [b.high for b in bars],
                "low": [b.low for b in bars],
                "close": [b.close for b in bars],
                "volume": [b.volume for b in bars],
                "quote_volume": [b.quote_volume for b in bars],
                "trade_count": [b.trade_count for b in bars],
            }
        ).with_columns(pl.col("ts").cast(pl.Datetime("ms", "UTC")))


@dataclass(frozen=True)
class BarContext:
    """Immutable per-bar context passed to Strategy.on_bar(ctx)."""

    bar: Bar
    history: History
    position: PositionSnapshot | None
    cash: Decimal
    equity: Decimal
    params: Mapping[str, Any]
    bar_index: int

    def __post_init__(self) -> None:
        if not isinstance(self.params, MappingProxyType):
            object.__setattr__(self, "params", MappingProxyType(dict(self.params)))
