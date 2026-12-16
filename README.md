# Project_Quant

An open-source TradingView alternative with a quant-grade backtest engine and algo trading engine. This is some advance quant shit with all the tools quants and hedge funds use (Monte Carlo simulations, Efficient Frontier, strategy testing, and automated trade execution for strategies you code and lota other stuff) into one place.

> made by pavan_srikar.

## How to Run

### Recommended (Full Stack: Postgres 16 + Alembic + Fenced Worker + FastAPI + Vite)
```bash
./run_project_Quant.sh
```
Open `http://localhost:5173` in your browser (requires Node.js 18+, Python 3.12 + `uv`, and Docker).

### Frontend Only (Custom API Server)
```bash
npm install && npm run dev
```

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

- [x] **TradingView Terminal (Phases 1–7)** — Candlesticks, footprints, liquidation heatmaps, drawing tools, built-in & Pine Script indicators, Postgres-synced watchlists, and Binance Spot + USDⓈ-M Perp search/data.
- [x] **Backtest & Research Engine (Phases 1–7)** — Binance Vision Parquet lake, Polars resampler, pure `Decimal` `FillCore`, causal `quant_sdk`, Monte Carlo (`numba`), mixed-calendar Efficient Frontier (`duckdb` + `scipy` across Crypto/Equities/Forex), corporate actions, and AST-sandboxed Python Strategy Editor.
- [x] **Execution, Futures, MT5 & Risk Infrastructure (Phases 3–7)** — Postgres-persisted `PaperBroker`, USDⓈ-M Futures simulator (8h funding & mark-price margin), Fernet-encrypted credentials, Pre-Trade Risk Guard, Live Binance adapter, authenticated Windows `mt5_bridge/` (`BrokerAdapter`), and Alpaca `IEX`/`SIP` policy verification.

## Docs

Technical docs for each subsystem live in [`docs/`](./docs/) and the phased architecture upgrade logs live in [`docs/architecture-upgrade/`](./docs/architecture-upgrade/).

## Testing

```bash
npm run verify      # typecheck -> lint -> vitest -> build
npm run verify:all  # verify + Python ruff, mypy & pytest
npm run test:e2e    # headless Playwright smoke (one-time: npx playwright install chromium)
npm run test:e2e:api # full-stack Playwright vs Postgres + Worker + FastAPI + Vite
node scripts/scope_check.mjs
```

Rules, scoped test matrix, and the definition of done: [`docs/testing/TESTING.md`](./docs/testing/TESTING.md). Ownership map: [`docs/testing/FEATURE_MAP.md`](./docs/testing/FEATURE_MAP.md).
