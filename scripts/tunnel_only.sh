#!/usr/bin/env bash
# Ultra-lightweight Cloudflare Tunnel + LAN TCP Relay for Raspberry Pi (IP-only)
# Zero FFmpeg, zero Python NVR transcoding — keeps wattage minimal on Pi 3.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELAY_IP="${OMNISIGHT_RELAY_IP:-192.168.1.7}"
RELAY_PORT="${OMNISIGHT_RELAY_PORT:-8080}"
TARGET_HOST="${OMNISIGHT_TARGET_HOST:-192.168.1.63}"
TARGET_PORT="${OMNISIGHT_TARGET_PORT:-8080}"
TARGET_URL="${OMNISIGHT_TARGET_URL:-http://127.0.0.1:${RELAY_PORT}}"
CLOUDFLARED="${CLOUDFLARED_BIN:-/usr/local/bin/cloudflared}"

FORWARDER_PID=""
cleanup() {
  if [ -n "${FORWARDER_PID}" ]; then
    kill "${FORWARDER_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# Start ultra-lightweight Smart Relay on :8080 -> upstream hub (with /pi-live & automatic
# standalone Raspberry Pi go2rtc failover when HP250 is offline/asleep).
echo "[OmniSight-Tunnel] Starting Pi Smart Relay 0.0.0.0:${RELAY_PORT} -> Hub ${TARGET_HOST}:${TARGET_PORT} + Pi go2rtc :1984"
python3 "${REPO_DIR}/scripts/pi_smart_relay.py" "${RELAY_PORT}" "${TARGET_HOST}" "${TARGET_PORT}" &
FORWARDER_PID=$!
sleep 0.5

sync_tunnel_url() {
  local url="$1"
  local now
  now=$(date +%s)
  mkdir -p "${REPO_DIR}/data"
  cat > "${REPO_DIR}/data/active_tunnel.json" <<EOF
{
  "cloud_url": "${url}",
  "relay_ip": "${RELAY_IP}",
  "local_url": "http://${RELAY_IP}:${RELAY_PORT}",
  "directory_url": "http://${RELAY_IP}:${RELAY_PORT}/OmniSight-NVR/",
  "updated_at": ${now}
}
EOF
  (
    cd "${REPO_DIR}"
    git add data/active_tunnel.json
    git commit -m "chore(tunnel): sync active cloudflare tunnel URL [skip ci]" >/dev/null 2>&1 || true
    git push origin main >/dev/null 2>&1 || (git pull --rebase origin main >/dev/null 2>&1 && git push origin main >/dev/null 2>&1) || true
  ) &
}

echo "[OmniSight-Tunnel] Starting lightweight Cloudflare tunnel -> ${TARGET_URL} (relay IP: ${RELAY_IP})"
synced=0
exec 3< <("${CLOUDFLARED}" tunnel --url "${TARGET_URL}" --no-autoupdate 2>&1)
while IFS= read -r line <&3; do
  echo "$line"
  if [ "$synced" -eq 0 ]; then
    if [[ "$line" =~ (https://[a-zA-Z0-9-]+\.trycloudflare\.com) ]]; then
      url="${BASH_REMATCH[1]}"
      if [ "$url" != "https://api.trycloudflare.com" ]; then
        synced=1
        echo "[OmniSight-Tunnel] Active URL: ${url} -> syncing IP-only metadata to GitHub Pages"
        sync_tunnel_url "$url"
      fi
    fi
  fi
done
