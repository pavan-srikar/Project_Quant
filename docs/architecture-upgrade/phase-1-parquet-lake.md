# Phase 1 — Python 3.12 Workspace, Partitioned Parquet Lake & Verify Gate

> **Branch:** `architecture_upgrade_67`  
> **Status:** Complete  
> **Plan Reference:** [upgrade-plan.md](./upgrade-plan.md) §4 Phase 1

---

## 1. What Was Built & Files Changed

- **Workspace & Tooling**
  - [.gitignore](../../.gitignore): added `data/`, `backend/.venv/`, `backend/.pytest_cache/`, `backend/.mypy_cache/`, `backend/.ruff_cache/`, `**/__pycache__/`, `*.pyc`.
  - [package.json](../../package.json): added `"verify:all"` combining `npm run verify` with `ruff check`, `ruff format --check`, `mypy`, and `pytest`.
  - [backend/pyproject.toml](../../backend/pyproject.toml) & `backend/uv.lock`: pinned Python `>=3.12,<3.13` (`backend/.venv` via `uv venv --python 3.12`) with `polars`, `numpy`, `pydantic`, `httpx`, `pytest`, `hypothesis`, `ruff`, `mypy` (`duckdb`, `numba`, `scipy` deferred to Phase 5) and registered the `quant` CLI entrypoint (`quant_engine.cli:main`).
- **Parquet Lake, Ingestion, Cleaning & Resampling (`backend/src/quant_engine/`)**
  - [__init__.py](../../backend/src/quant_engine/__init__.py): package root (`ENGINE_VERSION = "0.1.0"`).
  - [data/contracts.py](../../backend/src/quant_engine/data/contracts.py): canonical candle schema (`ts`, `open`, `high`, `low`, `close`, `volume`, `quote_volume`, `trade_count`), `TIMEFRAMES` tuple, ms/µs/sec normalization (`normalize_epoch_ms`), `validate_venue_symbol` (rejecting app aliases like `BTCUSD` in favor of `BTCUSDT`), `count_missing_1m_gaps`, and raw/cleaned partition path helpers.
  - [data/manifests.py](../../backend/src/quant_engine/data/manifests.py): atomic JSON persistence for `data/manifests/data_manifest.json` (`DataManifestEntry`) and survivorship-aware `data/manifests/universe_snapshots.json` (`UniverseSnapshot`), plus deterministic `compute_manifest_hash`.
  - [data/binance_vision.py](../../backend/src/quant_engine/data/binance_vision.py): Binance Vision Spot monthly `1m` ZIP downloader (`GET` + `.CHECKSUM` SHA-256 verification; never `HEAD`), ms/µs CSV parsing, gap counting, and atomic Parquet writes (`temp` + `fsync` + `os.replace`) to `data/candles/binance_spot/{venue_symbol}/1m/YYYY-MM.parquet`.
  - [data/binance_rest.py](../../backend/src/quant_engine/data/binance_rest.py): paginated Binance Spot `/api/v3/klines` REST tail fetcher (`closed_only=True` default) for current-month bars.
  - [data/cleaner.py](../../backend/src/quant_engine/data/cleaner.py): deterministic, strictly causal `clean_spikes()` (`rolling_median(...).shift(1)`) and `ensure_cleaned_month()` cache under `data/cleaned/{cleaner_version}/{venue}/{venue_symbol}/1m/YYYY-MM.parquet` invalidated via `.parquet.sha256` sidecars.
  - [data/resampler.py](../../backend/src/quant_engine/data/resampler.py): `merge_archive_and_tail()` (archive wins on exact month-boundary overlap) and `resample_candles()` via Polars `group_by_dynamic(..., closed="left", label="left", start_by="monday" for "1w")`.
  - [data/reader.py](../../backend/src/quant_engine/data/reader.py): `scan_monthly_parquets()` and `load_candles()` combining multi-month `pl.scan_parquet`, tail merge, and resampling.
  - [data/__init__.py](../../backend/src/quant_engine/data/__init__.py): public barrel exports.
  - [cli.py](../../backend/src/quant_engine/cli.py): `quant download` and `quant query` CLI commands.
