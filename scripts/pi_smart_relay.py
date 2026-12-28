#!/usr/bin/env python3
"""
OmniSight-NVR — Lightweight Raspberry Pi Smart Relay & Standalone 4G/5G Live View
Zero FFmpeg, zero transcoding, ~10 MB RAM, pure Python asyncio stdlib.

Routes:
  - /pi-live, /pi-auth, /pi-logout, /pi-stream/* -> Served directly by Raspberry Pi's
    go2rtc (127.0.0.1:1984) behind salted PBKDF2-HMAC-SHA256 authentication.
    Works 24/7 over Cloudflare HTTPS Tunnel (4G/5G anywhere) even when HP250 is OFF!
  - Everything else -> Transparently forwarded to HP250 hub (192.168.1.63:8080).
    If HP250 is sleeping/offline, automatically fails over to /pi-live!
"""

import asyncio
import hashlib
import hmac
import os
import secrets
import sys
import urllib.parse

LISTEN_PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
HUB_HOST = sys.argv[2] if len(sys.argv) > 2 else os.environ.get("OMNISIGHT_TARGET_HOST", "192.168.1.63")
HUB_PORT = int(sys.argv[3]) if len(sys.argv) > 3 else int(os.environ.get("OMNISIGHT_TARGET_PORT", "8080"))
GO2RTC_HOST = "127.0.0.1"
GO2RTC_PORT = int(os.environ.get("OMNISIGHT_GO2RTC_PORT", "1984"))
DEFAULT_STREAM = os.environ.get("OMNISIGHT_PI_STREAM", "cam_hikvision_13")

# Salted PBKDF2-HMAC-SHA256 (100,000 iterations) — matches OmniSight owner account, no plaintext password
OWNER_USERNAMES = {"nimuthuganegoda", "nimuthu", "nimuthumethsenganegoda@gmail.com", "mikoyae-ai", "admin"}
OWNER_PBKDF2_SALT = bytes.fromhex("0629a59c784e69ec136a33b041f6a213")
OWNER_PBKDF2_HASH = "f53e868f43b9a0cedcfb6d02028530c06716cbf78efd58190f05f8d328ecb1dc"

# Persistent signing secret on Pi so iPhone stays signed in across Pi reboots
SECRET_PATH = os.path.expanduser("~/.omnisight_pi_relay_secret")


def _load_or_create_secret() -> bytes:
    try:
        if os.path.exists(SECRET_PATH):
            with open(SECRET_PATH, "rb") as f:
                raw = f.read().strip()
                if len(raw) >= 32:
                    return raw
    except Exception:
        pass
    raw = secrets.token_hex(32).encode("ascii")
    try:
        with open(SECRET_PATH, "wb") as f:
            f.write(raw)
        os.chmod(SECRET_PATH, 0o600)
    except Exception:
        pass
    return raw


COOKIE_SECRET = _load_or_create_secret()


def _make_auth_cookie_value(username: str) -> str:
    sig = hmac.new(COOKIE_SECRET, username.lower().encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{username.lower()}.{sig}"


def _verify_auth_cookie(cookie_header: str) -> bool:
    if not cookie_header:
        return False
    for part in cookie_header.split(";"):
        part = part.strip()
        if part.startswith("omnisight_pi_auth="):
            val = part.split("=", 1)[1].strip()
            if "." not in val:
                return False
            user, sig = val.rsplit(".", 1)
            if user not in OWNER_USERNAMES:
                return False
            expected = hmac.new(COOKIE_SECRET, user.encode("utf-8"), hashlib.sha256).hexdigest()
            return hmac.compare_digest(sig, expected)
    return False


def _verify_owner_credentials(username: str, password: str) -> bool:
    if username.strip().lower() not in OWNER_USERNAMES:
        return False
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), OWNER_PBKDF2_SALT, 100000).hex()
    return hmac.compare_digest(derived, OWNER_PBKDF2_HASH)


