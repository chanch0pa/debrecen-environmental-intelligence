#!/usr/bin/env sh
# Start Debrecen Environmental Intelligence without Docker (Linux / macOS).
# Requirements: Python 3.11+ and Node.js 20+ on PATH. Usage:  ./scripts/start-local.sh
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -x .venv/bin/python ]; then
  PY=""
  for c in python3.12 python3.11 python3; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'; then PY="$c"; break; fi
  done
  [ -n "$PY" ] || { echo "Python 3.11 or newer was not found on PATH." >&2; exit 1; }
  echo "Creating virtual environment with $PY"
  "$PY" -m venv .venv
fi

echo "Installing backend dependencies"
.venv/bin/python -m pip install --disable-pip-version-check -q -r backend/requirements.txt

echo "Building frontend"
( cd frontend && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run build )

PORT="${DEI_PORT:-8000}"
echo "Starting on http://localhost:$PORT (first start imports public data, about 1-3 minutes)"
exec .venv/bin/python -m uvicorn app.main:create_app --factory --app-dir backend --host 127.0.0.1 --port "$PORT"
