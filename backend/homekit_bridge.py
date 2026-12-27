"""
OmniSight-NVR — Native Apple HomeKit (HAP) Camera Bridge
Exports OmniSight IP cameras directly into the Apple Home app on iPhone, iPad,
Mac, and Apple TV via go2rtc's native HomeKit Accessory Protocol (HAP) server
with zero-transcode H.264 SRTP video, live snapshots, mDNS discovery, and
Apple-spec X-HM:// HomeKit QR Setup Codes.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
from typing import Any, Dict, List, Optional

try:
    import qrcode
    import qrcode.image.svg
    HAS_QRCODE = True
except Exception:
    HAS_QRCODE = False


BASE36_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
HOMEKIT_CATEGORY_IP_CAMERA = 17
HOMEKIT_FLAG_IP = 2

# Apple HAP forbids trivial PINs (00000000..99999999, 12345678, 87654321)
FORBIDDEN_HOMEKIT_PINS = {
    "00000000", "11111111", "22222222", "33333333", "44444444",
    "55555555", "66666666", "77777777", "88888888", "99999999",
    "12345678", "87654321",
}


def _to_base36(value: int) -> str:
    if value <= 0:
        return "0"
    chars = []
    n = int(value)
    while n:
        n, rem = divmod(n, 36)
        chars.append(BASE36_ALPHABET[rem])
    return "".join(reversed(chars))


def sanitize_homekit_pin(pin: Optional[str]) -> str:
    """Normalize an 8-digit HomeKit PIN ('195-50-224' -> '19550224')."""
    digits = re.sub(r"\D+", "", str(pin or ""))
    if len(digits) == 8 and digits not in FORBIDDEN_HOMEKIT_PINS:
        return digits
    return "19550224"


def format_homekit_pin(pin_digits: str) -> str:
    d = sanitize_homekit_pin(pin_digits)
    return f"{d[:3]}-{d[3:5]}-{d[5:]}"


def generate_setup_uri(
    pin_digits: str,
    setup_id: str,
    category: int = HOMEKIT_CATEGORY_IP_CAMERA,
    flags: int = HOMEKIT_FLAG_IP,
) -> str:
    """Build an official Apple HAP R2 X-HM:// setup payload URI."""
    d = sanitize_homekit_pin(pin_digits)
    pin_int = int(d)
    sid = re.sub(r"[^0-9A-Z]", "", str(setup_id or "OMN1").upper())
    sid = (sid + "OMN1")[:4]
    payload = 0
    payload |= (0 & 0x7) << 43          # version = 0
    payload |= (0 & 0xF) << 39          # reserved = 0
    payload |= (category & 0xFF) << 31  # category = 17 (IP Camera)
    payload |= (flags & 0xF) << 27      # flags = 2 (IP)
    payload |= (pin_int & 0x7FFFFFF)    # 27-bit setup PIN
    encoded = _to_base36(payload).rjust(9, "0")
    return f"X-HM://{encoded}{sid}"


def render_qr_svg_data_url(text: str) -> str:
    """Generate a crisp inline SVG data URL QR code for Apple Home pairing."""
    if not HAS_QRCODE:
        return ""
    try:
        qr = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_M,
            box_size=8,
            border=2,
        )
        qr.add_data(text)
        qr.make(fit=True)
        img = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage)
        buf = io.BytesIO()
        img.save(buf)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/svg+xml;base64,{b64}"
    except Exception:
        return ""


def _safe_stream_key(cam_id: str) -> str:
    key = re.sub(r"[^a-zA-Z0-9_]", "_", str(cam_id or "cam")).strip("_").lower()
    return key or "camera"


def _deterministic_device_id(cam_id: str) -> str:
    digest = hashlib.sha256(f"omnisight-homekit:{cam_id}".encode("utf-8")).digest()
    # Locally administered unicast MAC format (XX:XX:XX:XX:XX:XX)
    octets = [(digest[0] | 0x02) & 0xFE, digest[1], digest[2], digest[3], digest[4], digest[5]]
    return ":".join(f"{b:02X}" for b in octets)


def _deterministic_setup_id(cam_id: str, salt: str = "") -> str:
    digest = hashlib.sha256(f"omnisight-setup:{cam_id}:{salt}".encode("utf-8")).digest()
    return "".join(BASE36_ALPHABET[b % 36] for b in digest[:4])


def _yaml_quote(value: str) -> str:
    escaped = str(value).replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def _detect_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.168.1.1", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


