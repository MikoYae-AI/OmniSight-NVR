#!/usr/bin/env bash
# Ultra-lightweight Cloudflare Tunnel + LAN TCP Relay for Raspberry Pi (IP-only)
# Zero FFmpeg, zero Python NVR transcoding — keeps wattage minimal on Pi 3.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELAY_IP="${OMNISIGHT_RELAY_IP:-192.168.1.7}"
RELAY_PORT="${OMNISIGHT_RELAY_PORT:-8080}"
TARGET_HOST="${OMNISIGHT_TARGET_HOST:-192.168.1.63}"
TARGET_PORT="${OMNISIGHT_TARGET_PORT:-8080}"
TARGET_URL="${OMNISIGHT_TARGET_URL:-http://${TARGET_HOST}:${TARGET_PORT}}"
CLOUDFLARED="${CLOUDFLARED_BIN:-/usr/local/bin/cloudflared}"

FORWARDER_PID=""
cleanup() {
  if [ -n "${FORWARDER_PID}" ]; then
    kill "${FORWARDER_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# Start ultra-lightweight LAN TCP port forwarder on :8080 -> upstream hub
# so http://192.168.1.7:8080 works directly on the local network with ~0% CPU.
if command -v socat >/dev/null 2>&1; then
  echo "[OmniSight-Tunnel] Starting LAN TCP forwarder 0.0.0.0:${RELAY_PORT} -> ${TARGET_HOST}:${TARGET_PORT} (socat)"
  socat "TCP-LISTEN:${RELAY_PORT},fork,reuseaddr" "TCP:${TARGET_HOST}:${TARGET_PORT}" &
  FORWARDER_PID=$!
else
  echo "[OmniSight-Tunnel] Starting LAN TCP forwarder 0.0.0.0:${RELAY_PORT} -> ${TARGET_HOST}:${TARGET_PORT} (python3 asyncio)"
  python3 - "${RELAY_PORT}" "${TARGET_HOST}" "${TARGET_PORT}" <<'PYEOF' &
import asyncio, sys

listen_port = int(sys.argv[1])
dst_host = sys.argv[2]
dst_port = int(sys.argv[3])

async def pipe(reader, writer):
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass

async def handle(c_reader, c_writer):
    try:
        u_reader, u_writer = await asyncio.open_connection(dst_host, dst_port)
    except Exception:
        c_writer.close()
        return
    await asyncio.gather(pipe(c_reader, u_writer), pipe(u_reader, c_writer))

async def main():
    srv = await asyncio.start_server(handle, "0.0.0.0", listen_port)
    async with srv:
        await srv.serve_forever()

asyncio.run(main())
PYEOF
  FORWARDER_PID=$!
fi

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
