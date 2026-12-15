# Paper Trading, Orders & Execution Engine

This document details the in-browser paper trading engine, order entry panel, risk management calculations, and trading dialogs in Project Quant.

---

## 1. Directory Structure

```
src/
├── services/demo/engine.ts          # Barrel re-export for in-memory matching engine
├── services/demo/engine/            # In-memory paper trading matching engine (<200 lines each)
│   ├── state.ts                     # In-memory storage for accounts, orders, positions, trades
│   ├── orders.ts                    # Immediate-fill order creation, modify, cancel & stop marking
│   ├── positions.ts                 # Position mark-to-market PnL, partial closes & margin scaling
│   └── accounting.ts                # Notional value, PnL, margin used, and equity recalculation
├── pages/trading/order-panel/       # Right sidebar order entry panel (<300 lines each)
│   ├── OrderPanel.tsx               # Primary order entry coordinator
│   ├── OrderPanelHeader.tsx         # Order header, symbol label, sound mute & 1-Click toggle
│   ├── OrderSideSelector.tsx        # Buy (Long) / Sell (Short) & Market/Limit/Stop tabs
│   ├── OrderQuantityInput.tsx       # Size input with ±0.01 steppers and quick lot presets
│   ├── OrderRiskAnalysis.tsx        # Real-time required margin, commission estimate & TP/SL summary
│   └── types.ts                     # Order form state models and validation types
├── components/trading-dialogs/      # Confirmation, modification & journal dialogs
│   ├── OrderConfirmDialog.tsx       # Safety confirmation modal before non-1-Click order submission
│   ├── OrderModifyDialog.tsx        # Edits price/stopPrice, quantity & TP/SL on working orders
│   ├── PositionModifyDialog.tsx     # Re-export barrel for position-modify/PositionModifyDialog
│   ├── TradeJournalPanel.tsx        # Re-export barrel for journal/TradeJournalPanel
│   ├── position-modify/             # Position TP/SL and partial close tabs
│   │   ├── PositionModifyDialog.tsx # Modal coordinator
│   │   ├── ModifyTpSlTab.tsx        # Price input & breakeven shortcut for TP and SL
│   │   ├── PartialCloseTab.tsx      # Partial quantity close (25/50/75/100%) with PnL preview
│   │   └── types.ts                 # Form data contracts
│   └── journal/                     # Trade journal log subsystem
│       ├── TradeJournalPanel.tsx    # Journal entries container
│       ├── JournalCard.tsx          # Render card showing trade tags, notes, and metrics
│       ├── JournalEntryForm.tsx     # Add/edit entry form
│       └── types.ts                 # Journal data contracts
├── pages/trading-page/
│   └── useTradingActions.ts         # Hook bridging UI actions to engine API & dialogs
└── services/demo/bus.ts             # Pub/Sub event bus decoupling engine from UI
```

---

## 2. Order Execution & Tick Marking (`orders.ts`)

The local demo engine executes client-side via `src/services/demo/engine.ts`:

1. **Order Placement (`placeOrder`)**:
   - Uses `input.price ?? input.stopPrice ?? getLastPrice(input.symbol)`.
   - Records a filled `Order` (`OrderPlaced` + `OrderFilled` events), opens a `Position`, and recomputes account equity.
2. **Modify & Cancel (`modifyOrder` / `cancelOrder`)**:
   - Updates `price`, `stopPrice`, `quantity`, `takeProfit`, or `stopLoss` on stored orders and publishes `OrderUpdated`.
   - Removes an order by ID and publishes `OrderCanceled`. Returns `{ success: false }` and emits nothing when the ID is unknown.
3. **Tick Marking (`mark`)**:
   - Updates `lastPrice` for the symbol, evaluates `takeProfit` / `stopLoss` thresholds (`checkStops`) to auto-close hit positions, updates remaining positions' `unrealizedPnl`, and emits `PositionUpdated` + `EquityUpdated`.

---

## 3. Position Lifecycle & Margin Accounting (`positions.ts` & `accounting.ts`)

### A. Position State
Each open position tracks:
- `id`: Unique identifier.
- `symbolName`: Trading pair (e.g., `"BTCUSD"`).
- `side`: `"LONG"` or `"SHORT"`.
- `quantity`: Position size.
- `entryPrice` / `currentPrice`: Execution and marked prices.
- `contractSize`: Instrument contract multiplier (defaults to `1`).
- `margin`: Initial margin (`notional(symbol, qty, price) / DEFAULT_LEVERAGE`, scaled proportionally when partially closed).
- `takeProfit` & `stopLoss`: Optional bracket prices.
- `unrealizedPnl`: Current mark-to-market return.

