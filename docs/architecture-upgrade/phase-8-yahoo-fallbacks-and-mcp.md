# Phase 8 — Yahoo 429 Fallbacks (FX / India) and Local MCP Server

Key-free fallbacks for the two markets Yahoo still serves as primary (forex and
Indian stocks), plus a loopback-only MCP endpoint so local AI agents (Hermes,
Antigravity) can read Project Quant data as tools.

## 1. Yahoo failover (`backend/src/api/yahoo_failover.py`)

- **Cooldown gate**: `mark_yahoo_cooldown(retry_after_sec)` parks Yahoo after a
  `RateLimitExceededError` (429 `Retry-After` / `X-RateLimit-Reset`). While a
  cooldown is active, `fetch_yahoo_bars_with_backup` / `fetch_quote_with_backup`
  skip Yahoo and go straight to the backup; a successful Yahoo call clears it.
- **Backup selection** (`_backup_bars` / `_backup_quote`):
  - Forex (`EURUSD=X`, `EURUSD`) → `quant_engine.data.sina_fx`:
    - bars: daily `NewForexService.getDayKLine` (no volume), minutes
      `NewForexService.getMinKline` (`5m/15m/30m/1h`; 1m not available;
      4h/1w resampled), Beijing-time bar-end timestamps converted to UTC.
    - quotes: `hq.sinajs.cn/list=fx_s{code}` (GBK).
  - NSE India (`RELIANCE.NS`) → `quant_engine.data.nse_india`:
    - intraday: `api/chart-databyindex` price points bucketed into 1m bars then
      resampled to `5m/15m/30m/1h/4h` (volume 0).
    - daily/weekly: `api/historical/cm/equity` (300-day request chunks).
    - quotes: `api/quote-equity`.
    - session cookie (`nseappid`) cached 10 min; a 401/403 refreshes it from the
      NSE home page and retries once.
  - NSE blocked (Akamai 403/503 on `www.nseindia.com` from the local network):
    - daily/weekly → `quant_engine.data.nse_bhavcopy`: `sec_bhavdata_full_DDMMYYYY.csv`
      from `nsearchives.nseindia.com` (`fetch_bhavcopy_bars`, last ≤30 calendar
      days, weekday loop with 404 = holiday, parsed rows cached 1 h). Intraday
      still unavailable (original 429 propagates).
    - quotes → `quant_engine.data.groww_quote`: Groww `tr_live_prices/.../latest`
      (`ltp`, `dayChangePerc`); reachable from this network unlike NSE/BSE APIs.
  - Anything else (crypto, `.BO`, indices, US stocks) has no backup — the
    original `RateLimitExceededError` propagates unchanged.
- **Wiring**:
  - `api/multi_asset_helpers.py`: `yahoo_fetch_cached` calls
    `fetch_yahoo_bars_with_backup`; `fetch_multi_asset_quotes` calls
    `fetch_quote_with_backup` per symbol (a failed symbol no longer aborts the
    whole quote batch).
  - `api/multi_asset_market.py`: `_yahoo_meta` labels backup results
    (`provider = "sina_fx" | "nse"`, `feedLabel = "Sina FX (Yahoo fallback)" |
    "NSE India (Yahoo fallback)"`) and Yahoo results keep the existing labels.
  - `quant_engine/data/yahoo_data.py`: `YahooChartResult.source` defaults to
    `"yahoo"`.
- **Tests**: `backend/tests/test_sina_fx.py`, `test_nse_india.py`,
  `test_india_extra.py`, `test_yahoo_failover.py` (offline `httpx.MockTransport`
  fixtures).
- **Live notes (verified on 2026-12-20)**: Sina FX quote/daily/weekly/15m/1h/4h
  all return data; Sina minute bars need the `fx_s{code}` symbol (e.g.
  `fx_seurusd`), day lines take `eurusd`, no 1m bars exist (`5m` minimum).
  NSE/BSE/Moneycontrol history are Akamai-403 from this network; NSE archives
  (`sec_bhavdata_full`) and Groww live quotes work.

## 2. MCP server (`backend/src/api/routes_mcp.py`, `mcp_tools.py`, `mcp_schemas.py`)

- `POST /mcp` — Streamable HTTP JSON-RPC 2.0, single message or batch, JSON
  responses (no SSE sessions); `GET /mcp` returns 405. Mounted in `api/app.py`.
- **Loopback only**: rejects non-loopback `Host` or `Origin` with 403.
- Methods: `initialize` (protocols `2025-06-18`, `2025-03-26`, `2024-11-05`),
  `ping`, `tools/list`, `tools/call`; notifications return 202; unknown method
  → `-32601`; parse errors → 400 `-32700`. Tool failures are returned as
  `isError: true` content, not JSON-RPC errors.
- **Tools (read-only)**: `list_instruments`, `get_candles`, `get_quotes`
  (non-crypto), `get_accounts`, `get_positions`, `get_orders`,
  `list_backtests`, `get_backtest`. `get_candles` reuses
  `routes_market._query_candles_payload` so every venue works the same as the
  UI route.
- **Connect**:
  - Hermes: `hermes mcp add quant --url http://127.0.0.1:8000/mcp` (or add a
    `mcp_servers` entry with `url` in `config.yaml`), then restart Hermes.
  - Antigravity: add a remote entry to `~/.gemini/antigravity/mcp_config.json`
    under `mcpServers` pointing at `http://127.0.0.1:8000/mcp`; if the build
    only supports stdio servers, use `npx -y mcp-remote
    http://127.0.0.1:8000/mcp` as the command.
- **Tests**: `backend/tests/test_mcp_routes.py` (protocol, batch, tool errors,
  loopback guard).
