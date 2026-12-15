#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

WORKER_PID=""
API_PID=""

cleanup() {
  local code=$?
  echo ""
  echo "[Project_Quant] Shutting down services..."
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
    wait "$API_PID" 2>/dev/null || true
  fi
  if [[ -n "$WORKER_PID" ]] && kill -0 "$WORKER_PID" 2>/dev/null; then
    kill "$WORKER_PID" 2>/dev/null || true
    wait "$WORKER_PID" 2>/dev/null || true
  fi
  exit "$code"
}
trap cleanup EXIT INT TERM

echo "[1/5] Starting Postgres 16 (127.0.0.1:5433)..."
docker compose -f "$ROOT_DIR/database/docker-compose.yml" up -d

for _ in $(seq 1 30); do
  if docker exec project_quant_postgres pg_isready -U quant -d project_quant >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

echo "[2/5] Running Alembic database migrations..."
uv run --project "$ROOT_DIR/backend" alembic -c "$ROOT_DIR/database/alembic.ini" upgrade head

if [[ "${1:-}" == "--download-eth" ]]; then
  echo "[Optional] Downloading ETHUSDT (2025-01..2025-03) Parquet history for multi-asset frontier..."
  uv run --project "$ROOT_DIR/backend" quant download --symbol ETHUSDT --start 2025-01 --end 2025-03 --clean
fi

echo "[3/5] Starting fenced worker supervisor..."
uv run --project "$ROOT_DIR/backend" python -m worker.supervisor &
WORKER_PID=$!

echo "[4/5] Starting FastAPI backend on http://127.0.0.1:8000 (live WS enabled)..."
QUANT_UPSTREAM_WS="${QUANT_UPSTREAM_WS:-1}" \
  uv run --project "$ROOT_DIR/backend" python -m api.app &
API_PID=$!

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

echo "[5/5] Starting Vite frontend on http://localhost:5173 (Ctrl+C stops all processes)..."
npm run dev
