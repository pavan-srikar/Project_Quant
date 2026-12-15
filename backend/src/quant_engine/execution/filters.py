"""Exchange filter rounding and fee-aware max affordable quantity helpers (Decimal-only)."""

from __future__ import annotations

from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_FLOOR, ROUND_HALF_UP, Decimal

from quant_engine.execution.types import InstrumentSpec, OrderSide

BPS_DENOMINATOR = Decimal("10000")


def quantize_step_down(qty: Decimal, step_size: Decimal) -> Decimal:
    """Round quantity down to an integer multiple of step_size."""
    if qty <= Decimal("0") or step_size <= Decimal("0"):
        return Decimal("0")
    steps = (qty / step_size).to_integral_value(rounding=ROUND_DOWN)
    return (steps * step_size).quantize(step_size, rounding=ROUND_DOWN)


def quantize_fill_price(raw_price: Decimal, side: OrderSide, instrument: InstrumentSpec) -> Decimal:
    """Apply adverse taker slippage and quantize to instrument tick_size."""
    slip_frac = instrument.slippage_bps / BPS_DENOMINATOR
    if side == "BUY":
        slipped = raw_price * (Decimal("1") + slip_frac)
        ticks = (slipped / instrument.tick_size).to_integral_value(rounding=ROUND_CEILING)
    else:
        slipped = raw_price * (Decimal("1") - slip_frac)
        ticks = (slipped / instrument.tick_size).to_integral_value(rounding=ROUND_FLOOR)
    return (ticks * instrument.tick_size).quantize(instrument.tick_size)


def quantize_quote(amount: Decimal, quote_precision: Decimal) -> Decimal:
    """Quantize a quote USDT amount to instrument quote_precision."""
    return amount.quantize(quote_precision, rounding=ROUND_HALF_UP)


def max_affordable_qty(
    cash: Decimal,
    fill_price: Decimal,
    instrument: InstrumentSpec,
    *,
    pct_cash: Decimal = Decimal("1"),
) -> Decimal:
    """Compute maximum step_size-rounded BUY qty affordable including taker fee."""
    if cash <= Decimal("0") or fill_price <= Decimal("0") or pct_cash <= Decimal("0"):
        return Decimal("0")
    if pct_cash > Decimal("1"):
        raise ValueError(f"pct_cash must be <= 1, got {pct_cash}")
    budget = cash * pct_cash
    fee_rate = instrument.taker_fee_bps / BPS_DENOMINATOR
    raw_qty = budget / (fill_price * (Decimal("1") + fee_rate))
    qty = quantize_step_down(raw_qty, instrument.step_size)
    while qty > Decimal("0"):
        notional = quantize_quote(fill_price * qty, instrument.quote_precision)
        fee = quantize_quote(notional * fee_rate, instrument.quote_precision)
        if notional + fee <= cash:
            break
        qty = quantize_step_down(qty - instrument.step_size, instrument.step_size)
    return qty
