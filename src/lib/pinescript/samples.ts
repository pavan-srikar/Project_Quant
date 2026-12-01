import {
  MACD_FORECAST_CODE,
  LIQUIDITY_SWEEPS_CODE,
  LIQUIDITY_SWINGS_CODE,
  ALPHA_TREND_CODE,
} from "./preloaded";

export interface PineSample {
  name: string;
  description: string;
  code: string;
}

export const PINE_SAMPLES: PineSample[] = [
  {
    name: "MACD Based Price Forecasting [LuxAlgo]",
    description: "Forecasts future price trajectories using MACD regime shifts and historical percentiles",
    code: MACD_FORECAST_CODE,
  },
  {
    name: "Liquidity Sweeps [LuxAlgo]",
    description: "Detects swing highs and lows and identifies liquidity sweeps and breakout retests",
    code: LIQUIDITY_SWEEPS_CODE,
  },
  {
    name: "Liquidity Swings [LuxAlgo]",
    description: "Institutional liquidity swing zones with order count, volume delta labels, and level lines",
    code: LIQUIDITY_SWINGS_CODE,
  },
  {
    name: "AlphaTrend",
    description: "ATR and MFI/RSI-based trend following overlay with trailing stops and BUY/SELL signals",
    code: ALPHA_TREND_CODE,
  },
  {
    name: "Supertrend",
    description: "ATR-based dynamic trend-following overlay that flips with volatility",
    code: `//@version=5
indicator("Supertrend", overlay=true)

factor = input.float(3.0, "Factor", minval=0.5, step=0.5)
atrLen = input.int(10, "ATR Length", minval=1)
[st, dir] = ta.supertrend(factor, atrLen)

plot(st, "Supertrend", color=dir < 0 ? color.new(#26a69a, 0) : color.new(#ef5350, 0), linewidth=2)`,
  },
  {
    name: "EMA Cross 9 / 21",
    description: "Fast (9) and slow (21) Exponential Moving Averages for momentum crossovers",
    code: `//@version=5
indicator("EMA Cross 9 / 21", overlay=true)

fastLen = input.int(9, "Fast EMA", minval=1)
slowLen = input.int(21, "Slow EMA", minval=1)

plot(ta.ema(close, fastLen), "Fast EMA", color=color.new(#26a69a, 0), linewidth=2)
plot(ta.ema(close, slowLen), "Slow EMA", color=color.new(#ef5350, 0), linewidth=2)`,
  },
  {
    name: "Moving Average Ribbon",
    description: "Multi-period EMA ribbon (20 / 50 / 100 / 200) for trend structure",
    code: `//@version=5
indicator("MA Ribbon", overlay=true)

plot(ta.ema(close, 20), "EMA 20", color=color.new(#2962ff, 0), linewidth=1)
plot(ta.ema(close, 50), "EMA 50", color=color.new(#f59e0b, 0), linewidth=1)
plot(ta.ema(close, 100), "EMA 100", color=color.new(#ab47bc, 0), linewidth=1)
plot(ta.ema(close, 200), "EMA 200", color=color.new(#26a69a, 0), linewidth=2)`,
  },
  {
    name: "Donchian Channels",
    description: "Highest high, lowest low, and midline breakout channel",
    code: `//@version=5
indicator("Donchian Channels", overlay=true)

len = input.int(20, "Length", minval=2)
up = ta.highest(high, len)
lo = ta.lowest(low, len)

pUp = plot(up, "Upper", color=color.new(#26a69a, 0), linewidth=1)
plot((up + lo) / 2, "Basis", color=color.new(#787b86, 0), linewidth=1)
pLo = plot(lo, "Lower", color=color.new(#ef5350, 0), linewidth=1)
fill(pUp, pLo, color=color.new(#2962ff, 90))`,
  },
  {
    name: "Keltner Channels",
    description: "EMA basis with ATR volatility envelope",
    code: `//@version=5
indicator("Keltner Channels", overlay=true)

len = input.int(20, "EMA Length", minval=2)
mult = input.float(2.0, "ATR Multiplier", minval=0.5, step=0.1)
basis = ta.ema(close, len)
rng = ta.atr(10)

pUp = plot(basis + mult * rng, "Upper", color=color.new(#2962ff, 0))
plot(basis, "Basis", color=color.new(#787b86, 0))
pLo = plot(basis - mult * rng, "Lower", color=color.new(#2962ff, 0))
fill(pUp, pLo, color=color.new(#2962ff, 92))`,
  },
  {
    name: "ADX / DMI",
    description: "Trend strength (ADX) with directional movement indicators (+DI / -DI)",
    code: `//@version=5
indicator("ADX / DMI", overlay=false)

len = input.int(14, "DI / ADX Length", minval=2)
[dip, dim, adx] = ta.dmi(len, len)

plot(adx, "ADX", color=color.new(#f59e0b, 0), linewidth=2)
plot(dip, "+DI", color=color.new(#26a69a, 0), linewidth=1)
plot(dim, "-DI", color=color.new(#ef5350, 0), linewidth=1)
hline(25, "Trend Threshold", color=color.gray)`,
  },
  {
    name: "Stochastic RSI",
    description: "Fast momentum oscillator applying Stochastic to RSI",
    code: `//@version=5
indicator("Stochastic RSI", overlay=false)

rsiLen = input.int(14, "RSI Length", minval=2)
stochLen = input.int(14, "Stoch Length", minval=2)
r = ta.rsi(close, rsiLen)
k = ta.sma(ta.stoch(r, r, r, stochLen), 3)
d = ta.sma(k, 3)

plot(k, "%K", color=color.new(#2962ff, 0), linewidth=2)
plot(d, "%D", color=color.new(#ff6d00, 0), linewidth=1)
hline(80, "Overbought", color=color.red)
hline(20, "Oversold", color=color.green)`,
  },
  {
    name: "On-Balance Volume (OBV)",
    description: "Cumulative volume flow weighted by price direction",
    code: `//@version=5
indicator("On-Balance Volume", overlay=false)

obv = ta.cum(math.sign(ta.change(close)) * volume)
plot(obv, "OBV", color=color.new(#26c6da, 0), linewidth=2)`,
  },
  {
    name: "Dual SMA Crossover",
    description: "Trend-following overlay plotting fast (9) and slow (21) Simple Moving Averages",
    code: `//@version=5
indicator("Dual SMA Crossover", overlay=true)

fastLength = input.int(9, "Fast SMA Length")
slowLength = input.int(21, "Slow SMA Length")

fastSMA = ta.sma(close, fastLength)
slowSMA = ta.sma(close, slowLength)

plot(fastSMA, "Fast SMA", color.yellow, 2)
plot(slowSMA, "Slow SMA", color.blue, 2)`,
  },
  {
    name: "Custom RSI with Levels",
    description: "Sub-chart oscillator with custom length and overbought/oversold levels",
    code: `//@version=5
indicator("Custom RSI", overlay=false)

len = input.int(14, "RSI Length")
rsiVal = ta.rsi(close, len)

plot(rsiVal, "RSI", color.purple, 2)
hline(70, "Overbought", color.red)
hline(30, "Oversold", color.green)
hline(50, "Midline", color.gray)`,
  },
  {
    name: "ATR Trailing Bands",
    description: "Volatility envelope around close price based on Average True Range",
    code: `//@version=5
indicator("ATR Trailing Bands", overlay=true)

period = input.int(14, "ATR Period")
multiplier = input.float(2.0, "Multiplier")

atrVal = ta.atr(period)
upper = close + atrVal * multiplier
lower = close - atrVal * multiplier

plot(upper, "Upper Band", color.red, 1)
plot(lower, "Lower Band", color.green, 1)`,
  },
  {
    name: "MACD Momentum",
    description: "Classic MACD indicator with fast, slow, and signal line calculation",
    code: `//@version=5
indicator("MACD Momentum", overlay=false)

fast = input.int(12, "Fast EMA")
slow = input.int(26, "Slow EMA")

macdLine = ta.ema(close, fast) - ta.ema(close, slow)
signalLine = ta.ema(macdLine, 9)

plot(macdLine, "MACD", color.blue, 2)
plot(signalLine, "Signal", color.orange, 1)
hline(0, "Zero Line", color.gray)`,
  },
];
