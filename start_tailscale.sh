#!/bin/bash
set -e
cd "$(dirname "$0")"

PORT="${VANYABILL_PORT:-8080}"
TS_BIN="$(command -v tailscale || true)"
if [ -z "$TS_BIN" ] && [ -x "/Applications/Tailscale.app/Contents/MacOS/Tailscale" ]; then
  TS_BIN="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
fi

if [ -z "$TS_BIN" ]; then
  echo "Tailscale CLI was not found on this Mac."
  echo "1. Install Tailscale from https://tailscale.com/download/mac (or Mac App Store) and sign in."
  echo "2. Enable HTTPS in your Tailscale Admin Console -> DNS -> Enable MagicDNS & HTTPS Certificates."
  echo "3. Run this script again, or run: tailscale serve --bg ${PORT}"
  echo ""
  echo "Starting VanyaBill locally on http://127.0.0.1:${PORT} in the meantime..."
  exec python3 app.py
fi

echo "Configuring Tailscale MagicDNS HTTPS proxy -> http://127.0.0.1:${PORT} ..."
"$TS_BIN" serve --bg "$PORT" || {
  echo "Could not start 'tailscale serve'. Make sure Tailscale is running and HTTPS is enabled in Tailscale DNS settings."
}

TS_HOST=$("$TS_BIN" status --json 2>/dev/null | python3 -c "import json,sys; d=json.load(sys.stdin); print((d.get('Self',{}).get('DNSName') or '').rstrip('.'))" 2>/dev/null || true)
if [ -n "$TS_HOST" ]; then
  echo "Open this HTTPS URL on any iPhone or Android (signed into your Tailnet) to install VanyaBill PWA:"
  echo "  https://${TS_HOST}"
fi

exec python3 app.py
