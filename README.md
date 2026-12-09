# Project_Quant

An open-source TradingView alternative with a quant-grade backtest engine and algo trading engine. This is some advance quant shit with all the tools quants and hedge funds use (Monte Carlo simulations, Efficient Frontier, strategy testing, and automated trade execution for strategies you code and lota other stuff) into one place.

> made by pavan_srikar.

## How to Run

```bash
npm install && npm run dev
```

Open `http://localhost:5173` in your browser (requires Node.js 18+).

## ScreenShots

### Basic charting
![Basic chart](./assets/screenshots/basic%20charting.gif)

### Coins and watchlists
![coins and watchlists](./assets/screenshots/coins%20and%20watch%20lists.gif)

### Order Flow and Liquidity
![order flow and liquidity](./assets/screenshots/orderflow%20and%20liquidity.gif)

### Paper trading/ trading engine/ MT5 integration soon
![paper trading](./assets/screenshots/paper%20trading%20work%20in%20progress.gif)

## Progress Tracker

- [~] **TradingView Alternative (Charts & UI)** — Halfway there: candlesticks, footprints, liquidation heatmaps, drawing tools, built-in indicators, watchlists, and paper trading work; still fixing Pine Script bugs.
- [ ] **Backtest Engine** — Not done yet (Monte Carlo, Efficient Frontier, and multi-instrument strategy testing, etc).
- [ ] **Algo Trade Execution Engine** — Not done yet (live automated execution based on strategies you code).

## Docs

Technical docs for each part of the codebase live in [`docs/`](./docs/).

## Testing

```bash
npm run verify     # typecheck -> lint -> vitest -> build
npm run test:e2e   # headless Playwright smoke (one-time: npx playwright install chromium)
node scripts/scope_check.mjs
```

Rules, scoped test matrix, and the definition of done: [`docs/testing/TESTING.md`](./docs/testing/TESTING.md). Ownership map: [`docs/testing/FEATURE_MAP.md`](./docs/testing/FEATURE_MAP.md).