def find_go2rtc_binary() -> Optional[str]:
    candidates = [
        os.environ.get("OMNISIGHT_GO2RTC_BIN", ""),
        os.path.expanduser("~/.local/bin/go2rtc"),
        "/usr/local/bin/go2rtc",
        "/usr/bin/go2rtc",
        shutil.which("go2rtc") or "",
    ]
    for path in candidates:
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


class HomeKitBridgeManager:
    """Manages Apple HomeKit HAP camera export via go2rtc."""

    def __init__(self, data_dir: str, config_manager: Any):
        self.data_dir = data_dir
        self.config_manager = config_manager
        self.state_path = os.path.join(data_dir, "homekit_state.json")
        self.yaml_path = os.path.join(data_dir, "go2rtc_homekit.yaml")
        self.log_path = os.path.join(data_dir, "homekit_bridge.log")
        self.remote_url = (os.environ.get("OMNISIGHT_HOMEKIT_REMOTE_URL") or "").strip().rstrip("/")
        self._lock = threading.RLock()
        self._proc: Optional[subprocess.Popen] = None
        self._last_error: str = ""
        self._started_at: float = 0.0
        self._state = self._load_state()

    def _probe_remote_bridge(self) -> Optional[Dict[str, Any]]:
        if not self.remote_url:
            return None
        import urllib.request
        try:
            with urllib.request.urlopen(f"{self.remote_url}/api/streams", timeout=2.0) as resp:
                if resp.status == 200:
                    streams = json.loads(resp.read().decode("utf-8"))
                    cfg_text = ""
                    try:
                        with urllib.request.urlopen(f"{self.remote_url}/api/config", timeout=2.0) as cresp:
                            if cresp.status == 200:
                                cfg_text = cresp.read().decode("utf-8", errors="ignore")
                    except Exception:
                        pass
                    return {"running": True, "streams": streams, "config_text": cfg_text}
        except Exception as exc:
            return {"running": False, "error": str(exc), "streams": {}, "config_text": ""}
        return {"running": False, "streams": {}, "config_text": ""}

    def _load_state(self) -> Dict[str, Any]:
        default_state = {
            "enabled": True,
            "api_port": 1984,
            "rtsp_port": 8554,
            "cameras": {},
        }
        if os.path.exists(self.state_path):
            try:
                with open(self.state_path, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    default_state.update(loaded)
            except Exception:
                pass
        return default_state

    def _save_state(self) -> None:
        os.makedirs(self.data_dir, exist_ok=True)
        tmp = self.state_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._state, f, indent=2)
        os.replace(tmp, self.state_path)

    def _ensure_camera_meta(self, cam: Dict[str, Any]) -> Dict[str, Any]:
        cam_id = cam.get("id", "camera")
        cam_map = self._state.setdefault("cameras", {})
        meta = cam_map.get(cam_id)
        if not isinstance(meta, dict):
            # Default: enable real hardware IP/RTSP cameras automatically, keep simulated cams off
            default_enabled = not bool(cam.get("is_simulated")) and bool(
                cam.get("stream_url") or cam.get("ip")
            )
            meta = {
                "enabled": default_enabled,
                "pin": "19550224",
                "device_id": _deterministic_device_id(cam_id),
                "setup_id": _deterministic_setup_id(cam_id),
                "pairings": [],
            }
            cam_map[cam_id] = meta
            self._save_state()
        return meta

    def _extract_existing_pairings(self) -> Dict[str, List[str]]:
        """Preserve go2rtc-written pairings blocks from existing YAML so restarts stay paired."""
        pairings_by_key: Dict[str, List[str]] = {}
        if not os.path.exists(self.yaml_path):
            return pairings_by_key
        try:
            with open(self.yaml_path, "r", encoding="utf-8") as f:
                lines = f.readlines()
        except Exception:
            return pairings_by_key

        in_homekit = False
        current_key: Optional[str] = None
        in_pairings = False
        for raw_line in lines:
            line = raw_line.rstrip("\r\n")
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            indent = len(line) - len(line.lstrip(" "))
            if indent == 0:
                in_homekit = stripped == "homekit:"
                current_key = None
                in_pairings = False
                continue
            if not in_homekit:
                continue
            if indent == 2 and stripped.endswith(":"):
                current_key = stripped[:-1].strip()
                in_pairings = False
                continue
            if indent == 4 and current_key:
                in_pairings = stripped == "pairings:"
                continue
            if in_pairings and current_key and stripped.startswith("- "):
                val = stripped[2:].strip().strip('"').strip("'")
                if val:
                    pairings_by_key.setdefault(current_key, []).append(val)
        return pairings_by_key

    def _build_camera_sources(self, cam: Dict[str, Any]) -> List[str]:
        sources: List[str] = []
        stream_url = str(cam.get("stream_url") or "").strip()
        sub_url = str(cam.get("sub_stream_url") or "").strip()
        if stream_url and not stream_url.startswith("sim://"):
            sources.append(stream_url)
        elif sub_url and not sub_url.startswith("sim://"):
            sources.append(sub_url)
        elif cam.get("ip") and not cam.get("is_simulated"):
            ip = str(cam["ip"]).strip()
            port = int(cam.get("port") or 554)
            user = cam.get("username") or "admin"
            pwd = cam.get("password") or ""
            sources.append(f"rtsp://{user}:{pwd}@{ip}:{port}/Streaming/Channels/101")
        return sources

    def _build_snapshot_source(self, cam: Dict[str, Any]) -> str:
        snap_url = str(cam.get("snapshot_url") or "").strip()
        if not snap_url or snap_url.startswith("sim://"):
            return ""
        if "@" not in snap_url and cam.get("username"):
            import urllib.parse
            parsed = urllib.parse.urlparse(snap_url)
            if parsed.scheme in ("http", "https") and parsed.hostname:
                user_q = urllib.parse.quote(str(cam.get("username") or ""), safe="")
                pass_q = urllib.parse.quote(str(cam.get("password") or ""), safe="")
                auth = f"{user_q}:{pass_q}@" if pass_q else f"{user_q}@"
                host_port = f"{parsed.hostname}:{parsed.port}" if parsed.port else parsed.hostname
                snap_url = urllib.parse.urlunparse((
                    parsed.scheme,
                    f"{auth}{host_port}",
                    parsed.path,
                    parsed.params,
                    parsed.query,
                    parsed.fragment,
                ))
        return snap_url

    def write_go2rtc_config(self, preserve_pairings: bool = True) -> List[Dict[str, Any]]:
        """Render data/go2rtc_homekit.yaml from current OmniSight cameras."""
        existing_pairings = self._extract_existing_pairings() if preserve_pairings else {}
        cameras = self.config_manager.get_all_cameras() if self.config_manager else []
        exported: List[Dict[str, Any]] = []

        lines = [
            "# Auto-generated by OmniSight-NVR Apple HomeKit Bridge",
            "api:",
            f'  listen: ":{int(self._state.get("api_port", 1984))}"',
            "rtsp:",
            f'  listen: ":{int(self._state.get("rtsp_port", 8554))}"',
            "ffmpeg:",
            '  rtsp: "-fflags nobuffer -flags low_delay -probesize 512k -analyzeduration 500000 -timeout 10000000 -user_agent go2rtc/ffmpeg -rtsp_transport tcp -i {input}"',
            '  h264: "-codec:v libx264 -g:v 25 -preset:v ultrafast -tune:v zerolatency -profile:v main -level:v 4.0 -pix_fmt yuv420p -bf 0 -b:v 1200k -maxrate 1500k -bufsize 1500k"',
            '  opus: "-codec:a libopus -application:a lowdelay -ac 1 -ar 16000 -b:a 24k"',
            "streams:",
        ]

        hk_blocks: List[str] = []
        stream_count = 0

        for cam in cameras:
            meta = self._ensure_camera_meta(cam)
            if not meta.get("enabled"):
                continue
            sources = self._build_camera_sources(cam)
            if not sources:
                continue

            stream_key = _safe_stream_key(cam["id"])
            stream_count += 1
            primary_rtsp = sources[0]
            snap_source = self._build_snapshot_source(cam)
            lines.append(f"  {stream_key}:")
            # Zero-latency hardware passthrough (camera set to Baseline H.264 / 0 B-frames + G.711ulaw)
            lines.append(f"    - {_yaml_quote(primary_rtsp)}")
            # Provide a fast JPEG/MJPEG snapshot source so Apple Home tiles refresh live every ~10s
            if snap_source:
                lines.append(f"    - {_yaml_quote(snap_source)}")
            else:
                lines.append(f"    - {_yaml_quote(f'ffmpeg:{primary_rtsp}#video=mjpeg')}")

            pin = sanitize_homekit_pin(meta.get("pin"))
            dev_id = meta.get("device_id") or _deterministic_device_id(cam["id"])
            setup_id = meta.get("setup_id") or _deterministic_setup_id(cam["id"])
            pairings = existing_pairings.get(stream_key) or meta.get("pairings") or []
            meta["pairings"] = pairings

            friendly_name = str(cam.get("name") or cam["id"]).replace("(Live)", "").strip() or cam["id"]
            hk_blocks.append(f"  {stream_key}:")
            hk_blocks.append(f"    name: {_yaml_quote(friendly_name)}")
            hk_blocks.append(f"    pin: {_yaml_quote(pin)}")
            hk_blocks.append(f"    device_id: {_yaml_quote(dev_id)}")
            hk_blocks.append(f"    setup_id: {_yaml_quote(setup_id)}")
            if pairings:
                hk_blocks.append("    pairings:")
                for p in pairings:
                    hk_blocks.append(f"      - {_yaml_quote(p)}")

            exported.append({
                "camera_id": cam["id"],
                "stream_key": stream_key,
                "name": friendly_name,
                "pin": pin,
                "device_id": dev_id,
                "setup_id": setup_id,
                "paired": bool(pairings),
            })

        if stream_count == 0:
            lines.append("  {}")
        lines.append("homekit:")
        if hk_blocks:
            lines.extend(hk_blocks)
        else:
            lines.append("  {}")

        os.makedirs(self.data_dir, exist_ok=True)
        tmp = self.yaml_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        os.replace(tmp, self.yaml_path)
        self._save_state()
        return exported

    def is_running(self) -> bool:
        with self._lock:
            return self._proc is not None and self._proc.poll() is None

    def start(self) -> Dict[str, Any]:
        with self._lock:
            if self.remote_url:
                # Hosted externally (e.g. Raspberry Pi 3 zero-latency HomeKit bridge) — do not launch duplicate local HAP
                self._stop_proc_locked()
                self._last_error = ""
                return self.get_status()
            binary = find_go2rtc_binary()
            if not binary:
                self._last_error = "go2rtc binary not installed. Install go2rtc to ~/.local/bin/go2rtc to run native Apple HomeKit HAP."
                return self.get_status()

            self._state["enabled"] = True
            exported = self.write_go2rtc_config(preserve_pairings=True)
            self._stop_proc_locked()

            if not exported:
                self._last_error = "Enable at least one live IP camera for HomeKit to start broadcasting."
                return self.get_status()

            try:
                log_file = open(self.log_path, "ab")
                env = os.environ.copy()
                local_bin = os.path.expanduser("~/.local/bin")
                if local_bin not in env.get("PATH", ""):
                    env["PATH"] = f"{local_bin}:{env.get('PATH', '')}"
                self._proc = subprocess.Popen(
                    [binary, "-config", self.yaml_path],
                    stdout=log_file,
                    stderr=subprocess.STDOUT,
                    env=env,
                    start_new_session=True,
                )
                self._started_at = time.time()
                self._last_error = ""
                time.sleep(0.35)
                if self._proc.poll() is not None:
                    self._last_error = f"HomeKit bridge exited with code {self._proc.returncode}"
            except Exception as exc:
                self._last_error = str(exc)
                self._proc = None

            return self.get_status()

    def _stop_proc_locked(self) -> None:
        if self._proc is not None:
            try:
                if self._proc.poll() is None:
                    self._proc.terminate()
                    try:
                        self._proc.wait(timeout=3.0)
                    except subprocess.TimeoutExpired:
                        self._proc.kill()
            except Exception:
                pass
            self._proc = None

    def stop(self) -> Dict[str, Any]:
        with self._lock:
            self._state["enabled"] = False
            self._stop_proc_locked()
            self._save_state()
            return self.get_status()

    def configure_camera(
        self,
        camera_id: str,
        enabled: Optional[bool] = None,
        pin: Optional[str] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            cam = self.config_manager.get_camera(camera_id) if self.config_manager else None
            if not cam:
                raise KeyError(f"Camera not found: {camera_id}")
            meta = self._ensure_camera_meta(cam)
            if enabled is not None:
                meta["enabled"] = bool(enabled)
            if pin is not None:
                meta["pin"] = sanitize_homekit_pin(pin)
            self._save_state()
            if self._state.get("enabled") and find_go2rtc_binary():
                return self.start()
            self.write_go2rtc_config(preserve_pairings=True)
            return self.get_status()

    def reset_pairing(self, camera_id: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            cam_map = self._state.setdefault("cameras", {})
            targets = [camera_id] if camera_id else list(cam_map.keys())
            salt = secrets.token_hex(4)
            for cid in targets:
                if cid in cam_map:
                    cam_map[cid]["pairings"] = []
                    cam_map[cid]["setup_id"] = _deterministic_setup_id(cid, salt=salt)
                    cam_map[cid]["device_id"] = _deterministic_device_id(f"{cid}:{salt}")
            self._save_state()
            self.write_go2rtc_config(preserve_pairings=False)
            if self._state.get("enabled") and find_go2rtc_binary():
                return self.start()
            return self.get_status()

    def _probe_hksv_pro(self) -> Optional[Dict[str, Any]]:
        import urllib.request
        hksv_url = (os.environ.get("OMNISIGHT_HKSV_API_URL") or "http://127.0.0.1:1985").rstrip("/")
        try:
            with urllib.request.urlopen(f"{hksv_url}/status", timeout=1.5) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    uri = data.get("setup_uri") or generate_setup_uri(
                        data.get("pin") or "48291635",
                        data.get("setup_id") or "HKSV",
                    )
                    data["setup_uri"] = uri
                    data["qr_svg_url"] = render_qr_svg_data_url(uri)
                    return data
        except Exception:
            return None
        return None

    def trigger_hksv_motion_test(self) -> Dict[str, Any]:
        import urllib.request
        hksv_url = (os.environ.get("OMNISIGHT_HKSV_API_URL") or "http://127.0.0.1:1985").rstrip("/")
        req = urllib.request.Request(f"{hksv_url}/trigger-motion", data=b"{}", method="POST")
        try:
            with urllib.request.urlopen(req, timeout=2.0) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            remote_info = self._probe_remote_bridge() if self.remote_url else None
            binary = find_go2rtc_binary()
            running = bool(remote_info and remote_info.get("running")) if self.remote_url else self.is_running()
            existing_pairings = self._extract_existing_pairings()
            cameras = self.config_manager.get_all_cameras() if self.config_manager else []
            cam_entries: List[Dict[str, Any]] = []

            remote_host = ""
            if self.remote_url:
                import urllib.parse
                remote_host = urllib.parse.urlparse(self.remote_url).hostname or self.remote_url

            for cam in cameras:
                meta = self._ensure_camera_meta(cam)
                stream_key = _safe_stream_key(cam["id"])
                pin = sanitize_homekit_pin(meta.get("pin"))
                setup_id = meta.get("setup_id") or _deterministic_setup_id(cam["id"])
                setup_uri = generate_setup_uri(pin, setup_id)
                sources = self._build_camera_sources(cam)
                pairings = existing_pairings.get(stream_key) or meta.get("pairings") or []
                if remote_info and remote_info.get("config_text") and "pairings:" in remote_info["config_text"]:
                    if not pairings and stream_key in remote_info["config_text"]:
                        pairings = ["remote-paired"]
                cam_entries.append({
                    "camera_id": cam["id"],
                    "name": str(cam.get("name") or cam["id"]).replace("(Live)", "").strip() or cam["id"],
                    "stream_key": stream_key,
                    "is_simulated": bool(cam.get("is_simulated")),
                    "supported": bool(sources),
                    "enabled": bool(meta.get("enabled")) and bool(sources),
                    "paired": bool(pairings),
                    "pairing_count": len(pairings),
                    "pin": pin,
                    "pin_formatted": format_homekit_pin(pin),
                    "device_id": meta.get("device_id"),
                    "setup_id": setup_id,
                    "setup_uri": setup_uri,
                    "qr_svg_url": render_qr_svg_data_url(setup_uri),
                })

            hksv_pro = self._probe_hksv_pro()
            return {
                "available": True if self.remote_url else bool(binary),
                "binary_path": self.remote_url or (binary or ""),
                "hosted_on": f"Raspberry Pi ({remote_host})" if self.remote_url else "Local Hub",
                "enabled": bool(self._state.get("enabled")),
                "running": running,
                "lan_ip": remote_host if self.remote_url else _detect_lan_ip(),
                "rtsp_port": int(self._state.get("rtsp_port", 8554)),
                "uptime_sec": round(time.time() - self._started_at, 1) if (not self.remote_url and running and self._started_at) else 0,
                "last_error": (remote_info.get("error", "") if (remote_info and not running) else self._last_error),
                "hksv_pro": hksv_pro,
                "cameras": cam_entries,
            }
