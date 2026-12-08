#!/bin/bash
set -e
cd "$(dirname "$0")"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required. Install Python 3 from https://www.python.org/downloads/macos/ or via 'brew install python3'."
  exit 1
fi

PORT="${VANYABILL_PORT:-8080}"
URL="http://127.0.0.1:${PORT}"

echo "Starting VanyaBill locally on ${URL} ..."
echo "Database will be saved locally in $(pwd)/data/vanyabill.db (never overwritten on restart)."

# Open browser in background after 1 second on macOS
(sleep 1 && command -v open >/dev/null 2>&1 && open "${URL}") &

exec python3 app.py