LOGIN_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <title>OmniSight Pi Remote — Sign In</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 20px;
      background: #000; color: #f5f5f7;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .card {
      width: 100%; max-width: 360px; padding: 28px 24px; border-radius: 22px;
      background: #1c1c1e; border: 1px solid rgba(255,255,255,0.12);
    }
    h1 { margin: 0 0 6px; font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
    p { margin: 0 0 20px; font-size: 13px; color: rgba(235,235,245,0.62); }
    .err { margin-bottom: 14px; padding: 10px 12px; border-radius: 10px; background: rgba(255,69,58,0.16); color: #ff6961; font-size: 12.5px; }
    label { display: block; font-size: 12px; color: rgba(235,235,245,0.65); margin-bottom: 6px; font-weight: 500; }
    input {
      width: 100%; height: 42px; padding: 0 13px; margin-bottom: 14px; border-radius: 11px;
      border: 1px solid rgba(255,255,255,0.14); background: #2c2c2e; color: #fff; font-size: 15px; outline: none;
    }
    input:focus { border-color: #0a84ff; }
    button {
      width: 100%; height: 44px; border: 0; border-radius: 999px; background: #0a84ff;
      color: #fff; font-size: 15px; font-weight: 600; cursor: pointer;
    }
    .note { margin-top: 14px; font-size: 11.5px; color: rgba(235,235,245,0.45); text-align: center; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="/pi-auth">
    <h1>OmniSight Pi Remote</h1>
    <p>Direct Raspberry Pi 4G/5G camera access</p>
    {error_html}
    <label for="u">Username</label>
    <input id="u" name="username" type="text" autocomplete="username" required placeholder="NimuthuGanegoda">
    <label for="p">Password</label>
    <input id="p" name="password" type="password" autocomplete="current-password" required placeholder="••••••••">
    <button type="submit">Sign In</button>
    <div class="note">Works 24/7 over 4G/5G even when your laptop is off.</div>
  </form>
</body>
</html>"""


LIVE_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <title>OmniSight Pi Live</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%; background: #000; color: #f5f5f7;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif;
      overflow: hidden; -webkit-font-smoothing: antialiased;
    }
    .shell { display: flex; flex-direction: column; width: 100%; height: 100dvh; padding: env(safe-area-inset-top) 12px env(safe-area-inset-bottom); }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 12px 4px; flex: 0 0 auto;
    }
    .title-pill {
      display: inline-flex; align-items: center; gap: 8px; padding: 6px 13px; border-radius: 999px;
      background: rgba(28,28,30,0.86); border: 1px solid rgba(255,255,255,0.14); font-size: 13px; font-weight: 600;
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #30d158; }
    .actions { display: inline-flex; align-items: center; gap: 6px; }
    .btn {
      height: 32px; padding: 0 13px; border-radius: 999px; border: 0; text-decoration: none;
      background: rgba(120,120,128,0.28); color: #f5f5f7; font-size: 12.5px; font-weight: 550;
      display: inline-flex; align-items: center; cursor: pointer;
    }
    .btn-blue { background: #0a84ff; color: #fff; }
    .stage {
      flex: 1 1 auto; display: flex; align-items: center; justify-content: center; min-height: 0; padding-bottom: 12px;
    }
    .frame-wrap {
      width: 100%; max-width: min(100%, calc((100dvh - 86px) * 16 / 9));
      aspect-ratio: 16 / 9; border-radius: 20px; overflow: hidden; background: #0a0a0c;
      border: 1px solid rgba(255,255,255,0.12); position: relative;
    }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="title-pill">
        <span class="dot"></span>
        <span>Hikvision Live · Raspberry Pi 4G/5G</span>
      </div>
      <div class="actions">
        <a class="btn" href="/pi-stream/api/frame.jpeg?src={stream}" download="hikvision_snapshot.jpg">Snapshot</a>
        <a class="btn btn-blue" href="/">Full VMS</a>
        <a class="btn" href="/pi-logout">Sign Out</a>
      </div>
    </header>
    <main class="stage">
      <div class="frame-wrap">
        <iframe src="/pi-stream/stream.html?src={stream}&mode=mse,hls,webrtc,mjpeg" allow="autoplay; fullscreen"></iframe>
      </div>
    </main>
  </div>
</body>
</html>"""


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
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


def _http_response(status: str, body: bytes, content_type: str = "text/html; charset=utf-8", extra_headers: str = "") -> bytes:
    headers = (
        f"HTTP/1.1 {status}\r\n"
        f"Content-Type: {content_type}\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"Cache-Control: no-store\r\n"
        f"Connection: close\r\n"
        f"{extra_headers}\r\n"
    ).encode("utf-8")
    return headers + body


async def _send_and_close(writer: asyncio.StreamWriter, payload: bytes):
    try:
        writer.write(payload)
        await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


async def _proxy_to_upstream(
    host: str,
    port: int,
    initial_payload: bytes,
    c_reader: asyncio.StreamReader,
    c_writer: asyncio.StreamWriter,
    timeout: float = 2.0,
) -> bool:
    try:
        u_reader, u_writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout=timeout)
    except Exception:
        return False
    try:
        u_writer.write(initial_payload)
        await u_writer.drain()
        await asyncio.gather(pipe(c_reader, u_writer), pipe(u_reader, c_writer))
    finally:
        try:
            u_writer.close()
        except Exception:
            pass
        try:
            c_writer.close()
        except Exception:
            pass
    return True


async def handle_client(c_reader: asyncio.StreamReader, c_writer: asyncio.StreamWriter):
    try:
        header_buf = await asyncio.wait_for(c_reader.readuntil(b"\r\n\r\n"), timeout=10.0)
    except Exception:
        try:
            c_writer.close()
        except Exception:
            pass
        return

    try:
        head_text = header_buf.decode("iso-8859-1")
        lines = head_text.split("\r\n")
        req_line = lines[0]
        parts = req_line.split(" ", 2)
        if len(parts) < 3:
            await _send_and_close(c_writer, _http_response("400 Bad Request", b"Bad Request", "text/plain"))
            return
        method, target, version = parts
        headers = {}
        for ln in lines[1:]:
            if ":" in ln:
                k, v = ln.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        parsed = urllib.parse.urlsplit(target)
        path = parsed.path
        authed = _verify_auth_cookie(headers.get("cookie", ""))

        # 1. Owner Sign-In POST for standalone Pi remote access
        if path == "/pi-auth" and method.upper() == "POST":
            content_len = min(int(headers.get("content-length", "0") or "0"), 16384)
            body = await asyncio.wait_for(c_reader.readexactly(content_len), timeout=5.0) if content_len > 0 else b""
            form = urllib.parse.parse_qs(body.decode("utf-8", errors="ignore"))
            user = (form.get("username", [""])[0] or "").strip()
            pwd = form.get("password", [""])[0] or ""
            if _verify_owner_credentials(user, pwd):
                cookie_val = _make_auth_cookie_value(user)
                extra = (
                    f"Set-Cookie: omnisight_pi_auth={cookie_val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000\r\n"
                    f"Location: /pi-live\r\n"
                )
                await _send_and_close(c_writer, _http_response("302 Found", b"", extra_headers=extra))
            else:
                html = LOGIN_HTML.replace("{error_html}", '<div class="err">Invalid username or password.</div>').encode("utf-8")
                await _send_and_close(c_writer, _http_response("401 Unauthorized", html))
            return

        # 2. Sign-Out
        if path == "/pi-logout":
            extra = "Set-Cookie: omnisight_pi_auth=; Path=/; HttpOnly; Max-Age=0\r\nLocation: /pi-live\r\n"
            await _send_and_close(c_writer, _http_response("302 Found", b"", extra_headers=extra))
            return

        # 3. Standalone Apple-styled Pi Live Camera View (works 24/7 even when HP250 is OFF)
        if path == "/pi-live":
            if not authed:
                html = LOGIN_HTML.replace("{error_html}", "").encode("utf-8")
                await _send_and_close(c_writer, _http_response("200 OK", html))
                return
            html = LIVE_HTML.replace("{stream}", DEFAULT_STREAM).encode("utf-8")
            await _send_and_close(c_writer, _http_response("200 OK", html))
            return

        # 4. Authenticated Reverse Proxy (HTTP + WebSocket!) to Pi's local go2rtc (127.0.0.1:1984)
        if path == "/pi-stream" or path.startswith("/pi-stream/"):
            if not authed:
                await _send_and_close(c_writer, _http_response("401 Unauthorized", b"Sign in at /pi-live first", "text/plain"))
                return
            stripped_path = path[len("/pi-stream"):] or "/"
            new_target = stripped_path + (f"?{parsed.query}" if parsed.query else "")
            is_ws = headers.get("upgrade", "").lower() == "websocket"
            rewritten_lines = [f"{method} {new_target} {version}"] + [
                ln for ln in lines[1:]
                if not ln.lower().startswith("host:")
                and (is_ws or not ln.lower().startswith("connection:"))
            ]
            rewritten_lines.insert(1, f"Host: {GO2RTC_HOST}:{GO2RTC_PORT}")
            if not is_ws:
                rewritten_lines.insert(2, "Connection: close")
            rewritten = ("\r\n".join(rewritten_lines)).encode("iso-8859-1")
            ok = await _proxy_to_upstream(GO2RTC_HOST, GO2RTC_PORT, rewritten, c_reader, c_writer, timeout=3.0)
            if not ok:
                await _send_and_close(c_writer, _http_response("502 Bad Gateway", b"Pi go2rtc offline", "text/plain"))
            return

        # 5. Forward full OmniSight VMS traffic to HP250 hub (5s timeout + 1 retry for 2.4GHz Wi-Fi spikes).
        # Only redirect browser root navigation (GET / or /index.html) to /pi-live if HP250 is genuinely offline;
        # never send HTML 302 redirects to /api/* or /static/* requests.
        ok = await _proxy_to_upstream(HUB_HOST, HUB_PORT, header_buf, c_reader, c_writer, timeout=5.0)
        if not ok:
            ok = await _proxy_to_upstream(HUB_HOST, HUB_PORT, header_buf, c_reader, c_writer, timeout=3.0)
        if not ok:
            if method.upper() == "GET" and path in ("/", "/index.html", "/OmniSight-NVR", "/OmniSight-NVR/"):
                extra = "Location: /pi-live\r\n"
                await _send_and_close(c_writer, _http_response("302 Found", b"", extra_headers=extra))
            elif path.startswith("/api/"):
                await _send_and_close(
                    c_writer,
                    _http_response("503 Service Unavailable", b'{"error":"Hub offline","fallback":"/pi-live"}', "application/json"),
                )
            else:
                await _send_and_close(c_writer, _http_response("503 Service Unavailable", b"Hub offline - open /pi-live", "text/plain"))
    except Exception:
        try:
            c_writer.close()
        except Exception:
            pass


async def main():
    srv = await asyncio.start_server(handle_client, "0.0.0.0", LISTEN_PORT)
    print(
        f"[OmniSight-PiRelay] Listening on 0.0.0.0:{LISTEN_PORT} -> "
        f"Hub {HUB_HOST}:{HUB_PORT} (auto-failover + /pi-live -> go2rtc {GO2RTC_HOST}:{GO2RTC_PORT})",
        flush=True,
    )
    async with srv:
        await srv.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