- **Offline Tests (`backend/tests/`)**
  - [test_binance_vision.py](../../backend/tests/test_binance_vision.py): symbol validation, ms/µs normalization, ZIP parse, gap detection, no-`HEAD` & checksum-mismatch rejection, atomic Parquet + manifests/snapshots, REST closed-bar filtering.
  - [test_cleaner_and_resampler.py](../../backend/tests/test_cleaner_and_resampler.py): spike cleaner determinism/causality, `cleaner_version` cache hit & invalidation, `1w` Monday `00:00 UTC` boundary, multi-month scan & month-boundary tail deduplication.
  - [test_cli_and_properties.py](../../backend/tests/test_cli_and_properties.py): paginated REST tail mock, CLI `query --json`, Hypothesis roundtrip & OHLCV resampling invariants.
- **Documentation Sync**
  - [docs/DATA_LAYER.md](../DATA_LAYER.md): added §8 documenting the Python Parquet lake, cleaner, and resampler.
  - [docs/ARCHITECTURE.md](../ARCHITECTURE.md): updated §1 routing row for Architecture Upgrade Plan paths.

---

## 2. Contracts & Schemas Added

- **Raw Parquet partition path:** `data/candles/binance_spot/{venue_symbol}/1m/YYYY-MM.parquet`
- **Cleaned cache path:** `data/cleaned/{cleaner_version}/binance_spot/{venue_symbol}/1m/YYYY-MM.parquet` (+ `.parquet.sha256` sidecar)
- **Canonical Parquet schema (`CANDLE_SCHEMA`):**
  - `ts: Datetime("ms", "UTC")`, `open: Float64`, `high: Float64`, `low: Float64`, `close: Float64`, `volume: Float64`, `quote_volume: Float64`, `trade_count: Int64`
- **JSON manifests (`data/manifests/`):**
  - `data_manifest.json`: `entries["{venue}:{venue_symbol}:{interval}:{month}"] -> { venue, venue_symbol, interval, month, sha256, first_bar_ts, last_bar_ts, bar_count, gap_count, status }`
  - `universe_snapshots.json`: `snapshots["{month}:{venue}"] -> { month, venue, venue_symbols }`

---

## 3. Verification Gate Outputs

### `npm run verify:all` (exit `0`)
- `npm run typecheck`: `tsc --noEmit` → 0 errors.
- `npm run lint`: `eslint src/` → 0 errors (pre-existing warnings only).
- `npm test`: `Test Files  28 passed (28)`, `Tests  253 passed (253)`.
- `npm run build`: clean Vite build.
- `uv run --project backend ruff check backend`: `All checks passed!`
- `uv run --project backend ruff format --check backend`: `31 files already formatted` (across Phase 1 + Phase 2 backend files after `.gitignore` `/data/` fix).
- `uv run --project backend mypy backend/src backend/tests`: `Success: no issues found in 31 source files`
- `uv run --project backend pytest backend/tests`: `30 passed` (offline Phase 1 + Phase 2 suite).

### Live CLI Proof (exit `0`)
- `uv run --project backend quant download --symbol BTCUSDT --start 2025-01 --end 2025-03 --clean`:
  - `binance_spot:BTCUSDT 2025-01 -> 44640 bars (gaps=0, sha256=8d028b2f91aa)`
  - `binance_spot:BTCUSDT 2025-02 -> 40320 bars (gaps=0, sha256=26b379507298)`
  - `binance_spot:BTCUSDT 2025-03 -> 44640 bars (gaps=0, sha256=e333601b6c72)`
- `uv run --project backend quant query --symbol BTCUSDT --interval 1h --limit 5`: `symbol=BTCUSDT interval=1h bars=2160`
- `uv run --project backend quant query --symbol BTCUSDT --interval 1w --limit 5`: `symbol=BTCUSDT interval=1w bars=14` (Monday `00:00 UTC` buckets: `2025-03-03`, `2025-03-10`, `2025-03-17`, `2025-03-24`, `2025-03-31`).

### `node scripts/scope_check.mjs` (exit `0`)
- Subsystems touched (3): `Docs`, `Tests & tooling`, `Backend Engine & SDK`
- Shared / cross-subsystem files: none
- Verdict: `Leaf code change. Scoped tests only (see docs/testing/TESTING.md).`

---

## 4. Open Caveats / Deferred to Phase 2+

- Phase 1 shipped `quant_engine.data` + `quant` CLI (`download`, `query`); `quant_sdk` (`Strategy.on_bar`, `History`, `generate_signals`) and `FillCore` are deferred to **Phase 2**.
- Postgres import of `data_manifest.json` and `universe_snapshots.json` is deferred to **Phase 3**.
- `duckdb`, `numba`, and `scipy` remain deferred to **Phase 5**.
