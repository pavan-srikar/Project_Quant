"""Built-in vetted SMA Crossover strategy supporting both on_bar and vectorized modes."""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Any

import polars as pl

from quant_sdk.context import BarContext
from quant_sdk.strategy import OrderIntent, Strategy


class SmaCrossoverStrategy(Strategy):
    """Causal dual-mode SMA crossover strategy (Spot long-only).

    Signals on bar t when fast_sma crosses above/below slow_sma relative to bar t-1.
    """

    def __init__(self, params: Mapping[str, Any] | None = None) -> None:
        cfg = dict(params or {})
        self.fast = int(cfg.get("fast", 10))
        self.slow = int(cfg.get("slow", 20))
        self.pct_cash = Decimal(str(cfg.get("pct_cash", "1.0")))
        if self.fast < 1 or self.slow <= self.fast:
            raise ValueError(f"Require 1 <= fast < slow, got fast={self.fast}, slow={self.slow}")
        if self.slow + 1 > self.lookback_window:
            raise ValueError(f"slow + 1 ({self.slow + 1}) exceeds lookback_window")

    def on_bar(self, ctx: BarContext) -> OrderIntent | None:
        bars = ctx.history.window(self.slow + 1)
        if len(bars) < self.slow + 1:
            return None

        closes = [b.close for b in bars]
        fast_now = sum(closes[-self.fast :]) / self.fast
        slow_now = sum(closes[-self.slow :]) / self.slow
        fast_prev = sum(closes[-(self.fast + 1) : -1]) / self.fast
        slow_prev = sum(closes[-(self.slow + 1) : -1]) / self.slow

        if ctx.position is None and fast_prev <= slow_prev and fast_now > slow_now:
            return OrderIntent(side="BUY", pct_cash=self.pct_cash)
        if ctx.position is not None and fast_prev >= slow_prev and fast_now < slow_now:
            return OrderIntent(side="SELL", pct_position=Decimal("1"))
        return None


def generate_signals(df: pl.DataFrame, params: Mapping[str, Any] | None = None) -> pl.DataFrame:
    """Vectorized SMA crossover signal generator strictly matching SmaCrossoverStrategy.on_bar."""
    cfg = dict(params or {})
    fast = int(cfg.get("fast", 10))
    slow = int(cfg.get("slow", 20))
    if fast < 1 or slow <= fast:
        raise ValueError(f"Require 1 <= fast < slow, got fast={fast}, slow={slow}")

    if df.is_empty():
        return pl.DataFrame(schema={"ts": pl.Datetime("ms", "UTC"), "signal": pl.Int8()})

    enriched = (
        df.sort("ts")
        .with_columns(
            pl.col("close").rolling_mean(window_size=fast, min_samples=fast).alias("_fast_now"),
            pl.col("close").rolling_mean(window_size=slow, min_samples=slow).alias("_slow_now"),
        )
        .with_columns(
            pl.col("_fast_now").shift(1).alias("_fast_prev"),
            pl.col("_slow_now").shift(1).alias("_slow_prev"),
        )
    )

    cross_up = (
        pl.col("_fast_prev").is_not_null()
        & pl.col("_slow_prev").is_not_null()
        & (pl.col("_fast_prev") <= pl.col("_slow_prev"))
        & (pl.col("_fast_now") > pl.col("_slow_now"))
    )
    cross_down = (
        pl.col("_fast_prev").is_not_null()
        & pl.col("_slow_prev").is_not_null()
        & (pl.col("_fast_prev") >= pl.col("_slow_prev"))
        & (pl.col("_fast_now") < pl.col("_slow_now"))
    )

    return enriched.select(
        pl.col("ts"),
        pl.when(cross_up)
        .then(pl.lit(1, dtype=pl.Int8))
        .when(cross_down)
        .then(pl.lit(-1, dtype=pl.Int8))
        .otherwise(pl.lit(0, dtype=pl.Int8))
        .alias("signal"),
    )