### B. Accounting Formulas (`accounting.ts`)
- **Initial Margin**:
  $$\text{Initial Margin} = \frac{\text{Price} \times \text{Quantity} \times \text{Contract Size}}{\text{DEFAULT\_LEVERAGE (100)}}$$
- **Unrealized PnL**:
  $$\text{Long PnL} = (\text{Mark Price} - \text{Entry Price}) \times \text{Quantity} \times \text{Contract Size}$$
  $$\text{Short PnL} = (\text{Entry Price} - \text{Mark Price}) \times \text{Quantity} \times \text{Contract Size}$$
- **Equity & Free Margin**:
  $$\text{Equity} = \text{Balance} + \sum \text{Unrealized PnL}, \quad \text{Free Margin} = \text{Equity} - \sum \text{Position Margin}$$

---

## 4. Order Entry & Risk Analysis (`src/pages/trading/order-panel/`)

1. **Lot Controls (`OrderQuantityInput.tsx`)**:
   - Provides `-`/`+` `0.01` steppers (safe against empty/non-numeric inputs) and fixed lot presets (`0.01`, `0.05`, `0.1`, `0.5`, `1.0`).
2. **Risk Analysis (`OrderRiskAnalysis.tsx`)**:
   - Displays required margin estimate and flat commission (`symbolInfo.commission * qty`).

---

## 5. Trading Dialogs & Position Management (`src/components/trading-dialogs/`)

- **Order Confirmation (`OrderConfirmDialog.tsx`)**: Shown before submission unless One-Click Market mode is active (`!(oneClick && orderType === "MARKET")`).
- **Order Modification (`OrderModifyDialog.tsx`)**: Updates limit `price` (or `stopPrice` on `"STOP"` orders), quantity, and TP/SL brackets (validating positive numeric values) while keyed on `order?.id` so incoming ticks don't reset edits.
- **Position Modification (`PositionModifyDialog.tsx`)**:
  - `ModifyTpSlTab`: Updates or clears TP/SL prices with breakeven shortcut, preserving edits across live price ticks (`[position?.id]`).
  - `PartialCloseTab`: 25%, 50%, 75%, and 100% partial-close quick buttons with live PnL preview.
- **Trade Journal (`journal/TradeJournalPanel.tsx`)**: Attaches notes, ratings, and lessons to closed trades.

---

## 6. Event Bus Integration (`src/services/demo/bus.ts`)

Decoupled topic publication consumed by `MarketDataBridge` (`orders`, `positions`, `account`):
- `OrderPlaced`, `OrderFilled`, `OrderUpdated`, `OrderCanceled`
- `PositionOpened`, `PositionUpdated`, `PositionClosed`
- `EquityUpdated`, `AccountFailed`, `AccountPassed`, `AccountFrozen`

---

## 7. Python `FillCore`, Backtest Engine & Causal `quant_sdk` (Phase 2)

Added in Architecture Upgrade **Phase 2** (`backend/src/quant_engine/execution/`, `backend/src/quant_engine/backtest/`, `backend/src/quant_sdk/`; frontend continues using `demoApi` until Phase 3/4):
- **Pure Event-Driven `FillCore` (`execution/fill_core.py`, `execution/filters.py`)**: `apply_execution_event(state, event, instrument) -> FillOutcome` (`spot_long_only` v1) using `Decimal` exclusively (`ROUND_DOWN` `qty` to `step_size`, adverse tick rounding to `tick_size`, `MIN_NOTIONAL` guard, `taker_fee_bps=10`, `slippage_bps=1` charged in quote `USDT`). Partial closes preserve `avg_entry` and remaining `SL`/`TP`.
- **Backtest Adapter (`backtest/engine.py`)**: Strategies evaluate on closed bar `t` and execute at `t+1` open (`bar_open`), followed by open-gap and intra-bar path-walk (`O→L→H→C` rising / `O→H→L→C` falling) with **SL-first** resolution on same-bar `SL+TP` ambiguity.
- **Metrics (`metrics.py`)**: $\sqrt{365}$ annualized Sharpe on daily UTC returns (`risk_free=0`), max drawdown, win rate, and profit factor.
- **Causal Strategy SDK (`quant_sdk/`)**: `Strategy.on_bar(ctx)` with immutable `BarContext` & bounded `History(lookback_window=2048)` (`window(n)` fresh copies), vectorized `generate_signals(df, params)`, AST tripwire (`safety.py`), causality proofs (`backtest/causality.py`), survivorship checks (`backtest/universe.py`), and `quant backtest` CLI saving artifacts under `data/backtests/{run_id}/`.
