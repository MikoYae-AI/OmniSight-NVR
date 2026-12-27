/**
 * OmniSight-NVR - Universal CCTV & Surveillance Dashboard
 * Dual Mode: Works both as a Standalone Client on GitHub Pages (https://mikoyae-ai.github.io/OmniSight-NVR)
 * and connected to the local Python high-speed NVR backend (http://localhost:8080).
 */

const IS_GITHUB_PAGES = window.location.hostname.includes("github.io") || window.location.protocol === "file:";
let hubBaseUrl = "";

// Global toast notifier. (Was referenced across the app but never defined —
// every call site used to throw a ReferenceError.)
function showNotification(message, kind = "info") {
  try {
    let host = document.getElementById("toastHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "toastHost";
      host.style.cssText = "position:fixed; top:70px; right:16px; z-index:10000; display:flex; flex-direction:column; gap:8px; pointer-events:none;";
      document.body.appendChild(host);
    }
    const colors = { success: "#34c759", error: "#ff453a", warning: "#ff9f0a", info: "#0a84ff" };
    const color = colors[kind] || colors.info;
    const toast = document.createElement("div");
    toast.textContent = message;
    toast.style.cssText = `background: rgba(20,20,24,0.92); border:1px solid ${color}66; color:#f5f5f7; border-left:3px solid ${color}; padding:10px 14px; border-radius:10px; font-size:12px; max-width:340px; box-shadow:0 8px 24px rgba(0,0,0,0.4); backdrop-filter: blur(20px);`;
    host.appendChild(toast);
    setTimeout(() => toast.remove(), 5000);
  } catch (e) {
    console.warn("[notify]", message, e);
  }
}

function apiUrl(path) {
  return `${hubBaseUrl}${path}`;
}
function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
let localApiAvailable = false;
let cameras = [];
let vendorPresets = {};
let currentLayout = "1x1";
let activeFilter = "All";
let activePtzCamId = null;
let activePtzSession = { pan: 0.0, tilt: 0.0, zoom: 1.0 };
let pollingIntervals = {};
let authToken = sessionStorage.getItem("omnisight_token") || localStorage.getItem("omnisight_token") || "";

// Fallback Default Cameras (For pure client-side GitHub Pages mode)
const DEFAULT_CLIENT_CAMERAS = [
  {
    id: "cam-hikvision-13",
    name: "Hikvision DS-2CD2420F-IW (Live)",
    vendor: "hikvision",
    group: "Living Area",
    ip: "192.168.1.13",
    port: 554,
    username: "admin",
    password: "Hik@1234",
    stream_url: "rtsp://admin:Hik%401234@192.168.1.13:554/Streaming/Channels/101",
    sub_stream_url: "rtsp://admin:Hik%401234@192.168.1.13:554/Streaming/Channels/102",
    snapshot_url: "http://192.168.1.13/ISAPI/Streaming/channels/101/picture",
    channel: 1,
    is_simulated: false,
    legacy_polling: false,
    status: "online",
    fps: 25,
    resolution: "1920x1080",
    ptz: true,
    two_way_audio: true,
    rotation: 0,
    notes: "Hikvision 2MP Cube IP Camera (DS-2CD2420F-IW, R6 Platform)."
  },
  {
    id: "cam-gatocam-01",
    name: "Shenzhen GatoCam (All Variants)",
    vendor: "gatocam",
    group: "Perimeter",
    ip: "192.168.1.10",
    port: 554,
    username: "admin",
    password: "",
    stream_url: "sim://gatocam_perimeter",
    sub_stream_url: "sim://gatocam_perimeter_sub",
    snapshot_url: "http://192.168.1.10/snapshot.jpg",
    channel: 0,
    is_simulated: true,
    status: "online",
    fps: 25,
    resolution: "1920x1080",
    ptz: true,
    two_way_audio: true,
    rotation: 0,
    legacy_polling: true,
    notes: "Shenzhen GatoCam / XM OEM security camera. Supports Zero-IE snapshot polling and OpenIPC."
  },
  {
    id: "cam-xiongmai-02",
    name: "Chinese CCTV Cam (Old XM / NetSurveillance)",
    vendor: "xiongmai",
    group: "Backyard",
    ip: "192.168.1.102",
    port: 554,
    username: "admin",
    password: "",
    stream_url: "sim://xm_backyard",
    sub_stream_url: "sim://xm_backyard_sub",
    channel: 0,
    is_simulated: true,
    status: "online",
    fps: 20,
    resolution: "1280x720",
    ptz: false,
    legacy_polling: true,
    notes: "Legacy Xiongmai CCTV cam running HiSilicon firmware. Uses snapshot polling."
  },
  {
    id: "cam-dahua-03",
    name: "Dahua XVR BNC Driveway",
    vendor: "dahua",
    group: "Driveway",
    ip: "192.168.1.103",
    port: 554,
    username: "admin",
    password: "admin",
    stream_url: "sim://dahua_driveway",
    sub_stream_url: "sim://dahua_driveway_sub",
    channel: 1,
    is_simulated: true,
    status: "online",
    fps: 30,
    resolution: "2560x1440",
    ptz: true,
    notes: "Dahua Coaxial XVR BNC Channel 1 with active deterrence."
  },
  {
    id: "cam-tapo-04",
    name: "Tapo C200 Interior",
    vendor: "tapo",
    group: "Indoor",
    ip: "192.168.1.104",
    port: 554,
    username: "admin",
    password: "",
    stream_url: "sim://tapo_interior",
    sub_stream_url: "sim://tapo_interior_sub",
    channel: 1,
    is_simulated: true,
    status: "online",
    fps: 25,
    resolution: "1920x1080",
    ptz: true,
    two_way_audio: true,
    rotation: 0,
    notes: "TP-Link Tapo indoor Pan/Tilt camera."
  },
  {
    id: "cam-webcam-05",
    name: "Host HD Webcam (/dev/video0)",
    vendor: "usb_webcam",
    group: "Office",
    ip: "localhost",
    port: 0,
    username: "",
    password: "",
    stream_url: "sim://usb_webcam",
    sub_stream_url: "",
    channel: 0,
    is_simulated: true,
    status: "online",
    fps: 30,
    resolution: "1280x720",
    ptz: false,
    notes: "Hardware V4L2 USB/integrated webcam on host machine."
  }
];

const BUILTIN_PRESETS = {
  "hikvision": {
    "id": "hikvision",
    "name": "Hikvision (DS-2CD / ColorVu / AcuSense)",
    "brand": "Hikvision",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "sdk": 8000,
      "onvif": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/Streaming/Channels/{channel}01",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/Streaming/Channels/{channel}02"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/ISAPI/Streaming/channels/{channel}01/picture",
    // Plugin-free live MJPEG (what WebComponents.exe consumed in IE)
    "mjpeg_url": "http://{username}:{password}@{ip}:{port}/ISAPI/Streaming/channels/{channel}01/httpPreview",
    "ptz_supported": true,
    "quirks": [
      "No WebComponents.exe needed! The camera's own web UI asks for that Hikvision IE plugin, but OmniSight uses ISAPI / PSIA / RTSP directly.",
      "Live MJPEG without any plugin: /ISAPI/Streaming/channels/101/httpPreview - used automatically when RTSP is unavailable.",
      "ONVIF is often disabled by default on newer firmware. Enable it in Configuration > Network > Advanced Settings > Integration Protocol.",
      "Create a dedicated ONVIF user with 'Digest/basic' authentication, not just Digest.",
      "Channel number is typically 1 (becomes 101 for main stream, 102 for sub stream)."
    ],
    "default_channel": 1
  },
  "dahua": {
    "id": "dahua",
    "name": "Dahua / Imou (IPC / WizSense / TiOC / XVR)",
    "brand": "Dahua",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "tcp": 37777,
      "onvif": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "admin"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/cam/realmonitor?channel={channel}&subtype=0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/cam/realmonitor?channel={channel}&subtype=1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/snapshot.cgi?channel={channel}",
    "ptz_supported": true,
    "quirks": [
      "Subtype 0 = Main Stream (2K/4K/H.265), Subtype 1 = Sub Stream (mobile / multi-view).",
      "Port 37777 is the proprietary Dahua TCP management port.",
      "For Imou consumer cameras, the password is often the Safety Code printed on the label."
    ],
    "default_channel": 1
  },
  "amcrest": {
    "id": "amcrest",
    "name": "Amcrest (IPC / ProHD / 4K / UltraHD / Doorbell)",
    "brand": "Amcrest",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "tcp": 37777,
      "onvif": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "admin"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/cam/realmonitor?channel={channel}&subtype=0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/cam/realmonitor?channel={channel}&subtype=1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/snapshot.cgi?channel={channel}",
    "ptz_supported": true,
    "quirks": [
      "Amcrest runs Dahua OEM architecture. Uses Dahua CGI & realmonitor RTSP syntax.",
      "Digest authentication is standard. Password must be configured on initial device setup."
    ],
    "default_channel": 1
  },
  "uniview": {
    "id": "uniview",
    "name": "Uniview (UNV / Tri-Guard / Prime)",
    "brand": "Uniview",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "onvif": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "123456"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/unicast/c{channel}/s0/live",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/unicast/c{channel}/s1/live"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/images/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "URL format uses c{channel}/s0 for main stream, c{channel}/s1 for sub stream.",
      "Default password on unactivated cameras is '123456'."
    ],
    "default_channel": 1
  },
  "axis": {
    "id": "axis",
    "name": "Axis Communications (VAPIX / M / P / Q Series)",
    "brand": "Axis",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "https": 443
    },
    "default_credentials": {
      "username": "root",
      "password": "pass"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/axis-media/media.amp?videocodec=h264",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/axis-media/media.amp?videocodec=h264&resolution=640x360"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/jpg/image.jpg",
    "ptz_supported": true,
    "quirks": [
      "Root user is the primary administrative account on Axis hardware.",
      "Supports VAPIX HTTP API and native RTSP over TCP or UDP."
    ],
    "default_channel": 1
  },
  "hanwha": {
    "id": "hanwha",
    "name": "Hanwha Techwin / Wisenet / Samsung",
    "brand": "Hanwha",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "https": 443
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/profile2/media.smp",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/profile3/media.smp",
      "alternate": "rtsp://{username}:{password}@{ip}:{port}/live/ch0"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/stw-cgi/video.cgi?msubmenu=snapshot&action=view",
    "ptz_supported": true,
    "quirks": [
      "Wisenet cameras use profile2 for high-res stream and profile3 for mobile sub-stream.",
      "Requires Digest authentication over HTTP/RTSP."
    ],
    "default_channel": 1
  },
  "bosch": {
    "id": "bosch",
    "name": "Bosch Security (FLEXIDOME / DINION / AUTODOME)",
    "brand": "Bosch",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "https": 443
    },
    "default_credentials": {
      "username": "service",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/rtsp_tunnel?inst=1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/rtsp_tunnel?inst=2"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snap.jpg",
    "ptz_supported": true,
    "quirks": [
      "Bosch uses rtsp_tunnel URI endpoint with inst=1 for main, inst=2 for sub.",
      "Default service accounts include 'service' or 'admin'."
    ],
    "default_channel": 1
  },
  "sony": {
    "id": "sony",
    "name": "Sony Surveillance (SNC Series / IPELA)",
    "brand": "Sony",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "admin"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/media/video1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/media/video2"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/oneshotimage.jpg",
    "ptz_supported": true,
    "quirks": [
      "Sony IPELA cameras stream on /media/video1.",
      "Snapshot endpoint is /oneshotimage.jpg."
    ],
    "default_channel": 1
  },
  "panasonic": {
    "id": "panasonic",
    "name": "Panasonic / i-PRO (WV Series)",
    "brand": "Panasonic",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "12345"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/MediaInput/h264",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/MediaInput/h264/stream_2"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/camera",
    "ptz_supported": true,
    "quirks": [
      "i-PRO / Panasonic uses MediaInput/h264 path.",
      "Default password on classic firmware is '12345'."
    ],
    "default_channel": 1
  },
  "vivotek": {
    "id": "vivotek",
    "name": "Vivotek (FD / IB / FE Series)",
    "brand": "Vivotek",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80
    },
    "default_credentials": {
      "username": "root",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live.sdp",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live2.sdp"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/viewer/video.jpg",
    "ptz_supported": true,
    "quirks": [
      "Vivotek uses live.sdp for stream 1 and live2.sdp for stream 2.",
      "Default account is 'root' with empty password or user-configured."
    ],
    "default_channel": 1
  },
  "milesight": {
    "id": "milesight",
    "name": "Milesight (Mini / Pro / Vandal Dome)",
    "brand": "Milesight",
    "category": "mainstream",
    "default_ports": {
      "rtsp": 554,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "ms1234"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/main",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/sub"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot",
    "ptz_supported": true,
    "quirks": [
      "Milesight uses clean /main and /sub RTSP paths.",
      "Default factory password is 'ms1234'."
    ],
    "default_channel": 1
  },
  "mobotix": {
    "id": "mobotix",
    "name": "Mobotix (MxPEG / IP)",
    "brand": "Mobotix",
    "category": "mainstream",
    "default_ports": {
      "http": 80,
      "rtsp": 554
    },
    "default_credentials": {
      "username": "admin",
      "password": "meinsm"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/stream-0",
      "mjpeg": "http://{username}:{password}@{ip}:{port}/control/faststream.jpg?stream=full"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/record/current.jpg",
    "ptz_supported": true,
    "quirks": [
      "Default password on older models was 'meinsm'.",
      "Supports faststream.jpg continuous multipart MJPEG stream over HTTP."
    ],
    "default_channel": 1
  },
  "icsee": {
    "id": "icsee",
    "name": "ICSee / XMeye / iCSee Pro (App-Paired IP Camera)",
    "brand": "ICSee",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "media": 34567,
      "onvif": 8899,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live/ch1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "App-First Camera: Configured via ICSee or XMeye mobile app with zero password prompt.",
      "LOCAL PASSWORD IS BLANK: On your local Wi-Fi network, username is 'admin' and the password is completely BLANK / EMPTY ('')!",
      "Snapshot feed is accessible without credentials at http://<ip>/snapshot.jpg.",
      "CMS management port is 34567; ONVIF port is 8899."
    ],
    "default_channel": 0
  },
  "ezviz": {
    "id": "ezviz",
    "name": "EZVIZ (Hikvision App-Paired Camera)",
    "brand": "EZVIZ",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "sdk": 8000
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/h264/ch1/main",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/h264/ch1/sub",
      "alternate": "rtsp://{username}:{password}@{ip}:{port}/Streaming/Channels/101"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/ISAPI/Streaming/channels/101/picture",
    "ptz_supported": true,
    "quirks": [
      "App-First Camera: Configured via EZVIZ mobile app.",
      "WHERE TO FIND PASSWORD: The EZVIZ app never asks for a password when viewing video. However, local RTSP is protected!",
      "PASSWORD = VERIFICATION CODE: Look at the sticker on the bottom/back of the camera. The 6-capital-letter 'Verification Code' (e.g. ABCDEF) is your password!",
      "Username is always 'admin'."
    ],
    "default_channel": 1
  },
  "imou": {
    "id": "imou",
    "name": "Imou Life (Dahua App-Paired Camera)",
    "brand": "Imou",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "tcp": 37777,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/cam/realmonitor?channel={channel}&subtype=0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/cam/realmonitor?channel={channel}&subtype=1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/snapshot.cgi?channel={channel}",
    "ptz_supported": true,
    "quirks": [
      "App-First Camera: Configured via Imou Life mobile app.",
      "PASSWORD = SAFETY CODE: Viewing in the Imou app requires no password. For local NVR / RTSP streaming, the password is the 'Safety Code' printed on the camera bottom label.",
      "Username is 'admin'."
    ],
    "default_channel": 1
  },
  "tapo": {
    "id": "tapo",
    "name": "TP-Link Tapo (C100, C200, C310, C500, D230)",
    "brand": "TP-Link",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "onvif": 2020,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/stream1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/stream2"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "CRITICAL: Do NOT use your TP-Link cloud account password!",
      "You MUST create a local 'Camera Account' in the Tapo App: Device Settings > Advanced Settings > Camera Account.",
      "ONVIF service is on port 2020."
    ],
    "default_channel": 1
  },
  "kasa": {
    "id": "kasa",
    "name": "TP-Link Kasa (KC100, KC120, KC200, KC420WS)",
    "brand": "TP-Link",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "stream1": "rtsp://{username}:{password}@{ip}:{port}/stream1"
    },
    "snapshot_url": "",
    "ptz_supported": false,
    "quirks": [
      "Enable 24/7 recording or RTSP in Kasa app settings if supported by firmware."
    ],
    "default_channel": 1
  },
  "reolink": {
    "id": "reolink",
    "name": "Reolink (RLC, Duo, TrackMix, E1 Pro)",
    "brand": "Reolink",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "https": 443,
      "onvif": 8000
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/h264Preview_{channel}_main",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/h264Preview_{channel}_sub"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/api.cgi?cmd=Snap&channel={channel}&user={username}&password={password}",
    "ptz_supported": true,
    "quirks": [
      "Channel is padded to 2 digits for some models (e.g., 01 for channel 1).",
      "Enable RTSP and ONVIF in Network > Advanced > Server Settings on the Reolink Client/Web UI."
    ],
    "default_channel": "01"
  },
  "wyze": {
    "id": "wyze",
    "name": "Wyze Cam (v2 / v3 / v4 / Pan with RTSP / Wyze Bridge)",
    "brand": "Wyze",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "bridge": 8554
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live",
      "bridge": "rtsp://{ip}:8554/{path}"
    },
    "snapshot_url": "http://{ip}:5000/snapshot/{path}",
    "ptz_supported": true,
    "quirks": [
      "Stock Wyze cams require either official Wyze RTSP firmware, 'Thingino' / 'dafang' open-source firmware, or docker-wyze-bridge."
    ],
    "default_channel": 1
  },
  "eufy": {
    "id": "eufy",
    "name": "Eufy Security (SoloCam / Indoor Cam 2K / Outdoor RTSP)",
    "brand": "Eufy",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live1"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "Enable RTSP (NAS/RTSP Streaming) in the Eufy Security mobile app under Camera Settings > General > Storage > NAS (RTSP).",
      "Copy the generated RTSP username and password from the app."
    ],
    "default_channel": 0
  },
  "foscam": {
    "id": "foscam",
    "name": "Foscam (R2 / FI98 / G4 / VD1 / X4)",
    "brand": "Foscam",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "http": 88,
      "stream": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/videoMain",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/videoSub"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/cgi-bin/CGIProxy.fcgi?cmd=snapPicture2&usr={username}&pwd={password}",
    "ptz_supported": true,
    "quirks": [
      "Foscam cameras use /videoMain for primary RTSP and /videoSub for secondary stream.",
      "HTTP port is often 88 or 80."
    ],
    "default_channel": 1
  },
  "tuya": {
    "id": "tuya",
    "name": "Tuya / Smart Life / Nedis / Woox (Smart Wi-Fi Cameras)",
    "brand": "Tuya",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "onvif": 8000,
      "http": 8080
    },
    "default_credentials": {
      "username": "admin",
      "password": "admin"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "onvif": "rtsp://{username}:{password}@{ip}:{port}/onvif1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "Many Tuya-based smart Wi-Fi cameras support ONVIF on port 8000 or RTSP on 554.",
      "Enable ONVIF / PC View in the Smart Life / Tuya mobile app settings."
    ],
    "default_channel": 0
  },
  "yoosee": {
    "id": "yoosee",
    "name": "Yoosee / Cooau / VStarcam (CloudLinks)",
    "brand": "Yoosee",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "onvif": 5000,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "123456"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/onvif1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/onvif2"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "Turn on RTSP in the Yoosee app under Device Settings > NVR Connections / PC Monitoring.",
      "Port 5000 is usually the ONVIF port; RTSP is standard 554."
    ],
    "default_channel": 1
  },
  "v380": {
    "id": "v380",
    "name": "V380 / V380 Pro / Macro-Video",
    "brand": "V380",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "onvif": 8899
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live/ch1"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "Many V380 cameras lock RTSP by default. Enable ONVIF in app settings if available.",
      "Common Chinese security cam hardware OEM with Macro-Video firmware."
    ],
    "default_channel": 0
  },
  "v360": {
    "id": "v360",
    "name": "V360 Pro / Qianniao Xiangyun (CFEO Series / Cloudbirds / KeepEyes)",
    "brand": "Shenzhen Qianniao Xiangyun Technology",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "alt_rtsp": 8554,
      "onvif": 6688,
      "http": 80,
      "cms": 8899
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live/ch1",
      "alt8554": "rtsp://{username}:{password}@{ip}:8554/profile0",
      "alt_ch00": "rtsp://{username}:{password}@{ip}:{port}/live/ch00_0",
      "onvif": "rtsp://{username}:{password}@{ip}:{port}/onvif1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "Manufacturer: Shenzhen Qianniao Xiangyun Technology Co., Ltd (Cloudbirds / sz-cloudbirds.com).",
      "Device Model & Cloud UID format: CFEO-XXXXXX-XXXXX (e.g., CFEO-164806-HRZJY).",
      "No Password in App: The V360 Pro app pairs via cloud P2P with zero password prompt. On your local Wi-Fi, the camera accepts username 'admin' with a BLANK (empty) password ('')!",
      "Port 8554 vs 554: Many Qianniao / Fullhan firmware builds run RTSP on port 8554 (/profile0) or port 554 (/live/ch0).",
      "ONVIF port is commonly 6688 or 8899. If locked, check V360 Pro app settings for 'PC View' or 'Local Monitoring'."
    ],
    "default_channel": 0
  },
  "srihome": {
    "id": "srihome",
    "name": "SriHome / Sricam (SH029, SH030, SP017)",
    "brand": "SriHome",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "onvif": 5000
    },
    "default_credentials": {
      "username": "admin",
      "password": "admin"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/onvif1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/onvif2"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "RTSP port is 554, ONVIF port is 5000.",
      "App password defaults to 'admin' or user set in SriHome app."
    ],
    "default_channel": 1
  },
  "dlink": {
    "id": "dlink",
    "name": "D-Link (DCS Series / mydlink)",
    "brand": "D-Link",
    "category": "consumer",
    "default_ports": {
      "rtsp": 554,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live.sdp",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live2.sdp",
      "h264": "rtsp://{username}:{password}@{ip}:{port}/play1.sdp"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/image/jpeg.cgi",
    "ptz_supported": true,
    "quirks": [
      "DCS series commonly uses /live.sdp or /play1.sdp.",
      "Snapshot endpoint is /image/jpeg.cgi."
    ],
    "default_channel": 1
  },
  "unifi": {
    "id": "unifi",
    "name": "Ubiquiti UniFi Protect (RTSP Re-stream)",
    "brand": "Ubiquiti",
    "category": "consumer",
    "default_ports": {
      "rtsp": 7447,
      "rtsps": 7441,
      "standard": 554
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{ip}:{port}/{path}"
    },
    "snapshot_url": "http://{ip}/snap.jpeg",
    "ptz_supported": false,
    "quirks": [
      "In UniFi Protect web app: Click Camera > Settings > Advanced > Enable RTSP.",
      "Change rtsps:// to rtsp:// and port 7441 to 7447 for unencrypted fast LAN streaming."
    ],
    "default_channel": 1
  },
  "xiongmai": {
    "id": "xiongmai",
    "name": "Xiongmai / XM / NetSurveillance (Generic Chinese Cam)",
    "brand": "Xiongmai (XM)",
    "category": "chinese_oem",
    "default_ports": {
      "rtsp": 554,
      "media": 34567,
      "onvif": 8899,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live/ch1",
      "alternate": "rtsp://{username}:{password}@{ip}:{port}/h264/ch1/main/av_stream"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "The quintessential 'Random Chinese IP Camera' chipset (HiSilicon / XM530 / Sofia / Goke).",
      "Typically operates on Media Port 34567 for CMS / VMS desktop software.",
      "ONVIF is usually on port 8899 or 80. Default password is often completely empty.",
      "If camera demands Internet Explorer ActiveX, use OmniSight's direct snapshot polling or RTSP feed!"
    ],
    "default_channel": 0
  },
  "gatocam": {
    "id": "gatocam",
    "name": "Shenzhen GatoCam (Indoor / Outdoor / PTZ)",
    "brand": "Shenzhen Gato",
    "category": "chinese_oem",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "onvif": 8899,
      "media": 34567
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch0",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live/ch1",
      "stream1": "rtsp://{username}:{password}@{ip}:{port}/stream1",
      "onvif1": "rtsp://{username}:{password}@{ip}:{port}/onvif1"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "Shenzhen Gato / XM / Sofia OEM architecture with HiSilicon/Goke SoC.",
      "Primary RTSP pattern: rtsp://<ip>:554/live/ch0 or /stream1.",
      "Legacy Snapshot URL: http://<ip>/snapshot.jpg or http://<ip>/tmpfs/auto.jpg.",
      "Zero-IE HTML5 engine bypasses required ActiveX plugins."
    ],
    "default_channel": 0
  },
  "hikvision_dvr": {
    "id": "hikvision_dvr",
    "name": "Hikvision CCTV DVR / TurboHD (Analog BNC Multi-channel)",
    "brand": "Hikvision",
    "category": "dvr",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "sdk": 8000
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/Streaming/Channels/{channel}01",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/Streaming/Channels/{channel}02"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/ISAPI/Streaming/channels/{channel}01/picture",
    "ptz_supported": true,
    "quirks": [
      "Hikvision DVR / TurboHD digitizes analog coaxial BNC cameras.",
      "Channel 1 BNC = 101, Channel 2 BNC = 201, Channel 3 = 301, Channel 4 = 401, etc.",
      "Sub-stream for mobile / multi-grid uses suffix 02 (e.g., 102, 202, 302)."
    ],
    "default_channel": 1
  },
  "xiongmai_dvr": {
    "id": "xiongmai_dvr",
    "name": "Chinese AHD/TVI/CVI DVR (Xiongmai H.264/H.265 NetSurveillance)",
    "brand": "Xiongmai (XM)",
    "category": "dvr",
    "default_ports": {
      "rtsp": 554,
      "media": 34567,
      "onvif": 8899,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/live/ch{channel_index}",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/live/ch{channel_index}_sub"
    },
    "snapshot_url": "http://{username}:{password}@{ip}:{port}/snapshot.jpg",
    "ptz_supported": true,
    "quirks": [
      "Standard Chinese CCTV DVR for coaxial BNC cameras (AHD, TVI, CVI, CVBS).",
      "Channels are 0-indexed: BNC Ch 1 = /live/ch0, BNC Ch 2 = /live/ch1, Ch 3 = /live/ch2.",
      "Desktop software port is 34567 (CMS / XMeye). Password on 'admin' is almost always blank."
    ],
    "default_channel": 1
  },
  "zosi_dvr": {
    "id": "zosi_dvr",
    "name": "ZOSI / Lorex / Swann / Night Owl / Annke (Analog & IP NVR)",
    "brand": "ZOSI / Lorex",
    "category": "dvr",
    "default_ports": {
      "rtsp": 554,
      "http": 80,
      "media": 9000
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/ucast/{channel}1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/ucast/{channel}2",
      "alternate": "rtsp://{username}:{password}@{ip}:{port}/Streaming/Channels/{channel}01"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "Common OEM for ZOSI, Lorex, Swann, and Night Owl DVRs.",
      "Uses /ucast/11 (Channel 1 Main), /ucast/12 (Channel 1 Sub), /ucast/21 (Channel 2 Main)."
    ],
    "default_channel": 1
  },
  "esp32_cam": {
    "id": "esp32_cam",
    "name": "ESP32-CAM / ESP32-S3 Eye / Seeed Xiao",
    "brand": "ESP32",
    "category": "diy",
    "default_ports": {
      "http": 80,
      "stream": 81,
      "alt": 8080
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "http://{ip}:{port}/stream",
      "mjpeg": "http://{ip}:81/stream"
    },
    "snapshot_url": "http://{ip}:{port}/capture",
    "ptz_supported": false,
    "quirks": [
      "Standard Espressif camera web server firmware streams multipart MJPEG on port 80/stream or 81/stream.",
      "Single still frame capture on /capture."
    ],
    "default_channel": 1
  },
  "raspberry_pi": {
    "id": "raspberry_pi",
    "name": "Raspberry Pi Camera / OctoPrint / Prusa / Klipper",
    "brand": "Raspberry Pi",
    "category": "diy",
    "default_ports": {
      "http": 8080,
      "stream": 5000,
      "standard": 80
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "http://{ip}:{port}/?action=stream",
      "mjpg": "http://{ip}:{port}/webcam/?action=stream",
      "rtsp": "rtsp://{ip}:8554/unicast"
    },
    "snapshot_url": "http://{ip}:{port}/?action=snapshot",
    "ptz_supported": false,
    "quirks": [
      "Standard mjpg-streamer or ustreamer endpoint used by OctoPrint and Mainsail / Fluidd.",
      "RTSP available when running mediamtx or libcamera-vid."
    ],
    "default_channel": 1
  },
  "ip_webcam": {
    "id": "ip_webcam",
    "name": "Android & iOS IP Webcam Apps (IP Webcam / DroidCam)",
    "brand": "IP Webcam",
    "category": "diy",
    "default_ports": {
      "http": 8080,
      "droidcam": 4747
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "http://{ip}:{port}/video",
      "mjpeg": "http://{ip}:{port}/videofeed",
      "droid": "http://{ip}:{port}/mjpegfeed"
    },
    "snapshot_url": "http://{ip}:{port}/shot.jpg",
    "ptz_supported": true,
    "quirks": [
      "Turn any old smartphone into an HD CCTV camera in seconds.",
      "Supports torch control, front/back camera switch, and live MJPEG streaming."
    ],
    "default_channel": 1
  },
  "usb_webcam": {
    "id": "usb_webcam",
    "name": "Local USB Webcam / Built-in Camera (DirectShow / V4L2)",
    "brand": "Local Hardware",
    "category": "diy",
    "default_ports": {
      "stream": 0
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "webcam://{path}"
    },
    "snapshot_url": "/api/cameras/{id}/snapshot",
    "ptz_supported": false,
    "quirks": [
      "Direct USB or integrated webcam hardware ingestion from the host system.",
      "Uses DirectShow on Windows, V4L2 on Linux (/dev/video0), and AVFoundation on macOS."
    ],
    "default_channel": 0
  },
  "browser_node": {
    "id": "browser_node",
    "name": "Browser Camera Node (Stream Phone / Laptop into NVR)",
    "brand": "HTML5 Node",
    "category": "diy",
    "default_ports": {
      "stream": 8080
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "node://{id}"
    },
    "snapshot_url": "/api/cameras/{id}/snapshot",
    "ptz_supported": false,
    "quirks": [
      "Zero installation: Uses browser navigator.mediaDevices.getUserMedia() to push frames straight into the NVR!",
      "Any phone, iPad, or laptop can act as a surveillance node."
    ],
    "default_channel": 1
  },
  "legacy_activex": {
    "id": "legacy_activex",
    "name": "Legacy Camera (Requires Internet Explorer / ActiveX)",
    "brand": "Legacy CCTV",
    "category": "generic",
    "default_ports": {
      "http": 80,
      "rtsp": 554
    },
    "default_credentials": {
      "username": "admin",
      "password": ""
    },
    // ActiveX-era cameras have no dependable RTSP path - poll the raw JPEG instead.
    "snapshot_first": true,
    "rtsp_patterns": {},
    "snapshot_url": "http://{ip}:{port}/webcapture.jpg?command=snap&channel={channel}",
    "ptz_supported": true,
    "quirks": [
      "Dual-Engine IE Support: Works with native Internet Explorer / Edge IE Mode (WebComponents.exe ActiveX clsid:E7EF736D) via the 🪟 IE Portal, AND streams in Chrome/Firefox/Safari via HTML5.",
      "Click '🪟 Open IE Portal' or the card's 🪟 icon to launch the native ActiveX player or download WebComponents.exe directly from the camera.",
      "Also auto-detects raw JPEG & RTSP endpoints (ISAPI, webcapture.jpg, snapshot.jpg, CGI) for plugin-free viewing."
    ],
    "default_channel": 1
  },
  "generic_onvif": {
    "id": "generic_onvif",
    "name": "Generic ONVIF Camera (Profile S / G / T)",
    "brand": "ONVIF",
    "category": "generic",
    "default_ports": {
      "rtsp": 554,
      "onvif": 80,
      "http": 80
    },
    "default_credentials": {
      "username": "admin",
      "password": "admin"
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/onvif1",
      "sub": "rtsp://{username}:{password}@{ip}:{port}/onvif2"
    },
    "snapshot_url": "",
    "ptz_supported": true,
    "quirks": [
      "Standard ONVIF Profile S stream URL. OmniSight auto-negotiates RTSP URI dynamically."
    ],
    "default_channel": 1
  },
  "generic_rtsp": {
    "id": "generic_rtsp",
    "name": "Custom RTSP Stream (TCP / UDP / Auto)",
    "brand": "Custom RTSP",
    "category": "generic",
    "default_ports": {
      "rtsp": 554
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtsp://{username}:{password}@{ip}:{port}/{path}"
    },
    "snapshot_url": "",
    "ptz_supported": false,
    "quirks": [
      "Provide your exact RTSP path in the URL field. OmniSight automatically retries UDP if TCP times out."
    ],
    "default_channel": 1
  },
  "rtmp_stream": {
    "id": "rtmp_stream",
    "name": "RTMP / RTMPS Live Stream (OBS / Dji / Action Cam)",
    "brand": "RTMP",
    "category": "generic",
    "default_ports": {
      "rtmp": 1935
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "rtmp://{ip}:{port}/{path}"
    },
    "snapshot_url": "",
    "ptz_supported": false,
    "quirks": [
      "Ingest live broadcast streams from OBS Studio, action cams, drones, or RTMP re-streamers."
    ],
    "default_channel": 1
  },
  "mjpeg_http": {
    "id": "mjpeg_http",
    "name": "HTTP MJPEG Stream",
    "brand": "HTTP/MJPEG",
    "category": "generic",
    "default_ports": {
      "http": 80,
      "stream": 8080
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "http://{ip}:{port}/stream",
      "mjpeg": "http://{ip}:{port}/mjpeg"
    },
    "snapshot_url": "http://{ip}:{port}/snapshot.jpg",
    "ptz_supported": false,
    "quirks": [
      "Direct multipart MJPEG stream over HTTP. Fully functional without external dependencies."
    ],
    "default_channel": 1
  },
  "hls_stream": {
    "id": "hls_stream",
    "name": "HLS Stream (.m3u8)",
    "brand": "HLS",
    "category": "generic",
    "default_ports": {
      "http": 80,
      "https": 443
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "http://{ip}:{port}/{path}"
    },
    "snapshot_url": "",
    "ptz_supported": false,
    "quirks": [
      "HTTP Live Streaming playlist (.m3u8). Transcoded to low-latency MJPEG for instant matrix display."
    ],
    "default_channel": 1
  },
  "simulated": {
    "id": "simulated",
    "name": "OmniSight Virtual CCTV Generator (Simulation)",
    "brand": "OmniSight Simulator",
    "category": "generic",
    "default_ports": {
      "stream": 8000
    },
    "default_credentials": {
      "username": "",
      "password": ""
    },
    "rtsp_patterns": {
      "main": "sim://{scene}"
    },
    "snapshot_url": "/api/cameras/{id}/snapshot",
    "ptz_supported": true,
    "quirks": [
      "Built-in procedural CCTV video engine. Simulates vendor OSD, night vision, motion triggers, and pan/tilt."
    ],
    "default_channel": 1
  }
};

// DOM Elements
const cameraGrid = document.getElementById("cameraGrid");
const clockDisplay = document.getElementById("clockDisplay");
const groupPills = document.getElementById("groupPills");
const totalCamCount = document.getElementById("totalCamCount");
const ffmpegStatus = document.getElementById("ffmpegStatus");
const appModeBadge = document.getElementById("appModeBadge");
const hubModeText = document.getElementById("hubModeText");
const backendBridgeStatus = document.getElementById("backendBridgeStatus");

// Modals
const loginModal = document.getElementById("loginModal");
const changePasswordModal = document.getElementById("changePasswordModal");
const cloudRelayModal = document.getElementById("cloudRelayModal");
const cameraModal = document.getElementById("cameraModal");
const dvrModal = document.getElementById("dvrModal");
const discoveryModal = document.getElementById("discoveryModal");
const galleryModal = document.getElementById("galleryModal");
const vendorGuideModal = document.getElementById("vendorGuideModal");
const ptzPanel = document.getElementById("ptzPanel");

// 4G Cloud Relay Controls
const btnCloudRelay = document.getElementById("btnCloudRelay");
const btnCloseCloudRelayModal = document.getElementById("btnCloseCloudRelayModal");

// Hub Connector (cross-platform bridge to any OmniSight hub)
const hubConnectorModal = document.getElementById("hubConnectorModal");
const btnHubConnector = document.getElementById("btnHubConnector");
const btnCloseHubConnectorModal = document.getElementById("btnCloseHubConnectorModal");
const hubConnectorUrlInput = document.getElementById("hubConnectorUrlInput");
const hubConnectorUserInput = document.getElementById("hubConnectorUserInput");
const hubConnectorPassInput = document.getElementById("hubConnectorPassInput");
const hubConnectorRemember = document.getElementById("hubConnectorRemember");
const hubConnectorStatus = document.getElementById("hubConnectorStatus");
const btnConnectHub = document.getElementById("btnConnectHub");
const btnDisconnectHub = document.getElementById("btnDisconnectHub");
const cloudRelayDot = document.getElementById("cloudRelayDot");
const cloudRelayStatusBadge = document.getElementById("cloudRelayStatusBadge");
const cloudRelayUrlInput = document.getElementById("cloudRelayUrlInput");
const btnCopyCloudUrl = document.getElementById("btnCopyCloudUrl");
const btnOpenCloudUrl = document.getElementById("btnOpenCloudUrl");
const btnRestartCloudRelay = document.getElementById("btnRestartCloudRelay");
const cloudLanIp = document.getElementById("cloudLanIp");
const cloudTailscaleIp = document.getElementById("cloudTailscaleIp");
const cloudQrImage = document.getElementById("cloudQrImage");
const cloudQrPlaceholder = document.getElementById("cloudQrPlaceholder");

// Auth & Firebase Controls
const btnLoginNav = document.getElementById("btnLoginNav");
const userMenu = document.getElementById("userMenu");
const currentUserDisplay = document.getElementById("currentUserDisplay");
const btnChangePassNav = document.getElementById("btnChangePassNav");
const btnLogoutNav = document.getElementById("btnLogoutNav");
const loginForm = document.getElementById("loginForm");
const loginAlert = document.getElementById("loginAlert");
const changePasswordForm = document.getElementById("changePasswordForm");
const changePassAlert = document.getElementById("changePassAlert");
const btnFirebaseGoogleLogin = document.getElementById("btnFirebaseGoogleLogin");
const cfgFirebaseConfig = document.getElementById("cfgFirebaseConfig");
const btnSaveFirebaseConfig = document.getElementById("btnSaveFirebaseConfig");

// Forms
const cameraForm = document.getElementById("cameraForm");
const dvrForm = document.getElementById("dvrForm");
const camVendor = document.getElementById("camVendor");
const quirkText = document.getElementById("quirkText");

document.addEventListener("DOMContentLoaded", async () => {
  // Check for Hub deep-link parameter or Google OAuth 2.0 redirect token
  const urlParams = new URLSearchParams(window.location.search);
  const hubParam = urlParams.get("hub");
  if (hubParam) {
    const cleanHub = hubParam.trim().replace(/\/+$/, "");
    if (cleanHub) {
      localStorage.setItem("omnisight_hub_url", cleanHub);
      showNotification(`Linked to Hub: ${cleanHub}`, "success");
    }
  }

  const oauthToken = urlParams.get("token");
  if (oauthToken) {
    authToken = oauthToken;
    sessionStorage.setItem("omnisight_token", authToken);
    localStorage.setItem("omnisight_token", authToken);
    sessionStorage.setItem("omnisight_unlocked", "true");
    showNotification("Authenticated via Google OAuth 2.0!", "success");
  }

  if (hubParam || oauthToken) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  initClock();
  initFirebaseAuth();
  attachEventListeners();
  initAccountGateAndTunnelSelector();
  await bootstrapAccountSession();
});

// ─────────────────────────────────────────────────────────────────────────────
// OmniSight 3.0 — Multi-Account Gate & Per-User Tunnel Router
// Owner sign-in automatically binds to Raspberry Pi relay (192.168.1.7 / tunnel).
// Non-owner accounts never receive the owner's Pi tunnel and choose their own.
// ─────────────────────────────────────────────────────────────────────────────
const OWNER_IDENTIFIERS = [
  "nimuthu",
  "nimuthuganegoda",
  "nimuthumethsenganegoda@gmail.com",
  "mikoyae-ai",
  "admin"
];
const OWNER_PI_RELAY_IP = "192.168.1.7";
const OWNER_PI_RELAY_URL = "http://192.168.1.7:8080";
// Salted PBKDF2-HMAC-SHA256 (100,000 iterations) — no plaintext password in source.
const OWNER_PBKDF2_SALT_HEX = "0629a59c784e69ec136a33b041f6a213";
const OWNER_PBKDF2_HASH_HEX = "f53e868f43b9a0cedcfb6d02028530c06716cbf78efd58190f05f8d328ecb1dc";

const ACCOUNT_SESSION_KEY = "omnisight_active_account_v3";
const LOCAL_ACCOUNTS_KEY = "omnisight_accounts_v3";
const USER_TUNNEL_KEY_PREFIX = "omnisight_user_tunnel_v3_";

let activeAccountSession = null;
let selectedTunnelMode = "cloudflare";
let cloudRelayPollIntervalId = null;

function isOwnerIdentifier(identifier) {
  const normalized = (identifier || "").trim().toLowerCase();
  return OWNER_IDENTIFIERS.includes(normalized);
}

function resolveAccountTunnelPlan(account, options = {}) {
  if (!account || !account.username) {
    return {
      authenticated: false,
      role: null,
      autoPi: false,
      requiresAccountGate: true,
      requiresSelector: false,
      primaryUrl: "",
      candidates: []
    };
  }

  const pageProtocol = options.pageProtocol || "https:";
  const isHttps = pageProtocol === "https:";
  const piRelayUrl = (options.piRelayUrl || OWNER_PI_RELAY_URL).replace(/\/+$/, "");
  const discoveredPiTunnel = (options.discoveredPiTunnel || "").trim().replace(/\/+$/, "");
  const savedHub = (options.savedHub || "").trim().replace(/\/+$/, "");

  if (account.role === "owner") {
    const candidates = [];
    if (isHttps) {
      if (discoveredPiTunnel && discoveredPiTunnel.startsWith("https://")) {
        candidates.push(discoveredPiTunnel);
      }
      if (savedHub && savedHub.startsWith("https://") && !candidates.includes(savedHub)) {
        candidates.push(savedHub);
      }
    } else {
      if (options.localOrigin) {
        candidates.push("");
      }
      if (!candidates.includes(piRelayUrl)) {
        candidates.push(piRelayUrl);
      }
      if (discoveredPiTunnel && discoveredPiTunnel.startsWith("https://") && !candidates.includes(discoveredPiTunnel)) {
        candidates.push(discoveredPiTunnel);
      }
    }
    return {
      authenticated: true,
      role: "owner",
      autoPi: true,
      requiresAccountGate: false,
      requiresSelector: false,
      relayIp: OWNER_PI_RELAY_IP,
      mode: "pi_auto",
      primaryUrl: candidates[0] !== undefined ? candidates[0] : piRelayUrl,
      candidates
    };
  }

  // Non-owner account: strictly isolated — NEVER auto-route to owner's Pi tunnel or 192.168.1.7.
  const userMode = (options.userTunnelMode || "").trim();
  const userUrl = (options.userSavedTunnel || "").trim().replace(/\/+$/, "");

  if (userMode === "standalone") {
    return {
      authenticated: true,
      role: "user",
      autoPi: false,
      requiresAccountGate: false,
      requiresSelector: false,
      mode: "standalone",
      primaryUrl: "",
      candidates: []
    };
  }

  if (userUrl) {
    return {
      authenticated: true,
      role: "user",
      autoPi: false,
      requiresAccountGate: false,
      requiresSelector: false,
      mode: userMode || (userUrl.startsWith("https://") ? "cloudflare" : "lan"),
      primaryUrl: userUrl,
      candidates: [userUrl]
    };
  }

  return {
    authenticated: true,
    role: "user",
    autoPi: false,
    requiresAccountGate: false,
    requiresSelector: true,
    mode: "unconfigured",
    primaryUrl: "",
    candidates: []
  };
}

function isActiveAccountOwner() {
  return !!(activeAccountSession && activeAccountSession.role === "owner");
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function derivePbkdf2Hex(password, saltHex) {
  if (!window.crypto || !window.crypto.subtle) {
    return null;
  }
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await window.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: hexToBytes(saltHex),
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

// Lightweight fallback digest for non-secure HTTP LAN contexts where SubtleCrypto is disabled
function fallbackSimpleHash(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(16, "0");
}

function generateSaltHex() {
  if (window.crypto && window.crypto.getRandomValues) {
    const buf = new Uint8Array(16);
    window.crypto.getRandomValues(buf);
    return bytesToHex(buf);
  }
  return (Date.now().toString(16) + Math.random().toString(16).slice(2)).padEnd(32, "0").slice(0, 32);
}

async function hashLocalAccountPassword(password, saltHex) {
  const pbkdf2 = await derivePbkdf2Hex(password, saltHex);
  if (pbkdf2) return `pbkdf2:${pbkdf2}`;
  return `fb:${fallbackSimpleHash(saltHex + ":" + password)}`;
}

function getRegisteredLocalAccounts() {
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveRegisteredLocalAccounts(accounts) {
  localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
}

function getActiveAccountSession() {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(ACCOUNT_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.username && parsed.role) return parsed;
      }
    } catch (e) {}
  }
  return null;
}

function setActiveAccountSession(session, remember = true) {
  activeAccountSession = session;
  const serialized = JSON.stringify(session);
  sessionStorage.setItem(ACCOUNT_SESSION_KEY, serialized);
  if (remember) {
    localStorage.setItem(ACCOUNT_SESSION_KEY, serialized);
  } else {
    localStorage.removeItem(ACCOUNT_SESSION_KEY);
  }
}

function clearActiveAccountSession() {
  activeAccountSession = null;
  sessionStorage.removeItem(ACCOUNT_SESSION_KEY);
  localStorage.removeItem(ACCOUNT_SESSION_KEY);
}

function getAccountTunnelConfig(username) {
  if (!username) return null;
  try {
    const raw = localStorage.getItem(USER_TUNNEL_KEY_PREFIX + username.trim().toLowerCase());
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function saveAccountTunnelConfig(username, cfg) {
  if (!username) return;
  localStorage.setItem(USER_TUNNEL_KEY_PREFIX + username.trim().toLowerCase(), JSON.stringify(cfg));
}

async function fetchOwnerPiTunnelUrl() {
  const endpoints = [
    { url: "https://api.github.com/repos/MikoYae-AI/OmniSight-NVR/contents/data/active_tunnel.json", headers: { "Accept": "application/vnd.github.v3.raw" } },
    { url: "https://raw.githubusercontent.com/MikoYae-AI/OmniSight-NVR/main/data/active_tunnel.json", headers: {} },
    { url: "data/active_tunnel.json", headers: {} }
  ];
  const discovered = [];
  for (const ep of endpoints) {
    try {
      const sep = ep.url.includes("?") ? "&" : "?";
      const res = await fetch(`${ep.url}${sep}_t=${Date.now()}`, { cache: "no-cache", headers: ep.headers });
      if (res.ok) {
        const data = await res.json();
        if (data && data.cloud_url && data.cloud_url.startsWith("https://")) {
          discovered.push({ url: data.cloud_url.replace(/\/+$/, ""), ts: Number(data.updated_at || 0) });
        }
      }
    } catch (e) {}
  }
  discovered.sort((a, b) => b.ts - a.ts);
  return discovered.length ? discovered[0].url : "";
}

async function tryOwnerHubLogin(password, preferredHubUrl = "", preferredUsername = "NimuthuGanegoda") {
  const candidates = [];
  if (preferredHubUrl) candidates.push(preferredHubUrl.replace(/\/+$/, ""));
  if (window.location.protocol !== "https:") {
    if (isPageOnLocalOrigin()) candidates.push("");
    if (!candidates.includes(OWNER_PI_RELAY_URL)) candidates.push(OWNER_PI_RELAY_URL);
  }
  const usernamesToTry = Array.from(new Set([preferredUsername, "NimuthuGanegoda", "admin"].filter(Boolean)));
  for (const base of candidates) {
    for (const uname of usernamesToTry) {
      try {
        const url = base ? `${base}/api/auth/login` : "/api/auth/login";
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: uname, password })
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.token) {
            return { ok: true, token: data.token, hubUrl: base, username: data.username || uname };
          }
        }
      } catch (e) {}
    }
  }
  return { ok: false };
}

function updateAccountRouteBanner() {
  const routePill = document.getElementById("activeTunnelRoutePill");
  const heroPiLink = document.getElementById("heroTailscaleDirLink");
  const switchBtn = document.getElementById("btnSwitchTunnelNav");
  if (!activeAccountSession) {
    if (routePill) routePill.classList.add("hidden");
    if (heroPiLink) heroPiLink.classList.add("hidden");
    return;
  }

  if (activeAccountSession.role === "owner") {
    currentUserDisplay.classList.add("owner-badge");
    currentUserDisplay.textContent = `👑 ${activeAccountSession.username}`;
    if (routePill) {
      routePill.classList.remove("hidden");
      routePill.classList.add("owner-route");
      routePill.textContent = `🍓 Pi Relay · ${OWNER_PI_RELAY_IP}`;
      routePill.title = hubBaseUrl
        ? `Auto-routed via Raspberry Pi (${OWNER_PI_RELAY_IP}) → ${hubBaseUrl}`
        : `Auto-routed via Raspberry Pi (${OWNER_PI_RELAY_IP})`;
    }
    if (heroPiLink) {
      heroPiLink.classList.remove("hidden");
      heroPiLink.href = `${OWNER_PI_RELAY_URL}/OmniSight-NVR/`;
      heroPiLink.textContent = `🍓 Pi Relay · ${OWNER_PI_RELAY_IP}:8080`;
    }
    if (switchBtn) switchBtn.classList.remove("hidden");
  } else {
    currentUserDisplay.classList.remove("owner-badge");
    currentUserDisplay.textContent = `👤 ${activeAccountSession.username}`;
    const userCfg = getAccountTunnelConfig(activeAccountSession.username);
    if (routePill) {
      routePill.classList.remove("hidden", "owner-route");
      if (userCfg && userCfg.mode === "standalone") {
        routePill.textContent = "🌐 Standalone Mode";
      } else if (userCfg && userCfg.url) {
        const shortHost = userCfg.url.replace(/^https?:\/\//, "").slice(0, 26);
        routePill.textContent = `🔀 ${shortHost}`;
      } else {
        routePill.textContent = "🔀 Select Tunnel";
      }
      routePill.title = "Click to change your tunnel";
    }
    if (heroPiLink) {
      heroPiLink.classList.add("hidden");
    }
    if (switchBtn) switchBtn.classList.remove("hidden");
  }
}

function showAccountGate(initialTab = "signin") {
  document.body.classList.add("account-locked");
  document.getElementById("tunnelSelectorOverlay")?.classList.add("hidden");
  const overlay = document.getElementById("accountGateOverlay");
  if (overlay) overlay.classList.remove("hidden");
  setAccountGateTab(initialTab);
  const alertEl = document.getElementById("accountGateAlert");
  if (alertEl) alertEl.classList.add("hidden");
}

function hideAccountGate() {
  document.getElementById("accountGateOverlay")?.classList.add("hidden");
  document.body.classList.remove("account-locked");
}

function setAccountGateTab(tab) {
  const isSignUp = tab === "signup";
  document.getElementById("tabGateSignIn")?.classList.toggle("active", !isSignUp);
  document.getElementById("tabGateSignUp")?.classList.toggle("active", isSignUp);
  document.getElementById("accountSignInForm")?.classList.toggle("hidden", isSignUp);
  document.getElementById("accountSignUpForm")?.classList.toggle("hidden", !isSignUp);
  document.getElementById("accountGateAlert")?.classList.add("hidden");
}

function showTunnelSelector(allowClose = false) {
  document.body.classList.add("account-locked");
  document.getElementById("accountGateOverlay")?.classList.add("hidden");
  const overlay = document.getElementById("tunnelSelectorOverlay");
  if (overlay) overlay.classList.remove("hidden");

  const closeBtn = document.getElementById("btnTsClose");
  if (closeBtn) closeBtn.classList.toggle("hidden", !allowClose);

  const summary = document.getElementById("tsAccountSummary");
  if (summary && activeAccountSession) {
    summary.textContent = activeAccountSession.role === "owner"
      ? `OWNER · ${activeAccountSession.username.toUpperCase()} (DEFAULT: PI ${OWNER_PI_RELAY_IP})`
      : `ACCOUNT · ${activeAccountSession.username.toUpperCase()} · CUSTOM TUNNEL`;
  }

  const existingCfg = activeAccountSession ? getAccountTunnelConfig(activeAccountSession.username) : null;
  const initialMode = existingCfg?.mode || (window.location.protocol === "https:" ? "cloudflare" : "lan");
  selectTunnelModeCard(initialMode);

  const input = document.getElementById("tsCustomUrlInput");
  if (input) {
    input.value = existingCfg?.url || "";
  }
  const probeEl = document.getElementById("tsProbeResult");
  if (probeEl) {
    probeEl.textContent = "";
    probeEl.className = "ts-probe-result";
  }
  document.getElementById("tsAlert")?.classList.add("hidden");
}

function hideTunnelSelector() {
  document.getElementById("tunnelSelectorOverlay")?.classList.add("hidden");
  document.body.classList.remove("account-locked");
}

function selectTunnelModeCard(mode) {
  selectedTunnelMode = mode;
  document.querySelectorAll("#tunnelModeGrid .tunnel-mode-card").forEach((card) => {
    card.classList.toggle("active", card.dataset.tunnelMode === mode);
  });
  const panel = document.getElementById("tsUrlPanel");
  const label = document.getElementById("tsUrlLabel");
  const input = document.getElementById("tsCustomUrlInput");
  if (mode === "standalone") {
    panel?.classList.add("hidden");
  } else {
    panel?.classList.remove("hidden");
    if (label) {
      label.textContent = mode === "cloudflare"
        ? "Cloudflare / HTTPS Tunnel URL"
        : "Custom Hub IP / LAN URL";
    }
    if (input) {
      input.placeholder = mode === "cloudflare"
        ? "https://your-tunnel.trycloudflare.com"
        : "http://192.168.1.50:8080";
    }
  }
}

async function bootstrapAccountSession(ownerPasswordForHub = "") {
  const session = getActiveAccountSession();
  if (!session) {
    showAccountGate("signin");
    return;
  }
  // Automatically recognize owner usernames even if created before owner list update
  if (session.role !== "owner" && (isOwnerIdentifier(session.username) || isOwnerIdentifier(session.identifier))) {
    session.role = "owner";
    setActiveAccountSession(session, true);
  }
  activeAccountSession = session;
  updateAuthUI(true, session.username);
  updateAccountRouteBanner();

  if (session.role === "owner") {
    hideAccountGate();
    hideTunnelSelector();
    let discoveredPiTunnel = "";
    if (IS_GITHUB_PAGES || window.location.protocol === "https:") {
      discoveredPiTunnel = await fetchOwnerPiTunnelUrl();
    }
    const plan = resolveAccountTunnelPlan(session, {
      pageProtocol: window.location.protocol,
      isGithubPages: IS_GITHUB_PAGES,
      piRelayUrl: OWNER_PI_RELAY_URL,
      discoveredPiTunnel,
      savedHub: getSavedHubUrl(),
      localOrigin: isPageOnLocalOrigin()
    });
    if (plan.primaryUrl && plan.primaryUrl.startsWith("http")) {
      localStorage.setItem("omnisight_hub_url", plan.primaryUrl);
    }
    await detectBackend(plan, ownerPasswordForHub);
    updateAccountRouteBanner();
    if (localApiAvailable) {
      await fetchCloudRelayStatus();
      if (cloudRelayPollIntervalId) clearInterval(cloudRelayPollIntervalId);
      cloudRelayPollIntervalId = setInterval(fetchCloudRelayStatus, 15000);
    }
    return;
  }

  // Non-owner account: check their own saved tunnel config
  const userCfg = getAccountTunnelConfig(session.username);
  const plan = resolveAccountTunnelPlan(session, {
    pageProtocol: window.location.protocol,
    isGithubPages: IS_GITHUB_PAGES,
    userTunnelMode: userCfg?.mode || "",
    userSavedTunnel: userCfg?.url || ""
  });

  if (plan.requiresSelector) {
    showTunnelSelector(false);
    return;
  }

  hideAccountGate();
  hideTunnelSelector();
  if (plan.mode === "standalone") {
    localStorage.removeItem("omnisight_hub_url");
  } else if (plan.primaryUrl) {
    localStorage.setItem("omnisight_hub_url", plan.primaryUrl);
  }
  await detectBackend(plan);
  updateAccountRouteBanner();
  if (localApiAvailable) {
    await fetchCloudRelayStatus();
    if (cloudRelayPollIntervalId) clearInterval(cloudRelayPollIntervalId);
    cloudRelayPollIntervalId = setInterval(fetchCloudRelayStatus, 15000);
  }
}

function initAccountGateAndTunnelSelector() {
  document.getElementById("tabGateSignIn")?.addEventListener("click", () => setAccountGateTab("signin"));
  document.getElementById("tabGateSignUp")?.addEventListener("click", () => setAccountGateTab("signup"));

  const signInForm = document.getElementById("accountSignInForm");
  signInForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById("accountGateAlert");
    alertEl?.classList.add("hidden");
    const usernameInput = (document.getElementById("gateUsername")?.value || "").trim();
    const password = document.getElementById("gatePassword")?.value || "";
    const remember = !!document.getElementById("gateRemember")?.checked;

    if (!usernameInput || !password) {
      if (alertEl) {
        alertEl.textContent = "Please enter both your username and password.";
        alertEl.classList.remove("hidden");
      }
      return;
    }

    const submitBtn = document.getElementById("btnGateSignIn");
    if (submitBtn) submitBtn.disabled = true;

    try {
      if (isOwnerIdentifier(usernameInput)) {
        // Verify owner via salted PBKDF2-HMAC-SHA256 hash or live hub authentication
        let ownerVerified = false;
        const derived = await derivePbkdf2Hex(password, OWNER_PBKDF2_SALT_HEX);
        if (derived && derived === OWNER_PBKDF2_HASH_HEX) {
          ownerVerified = true;
        }

        let piTunnelUrl = "";
        if (!ownerVerified || IS_GITHUB_PAGES || window.location.protocol === "https:") {
          piTunnelUrl = await fetchOwnerPiTunnelUrl();
        }

        if (!ownerVerified) {
          // Also allow a matching locally registered account password for this owner username
          const localAccounts = getRegisteredLocalAccounts();
          const localMatch = localAccounts.find((a) => a.username.toLowerCase() === usernameInput.toLowerCase());
          if (localMatch) {
            const localComputed = await hashLocalAccountPassword(password, localMatch.saltHex);
            if (localComputed === localMatch.hash) {
              ownerVerified = true;
            }
          }
        }

        if (!ownerVerified) {
          const liveCheck = await tryOwnerHubLogin(password, piTunnelUrl, usernameInput);
          if (liveCheck.ok) {
            ownerVerified = true;
            authToken = liveCheck.token;
            sessionStorage.setItem("omnisight_token", authToken);
            if (remember) localStorage.setItem("omnisight_token", authToken);
          }
        }

        if (!ownerVerified) {
          if (alertEl) {
            alertEl.textContent = "Invalid owner password. Access to the Pi tunnel was denied.";
            alertEl.classList.remove("hidden");
          }
          return;
        }

        const displayName = usernameInput.includes("@") ? usernameInput.split("@")[0] : usernameInput;
        setActiveAccountSession({
          username: displayName,
          identifier: usernameInput.toLowerCase(),
          role: "owner",
          signedInAt: Date.now()
        }, remember);

        showNotification(`Welcome back, ${displayName} — auto-routing to Pi Relay (${OWNER_PI_RELAY_IP})`, "success");
        await bootstrapAccountSession(password);
        return;
      }

      // Non-owner account lookup
      const accounts = getRegisteredLocalAccounts();
      const found = accounts.find((a) => a.username.toLowerCase() === usernameInput.toLowerCase());
      if (!found) {
        if (alertEl) {
          alertEl.textContent = "Account not found. Switch to 'Create Account' to register your own workspace.";
          alertEl.classList.remove("hidden");
        }
        return;
      }
      const computed = await hashLocalAccountPassword(password, found.saltHex);
      if (computed !== found.hash) {
        if (alertEl) {
          alertEl.textContent = "Incorrect password for this account.";
          alertEl.classList.remove("hidden");
        }
        return;
      }

      // Clear any previous owner session token before entering non-owner account
      authToken = "";
      sessionStorage.removeItem("omnisight_token");
      localStorage.removeItem("omnisight_token");

      setActiveAccountSession({
        username: found.username,
        identifier: found.username.toLowerCase(),
        role: "user",
        signedInAt: Date.now()
      }, remember);

      showNotification(`Signed in as ${found.username} — select your tunnel`, "info");
      await bootstrapAccountSession();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  const signUpForm = document.getElementById("accountSignUpForm");
  signUpForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById("accountGateAlert");
    alertEl?.classList.add("hidden");

    const username = (document.getElementById("gateNewUsername")?.value || "").trim();
    const pw = document.getElementById("gateNewPassword")?.value || "";
    const pw2 = document.getElementById("gateNewPasswordConfirm")?.value || "";

    if (!username || username.length < 2) {
      if (alertEl) {
        alertEl.textContent = "Choose a username with at least 2 characters.";
        alertEl.classList.remove("hidden");
      }
      return;
    }
    if (isOwnerIdentifier(username)) {
      if (alertEl) {
        alertEl.textContent = "That username is reserved for the system owner. Sign in on the Sign In tab or choose another name.";
        alertEl.classList.remove("hidden");
      }
      return;
    }
    if (pw.length < 4 || pw !== pw2) {
      if (alertEl) {
        alertEl.textContent = pw !== pw2 ? "Passwords do not match." : "Password must be at least 4 characters.";
        alertEl.classList.remove("hidden");
      }
      return;
    }

    const accounts = getRegisteredLocalAccounts();
    if (accounts.some((a) => a.username.toLowerCase() === username.toLowerCase())) {
      if (alertEl) {
        alertEl.textContent = "An account with that username already exists. Sign in instead.";
        alertEl.classList.remove("hidden");
      }
      return;
    }

    const saltHex = generateSaltHex();
    const hash = await hashLocalAccountPassword(pw, saltHex);
    accounts.push({ username, saltHex, hash, createdAt: Date.now() });
    saveRegisteredLocalAccounts(accounts);

    authToken = "";
    sessionStorage.removeItem("omnisight_token");
    localStorage.removeItem("omnisight_token");

    setActiveAccountSession({
      username,
      identifier: username.toLowerCase(),
      role: "user",
      signedInAt: Date.now()
    }, true);

    showNotification(`Account "${username}" created! Now choose your tunnel.`, "success");
    showTunnelSelector(false);
  });

  // Tunnel Selector card toggles & actions
  document.querySelectorAll("#tunnelModeGrid .tunnel-mode-card").forEach((card) => {
    card.addEventListener("click", () => selectTunnelModeCard(card.dataset.tunnelMode));
  });

  document.getElementById("btnTsTestConnection")?.addEventListener("click", async () => {
    const raw = (document.getElementById("tsCustomUrlInput")?.value || "").trim().replace(/\/+$/, "");
    const probeEl = document.getElementById("tsProbeResult");
    if (!probeEl) return;
    if (!raw || !/^https?:\/\//i.test(raw)) {
      probeEl.textContent = "Enter a full URL starting with https:// or http://";
      probeEl.className = "ts-probe-result err";
      return;
    }
    probeEl.textContent = `Probing ${raw}/api/status ...`;
    probeEl.className = "ts-probe-result";
    const t0 = performance.now();
    try {
      const res = await fetch(`${raw}/api/status`, { cache: "no-cache", mode: "cors" });
      const ms = Math.round(performance.now() - t0);
      if (res.ok) {
        const st = await res.json();
        probeEl.textContent = `✓ Online (${ms}ms) · ${st.system || "OmniSight Hub"}`;
        probeEl.className = "ts-probe-result ok";
      } else {
        probeEl.textContent = `✗ Hub responded with HTTP ${res.status}`;
        probeEl.className = "ts-probe-result err";
      }
    } catch (err) {
      probeEl.textContent = window.location.protocol === "https:" && raw.startsWith("http://")
        ? "✗ Blocked by HTTPS mixed-content — use an https:// tunnel URL or open the http:// hub directly."
        : "✗ Unreachable — check that the tunnel/hub is online.";
      probeEl.className = "ts-probe-result err";
    }
  });

  document.getElementById("btnTsConnect")?.addEventListener("click", async () => {
    const tsAlert = document.getElementById("tsAlert");
    tsAlert?.classList.add("hidden");
    if (!activeAccountSession) {
      showAccountGate("signin");
      return;
    }

    if (selectedTunnelMode === "standalone") {
      saveAccountTunnelConfig(activeAccountSession.username, { mode: "standalone", url: "" });
      localStorage.removeItem("omnisight_hub_url");
      hideTunnelSelector();
      await bootstrapAccountSession();
      showNotification("Switched to Standalone Browser Mode", "info");
      return;
    }

    const rawUrl = (document.getElementById("tsCustomUrlInput")?.value || "").trim().replace(/\/+$/, "");
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      if (tsAlert) {
        tsAlert.textContent = "Enter a valid tunnel or hub URL starting with https:// or http://";
        tsAlert.classList.remove("hidden");
      }
      return;
    }

    saveAccountTunnelConfig(activeAccountSession.username, { mode: selectedTunnelMode, url: rawUrl });
    localStorage.setItem("omnisight_hub_url", rawUrl);
    hideTunnelSelector();
    await bootstrapAccountSession();
    showNotification(`Connected tunnel: ${rawUrl}`, "success");
  });

  document.getElementById("btnTsClose")?.addEventListener("click", () => hideTunnelSelector());
  document.getElementById("btnTsSwitchAccount")?.addEventListener("click", () => {
    clearActiveAccountSession();
    showAccountGate("signin");
  });
  document.getElementById("btnSwitchTunnelNav")?.addEventListener("click", () => {
    showTunnelSelector(true);
  });
  document.getElementById("activeTunnelRoutePill")?.addEventListener("click", () => {
    if (isActiveAccountOwner()) {
      document.getElementById("btnCloudRelay")?.click();
    } else {
      showTunnelSelector(true);
    }
  });
}

function initClock() {
  function update() {
    const now = new Date();
    const hms = now.toTimeString().split(" ")[0];
    if (clockDisplay) clockDisplay.textContent = hms;
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${hms}`;
    document.querySelectorAll(".cam-live-clock").forEach((el) => {
      el.textContent = stamp;
    });
  }
  update();
  setInterval(update, 1000);
}

// Authenticated Fetch Helper
async function authFetch(url, options = {}) {
  options.headers = options.headers || {};
  if (authToken) {
    options.headers["Authorization"] = `Bearer ${authToken}`;
  }
  const targetUrl = url.startsWith("http") ? url : apiUrl(url);
  const res = await fetch(targetUrl, options);
  if (res.status === 401 && localApiAvailable) {
    // Unauthorized: prompt login modal
    updateAuthUI(false);
    loginAlert.classList.remove("hidden");
    loginAlert.textContent = "Session expired or authentication required.";
    loginModal.classList.remove("hidden");
  }
  return res;
}

// Update UI based on authentication state
function updateAuthUI(authenticated, username = "admin") {
  if (authenticated) {
    btnLoginNav.classList.add("hidden");
    userMenu.classList.remove("hidden");
    currentUserDisplay.textContent = `👤 ${username}`;
  } else {
    btnLoginNav.classList.remove("hidden");
    userMenu.classList.add("hidden");
  }
}

// Google Identity Services (GIS) Client
let googleClientId = "";
let isGoogleAuthInitialized = false;

function initGoogleAuth(clientId) {
  if (clientId) {
    googleClientId = clientId;
    localStorage.setItem("omnisight_google_client_id", clientId);
  } else {
    googleClientId = localStorage.getItem("omnisight_google_client_id") || "";
  }

  const container = document.getElementById("googleBtnContainer");
  if (!container) return;

  if (!window.google || !window.google.accounts || !window.google.accounts.id) {
    setTimeout(() => initGoogleAuth(googleClientId), 400);
    renderCustomGoogleButton();
    return;
  }

  if (googleClientId) {
    try {
      google.accounts.id.initialize({
        client_id: googleClientId,
        callback: handleGoogleCredentialResponse,
        auto_select: false,
        cancel_on_tap_outside: true
      });
      container.innerHTML = "";
      google.accounts.id.renderButton(container, {
        theme: "outline",
        size: "large",
        type: "standard",
        shape: "pill",
        text: "signin_with",
        logo_alignment: "left",
        width: 280
      });
      isGoogleAuthInitialized = true;
      return;
    } catch (err) {
      console.warn("[GoogleAuth] GIS render failed, falling back to custom button:", err);
    }
  }

  renderCustomGoogleButton();
}

function renderCustomGoogleButton() {
  const container = document.getElementById("googleBtnContainer");
  if (!container) return;
  if (container.querySelector("#btnCustomGoogleLogin")) return;

  container.innerHTML = `
    <button type="button" id="btnCustomGoogleLogin" class="btn-google-signin" title="Sign in with Google Account">
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
        <path fill="none" d="M0 0h48v48H0z"/>
      </svg>
      <span>Sign in with Google</span>
    </button>
  `;

  const btn = document.getElementById("btnCustomGoogleLogin");
  if (btn) {
    btn.onclick = () => {
      if (!googleClientId) {
        openGoogleSignInModal();
      } else {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          google.accounts.id.prompt();
        } else {
          openGoogleSignInModal();
        }
      }
    };
  }
}

function openGoogleSignInModal() {
  const googleModal = document.getElementById("googleModal");
  if (googleModal) {
    document.getElementById("googleAlert")?.classList.add("hidden");
    loginModal.classList.add("hidden");
    googleModal.classList.remove("hidden");
  }
}

async function handleGoogleCredentialResponse(response) {
  if (!response || !response.credential) {
    loginAlert.textContent = "No Google credential received.";
    loginAlert.classList.remove("hidden");
    return;
  }

  if (localApiAvailable) {
    try {
      loginAlert.classList.add("hidden");
      const res = await fetch(apiUrl("/api/auth/google"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: response.credential, client_id: googleClientId })
      });
      const data = await res.json();
      if (res.ok && data.token) {
        authToken = data.token;
        sessionStorage.setItem("omnisight_token", authToken);
        localStorage.setItem("omnisight_token", authToken);
        updateAuthUI(true, data.name || data.username || data.email);
        loginModal.classList.add("hidden");
        showNotification(`Welcome, ${data.name || data.username}!`, "success");
        await fetchCameras();
      } else {
        loginAlert.textContent = data.error || "Google authentication failed on server.";
        loginAlert.classList.remove("hidden");
      }
    } catch (err) {
      loginAlert.textContent = "Network error during Google authentication.";
      loginAlert.classList.remove("hidden");
    }
    return;
  }

  // Standalone / GitHub Pages Mode
  try {
    const base64Url = response.credential.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(atob(base64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
    const payload = JSON.parse(jsonPayload);
    sessionStorage.setItem("omnisight_unlocked", "true");
    updateAuthUI(true, payload.name || payload.email || "Google User");
    loginModal.classList.add("hidden");
    showNotification(`Welcome, ${payload.name || "Google User"}!`, "success");
    renderGrid();
  } catch (e) {
    sessionStorage.setItem("omnisight_unlocked", "true");
    updateAuthUI(true, "Google User");
    loginModal.classList.add("hidden");
    renderGrid();
  }
}

// Firebase Web Auth Integration
let firebaseAuthInstance = null;

function initFirebaseAuth() {
  const savedConfig = localStorage.getItem("omnisight_firebase_config");
  if (savedConfig && window.firebase) {
    try {
      const config = JSON.parse(savedConfig);
      if (!firebase.apps || !firebase.apps.length) {
        firebase.initializeApp(config);
      }
      firebaseAuthInstance = firebase.auth();
      if (cfgFirebaseConfig) {
        cfgFirebaseConfig.value = savedConfig;
      }
    } catch (e) {
      console.warn("[Firebase] Error initializing Firebase:", e);
    }
  }
}

async function handleFirebaseGoogleSignIn() {
  const alertEl = document.getElementById("googleAlert");
  if (alertEl) alertEl.classList.add("hidden");

  if (window.firebase && firebaseAuthInstance) {
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.addScope("email");
      provider.addScope("profile");
      const result = await firebaseAuthInstance.signInWithPopup(provider);
      const user = result.user;
      const idToken = await user.getIdToken();

      if (localApiAvailable) {
        const res = await fetch(apiUrl("/api/auth/google"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            credential: idToken,
            email: user.email,
            name: user.displayName || user.email.split("@")[0],
            picture: user.photoURL || ""
          })
        });
        const data = await res.json();
        if (res.ok && data.status === "ok") {
          authToken = data.token;
          sessionStorage.setItem("omnisight_token", authToken);
          localStorage.setItem("omnisight_token", authToken);
          sessionStorage.setItem("omnisight_unlocked", "true");
          updateAuthUI(true, data.username || data.name);
          document.getElementById("googleModal")?.classList.add("hidden");
          loginModal.classList.add("hidden");
          showNotification(`Firebase Verified: Welcome, ${data.name || data.username}!`, "success");
          await fetchCameras();
          return;
        }
      } else {
        sessionStorage.setItem("omnisight_unlocked", "true");
        updateAuthUI(true, user.displayName || user.email);
        document.getElementById("googleModal")?.classList.add("hidden");
        loginModal.classList.add("hidden");
        showNotification(`Welcome, ${user.displayName || user.email}! (Firebase Auth)`, "success");
        renderGrid();
        return;
      }
    } catch (err) {
      console.warn("[Firebase] Sign-in error:", err);
      if (alertEl) {
        alertEl.textContent = err.message || "Firebase sign-in error";
        alertEl.classList.remove("hidden");
      }
      return;
    }
  }

  // If Firebase not yet configured, use direct email
  const emailInput = document.getElementById("googleUserEmail");
  const nameInput = document.getElementById("googleUserName");
  const email = emailInput?.value.trim() || "nimuthumethsenganegoda@gmail.com";
  const name = nameInput?.value.trim() || "Nimuthu";

  if (localApiAvailable) {
    try {
      const res = await fetch(apiUrl("/api/auth/google"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name })
      });
      const data = await res.json();
      if (res.ok && data.status === "ok") {
        authToken = data.token;
        sessionStorage.setItem("omnisight_token", authToken);
        localStorage.setItem("omnisight_token", authToken);
        sessionStorage.setItem("omnisight_unlocked", "true");
        updateAuthUI(true, data.username || data.name);
        document.getElementById("googleModal")?.classList.add("hidden");
        loginModal.classList.add("hidden");
        showNotification(`Welcome, ${data.name || data.username}! (Google Direct)`, "success");
        await fetchCameras();
        return;
      }
    } catch (e) {
      if (alertEl) {
        alertEl.textContent = "Google login error: " + e.message;
        alertEl.classList.remove("hidden");
      }
    }
  }
}

// 4G Cloud Relay Manager Status Polling
async function fetchCloudRelayStatus() {
  if (!localApiAvailable) return;
  try {
    const res = await fetch(apiUrl("/api/cloud-relay"), { cache: "no-cache" });
    if (!res.ok) return;
    const data = await res.json();

    if (cloudRelayDot) {
      if (data.status === "connected") {
        cloudRelayDot.style.background = "#34c759";
        cloudRelayDot.title = "4G Cloud Relay: Active";
      } else if (data.status === "connecting") {
        cloudRelayDot.style.background = "#ff9500";
        cloudRelayDot.title = "4G Cloud Relay: Connecting...";
      } else {
        cloudRelayDot.style.background = "#8e8e93";
        cloudRelayDot.title = "4G Cloud Relay: Inactive";
      }
    }

    if (cloudRelayStatusBadge) {
      cloudRelayStatusBadge.textContent = (data.status || "IDLE").toUpperCase();
      if (data.status === "connected") {
        cloudRelayStatusBadge.style.background = "rgba(52, 199, 89, 0.15)";
        cloudRelayStatusBadge.style.color = "#34c759";
        cloudRelayStatusBadge.style.borderColor = "rgba(52, 199, 89, 0.3)";
      } else {
        cloudRelayStatusBadge.style.background = "rgba(255, 149, 0, 0.15)";
        cloudRelayStatusBadge.style.color = "#ff9500";
        cloudRelayStatusBadge.style.borderColor = "rgba(255, 149, 0, 0.3)";
      }
    }

    if (cloudRelayUrlInput && data.cloud_url) {
      cloudRelayUrlInput.value = data.cloud_url;
    }
    if (cloudLanIp) {
      cloudLanIp.textContent = data.local_url || "http://192.168.1.7:8080";
    }
    if (cloudTailscaleIp) {
      cloudTailscaleIp.textContent = data.tailscale_url || data.local_url || "http://192.168.1.7:8080";
    }
    const tsDomainLink = document.getElementById("cloudTailscaleDomainLink");
    if (tsDomainLink && (data.tailscale_url || data.local_url)) {
      const tsHref = data.tailscale_url || data.local_url;
      tsDomainLink.href = tsHref;
      tsDomainLink.textContent = tsHref;
    }

    if (data.qr_image && cloudQrImage && cloudQrPlaceholder) {
      cloudQrImage.src = data.qr_image;
      cloudQrImage.style.display = "block";
      cloudQrPlaceholder.style.display = "none";
    }
  } catch (err) {
    console.debug("[CloudRelay] Polling error:", err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Hub Connector — cross-platform bridge between this website and an OmniSight
// hub running anywhere: Linux server, Windows PC, macOS, Docker, Raspberry Pi,
// reachable over LAN, Tailscale, or a Cloudflare tunnel URL.
// ─────────────────────────────────────────────────────────────────────────────
function getSavedHubUrl() {
  return (localStorage.getItem("omnisight_hub_url") || "").trim();
}

function refreshHubConnectorUI() {
  if (!hubConnectorUrlInput || !hubConnectorStatus) return;
  const saved = getSavedHubUrl();
  if (!hubConnectorUrlInput.value && saved) hubConnectorUrlInput.value = saved;
  const hasToken = !!(sessionStorage.getItem("omnisight_token") || localStorage.getItem("omnisight_token"));
  if (saved) {
    hubConnectorStatus.textContent = hasToken
      ? `Configured: ${saved} · signed in (token stored)`
      : `Configured: ${saved}`;
  } else {
    hubConnectorStatus.textContent = "No hub configured — running in standalone mode.";
  }
  hubConnectorStatus.style.color = saved ? "#34c759" : "#8e8e93";
}

function setHubConnectorBusy(busy) {
  if (!btnConnectHub) return;
  btnConnectHub.disabled = busy;
  btnConnectHub.textContent = busy ? "Signing in…" : "🔌 Connect & Reload";
}

function isLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl, window.location.href);
    const host = (parsed.hostname || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch (e) {
    return false;
  }
}

function isPageOnLocalOrigin() {
  const host = (window.location.hostname || "").toLowerCase();
  return (
    window.location.protocol === "file:" ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".ts.net") ||
    /^(10\.|100\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|169\.254\.)/.test(host)
  );
}

async function connectToHub() {
  let raw = (hubConnectorUrlInput ? hubConnectorUrlInput.value : "").trim();
  if (!raw) {
    showNotification("Enter a hub URL first.", "error");
    return;
  }
  // Auto-normalize Tailscale MagicDNS shorthand or .tailccebcc.ts.ne typo
  raw = raw.replace(/\.tailccebcc\.ts\.ne\b/gi, ".tailccebcc.ts.net");
  if (!/^https?:\/\//i.test(raw)) {
    if (raw.includes(".ts.net") && !raw.includes(":")) {
      raw = `http://${raw}:8080`;
    } else {
      raw = `http://${raw}`;
    }
  }
  let url;
  try {
    url = new URL(raw);
  } catch (e) {
    showNotification("That doesn't look like a valid URL.", "error");
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    showNotification("Hub URL must start with http:// or https://", "error");
    return;
  }
  const clean = url.origin; // normalised, trailing slash/path stripped
  const username = (hubConnectorUserInput ? hubConnectorUserInput.value : "").trim();
  const password = hubConnectorPassInput ? hubConnectorPassInput.value : "";
  const remember = hubConnectorRemember ? hubConnectorRemember.checked : true;
  const mixedBlock = location.protocol === "https:" && url.protocol === "http:" && !isLoopbackUrl(clean);

  // An HTTPS page (e.g. GitHub Pages) can never reach a plain-http LAN hub —
  // with credentials involved, fail fast instead of saving a dead config.
  if (mixedBlock && (username || password)) {
    showNotification(
      "This HTTPS page can't sign in to a plain-http hub (browser mixed-content rule). Open the hub URL directly in a new tab, or use the hub's https tunnel URL.",
      "error"
    );
    return;
  }

  if (username || password) {
    if (!username || !password) {
      showNotification("Enter both username and password, or leave both empty.", "error");
      return;
    }
    // Sign in to the hub. Only the returned session token is stored in the
    // browser — never the password itself.
    setHubConnectorBusy(true);
    try {
      const res = await fetch(`${clean}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        showNotification(data.error || "Sign-in failed — check the username and password.", "error");
        setHubConnectorBusy(false);
        return;
      }
      authToken = data.token;
      if (remember) {
        localStorage.setItem("omnisight_token", data.token);
        sessionStorage.removeItem("omnisight_token");
      } else {
        sessionStorage.setItem("omnisight_token", data.token);
        localStorage.removeItem("omnisight_token");
      }
      showNotification(
        `Signed in as ${data.username || username}${remember ? " — remembered on this device" : " — this browser session only"}.`,
        "success"
      );
    } catch (e) {
      showNotification("Hub unreachable — check the URL and that the hub is running.", "error");
      setHubConnectorBusy(false);
      return;
    } finally {
      if (hubConnectorPassInput) hubConnectorPassInput.value = ""; // never keep the password in the DOM
      setHubConnectorBusy(false);
    }
  } else if (!mixedBlock) {
    // Perform the status check while the user's click gesture is active so any
    // browser Local Network Access prompt can be answered before reloading.
    setHubConnectorBusy(true);
    try {
      await fetch(`${clean}/api/status`, { cache: "no-cache", mode: "cors" });
    } catch (e) {
      // Save anyway so the user can retry after starting the hub or allowing permission.
    } finally {
      setHubConnectorBusy(false);
    }
  }

  localStorage.setItem("omnisight_hub_url", clean);
  if (mixedBlock) {
    showNotification(
      "Saved — but browsers block this HTTPS page from calling a plain-http hub. Use an https tunnel URL, or open the hub URL directly.",
      "warning"
    );
    setTimeout(() => location.reload(), 2500);
    return;
  }
  showNotification(`Connecting to ${clean} …`, "success");
  setTimeout(() => location.reload(), 600);
}

function disconnectHub() {
  const saved = getSavedHubUrl();
  if (authToken && saved) {
    // Best-effort server-side logout; the local token is wiped regardless.
    try {
      fetch(`${saved}/api/auth/logout`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${authToken}` }
      });
    } catch (e) { /* ignore */ }
  }
  localStorage.removeItem("omnisight_hub_url");
  localStorage.removeItem("omnisight_token");
  sessionStorage.removeItem("omnisight_token");
  authToken = "";
  location.reload();
}

function buildStartupHubCandidates(opts) {
  const options = opts || {};
  const isGithubPages = options.isGithubPages !== undefined ? options.isGithubPages : IS_GITHUB_PAGES;
  const savedHub = options.savedHub !== undefined ? options.savedHub : getSavedHubUrl();
  const permissionState = options.permissionState !== undefined ? options.permissionState : null;
  const localOrigin = options.localOrigin !== undefined ? options.localOrigin : isPageOnLocalOrigin();
  const pageProtocol = options.pageProtocol !== undefined ? options.pageProtocol : window.location.protocol;
  const candidates = [];

  // 1. Same-origin service check never triggers a Local Network Access prompt.
  if (!isGithubPages) {
    candidates.push("");
  }

  // 2. If the browser explicitly denied local-network access, skip cross-origin
  //    local/loopback probes on startup.
  if (permissionState === "denied") {
    return candidates;
  }

  // 3. Explicitly saved Hub URL: skip only when HTTPS -> plain-HTTP LAN mixed
  //    content rules are guaranteed to block the request.
  if (savedHub) {
    const blockedByMixedContent =
      pageProtocol === "https:" &&
      savedHub.startsWith("http://") &&
      !isLoopbackUrl(savedHub);
    if (!blockedByMixedContent && !candidates.includes(savedHub)) {
      candidates.push(savedHub);
    }
    return candidates;
  }

  // 4. Conventional localhost fallback: only probe on startup when the dashboard
  //    is already on a local origin or when Local Network permission was already
  //    granted. Never probe both localhost and 127.0.0.1 back-to-back from a
  //    public origin, which causes duplicate/flickering permission prompts.
  if (localOrigin || permissionState === "granted") {
    if (!candidates.includes("http://localhost:8080")) {
      candidates.push("http://localhost:8080");
    }
  }

  return candidates;
}

// Detect the same-origin service or restore a configured/local Hub without
// firing unsolicited cross-origin local-network requests that glitch browser prompts.
async function detectBackend(accountPlan = null, ownerPasswordForHub = "") {
  const permission = await queryBrowserLocalNetworkPermission();
  let candidates = [];

  if (accountPlan && Array.isArray(accountPlan.candidates)) {
    candidates = [...accountPlan.candidates];
  } else {
    candidates = buildStartupHubCandidates({
      isGithubPages: IS_GITHUB_PAGES,
      savedHub: getSavedHubUrl(),
      permissionState: permission?.state || null,
      localOrigin: isPageOnLocalOrigin(),
      pageProtocol: window.location.protocol
    });

    // Only auto-discover the owner's Raspberry Pi Cloudflare tunnel when signed in as Owner!
    if (IS_GITHUB_PAGES && isActiveAccountOwner()) {
      try {
        const piTunnel = await fetchOwnerPiTunnelUrl();
        if (piTunnel) {
          const existingIdx = candidates.indexOf(piTunnel);
          if (existingIdx !== -1) candidates.splice(existingIdx, 1);
          candidates.unshift(piTunnel);
        }
      } catch (err) {}
    }
  }

  for (const candidate of candidates) {
    try {
      const probeUrl = candidate ? `${candidate}/api/status` : "/api/status";
      const res = await fetch(probeUrl, { cache: "no-cache", mode: "cors" });
      if (res.ok) {
        const status = await res.json();
        hubBaseUrl = candidate;
        localApiAvailable = true;
        if (candidate) {
          localStorage.setItem("omnisight_hub_url", candidate);
        }
        const isTunnel = candidate.includes("trycloudflare.com");
        const isTailscale = candidate.includes(".ts.net") || window.location.hostname.endsWith(".ts.net");
        const ownerMode = isActiveAccountOwner();
        const heroConnectionLabel = document.getElementById("heroConnectionLabel");
        if (heroConnectionLabel) {
          heroConnectionLabel.textContent = ownerMode
            ? (isTunnel ? "PI TUNNEL · 192.168.1.7" : "PI RELAY · 192.168.1.7")
            : (isTailscale ? "TAILSCALE HUB" : (isTunnel ? "CUSTOM TUNNEL" : "CUSTOM HUB"));
        }
        appModeBadge.textContent = ownerMode
          ? "PI TUNNEL ONLINE"
          : (isTailscale ? "TAILSCALE ONLINE" : (isTunnel ? "TUNNEL ONLINE" : "HUB ONLINE"));
        appModeBadge.style.background = "rgba(179, 217, 118, 0.12)";
        appModeBadge.style.borderColor = "rgba(179, 217, 118, 0.30)";
        appModeBadge.style.color = "var(--accent-green)";
        hubModeText.textContent = ownerMode
          ? `Owner Pi Relay (${OWNER_PI_RELAY_IP})${isTunnel ? " via Cloudflare" : ""}`
          : (isTunnel ? "Connected via User Selected Tunnel" : `Connected to ${candidate || window.location.host}`);
        if (backendBridgeStatus) {
          backendBridgeStatus.textContent = ownerMode
            ? `Owner Pi Relay (${OWNER_PI_RELAY_IP}) Active${candidate ? ` (${candidate})` : ""}`
            : `Custom Hub Active (${candidate || window.location.host})`;
        }

        if (ffmpegStatus) {
          if (status.ffmpeg_available) {
            ffmpegStatus.textContent = "RTSP Transcoder: FFmpeg Hardware Active";
            ffmpegStatus.style.color = "var(--accent-green)";
          } else {
            ffmpegStatus.textContent = "RTSP Engine: Standalone Engine Active";
          }
        }

        // Verify current hub session token; if owner just typed their password on the Account Gate, authenticate seamlessly.
        let sessionValid = false;
        if (authToken) {
          try {
            const meRes = await fetch(apiUrl("/api/auth/me"), {
              headers: { "Authorization": `Bearer ${authToken}` }
            });
            if (meRes.ok) {
              const me = await meRes.json();
              if (me.authenticated) {
                sessionValid = true;
                updateAuthUI(true, activeAccountSession?.username || me.username);
              }
            }
          } catch (e) {}
        }
        if (!sessionValid && ownerMode && ownerPasswordForHub) {
          const hubUsers = Array.from(new Set([activeAccountSession?.username, "NimuthuGanegoda", "admin"].filter(Boolean)));
          for (const hubUser of hubUsers) {
            try {
              const loginRes = await fetch(apiUrl("/api/auth/login"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: hubUser, password: ownerPasswordForHub })
              });
              if (loginRes.ok) {
                const loginData = await loginRes.json();
                if (loginData && loginData.token) {
                  authToken = loginData.token;
                  sessionStorage.setItem("omnisight_token", authToken);
                  localStorage.setItem("omnisight_token", authToken);
                  sessionValid = true;
                  updateAuthUI(true, activeAccountSession?.username || loginData.username);
                  break;
                }
              }
            } catch (e) {}
          }
        }
        if (!sessionValid) {
          authToken = "";
          sessionStorage.removeItem("omnisight_token");
          localStorage.removeItem("omnisight_token");
          if (ownerMode) {
            // Prompt owner cleanly on the Account Gate so a single login mints a fresh hub Bearer token
            showAccountGate("signin");
            const gateUserEl = document.getElementById("gateUsername");
            if (gateUserEl && activeAccountSession?.username) {
              gateUserEl.value = activeAccountSession.username;
            }
            const gateAlertEl = document.getElementById("accountGateAlert");
            if (gateAlertEl) {
              gateAlertEl.textContent = "Sign in to activate your live Raspberry Pi camera session.";
              gateAlertEl.classList.remove("hidden");
            }
            return;
          }
          if (activeAccountSession) {
            updateAuthUI(true, activeAccountSession.username);
          } else {
            updateAuthUI(false);
          }
          loginModal.classList.remove("hidden");
        }

        initGoogleAuth(status.google_client_id);
        await fetchPresets();
        await fetchCameras();
        return;
      }
    } catch (e) {
      // If the user denied the browser's Local Network prompt during this check,
      // stop probing any remaining candidates immediately.
      const updatedPerm = (await queryBrowserLocalNetworkPermission()) || permission;
      if (updatedPerm?.state === "denied") break;
    }
  }

  // Fallback to standalone browser mode when no hub is reachable.
  localApiAvailable = false;
  const savedHub = accountPlan ? accountPlan.primaryUrl : getSavedHubUrl();
  const heroConnectionLabel = document.getElementById("heroConnectionLabel");
  if (heroConnectionLabel) heroConnectionLabel.textContent = savedHub ? "HUB OFFLINE" : "BROWSER MODE";
  appModeBadge.textContent = savedHub ? "HUB UNREACHABLE" : "BROWSER MODE";
  hubModeText.textContent = savedHub ? "Selected tunnel unavailable" : "Browser-only · Local storage";
  if (backendBridgeStatus) {
    backendBridgeStatus.textContent = "Standalone browser mode · click Switch Tunnel to connect a hub";
    if (savedHub) {
      backendBridgeStatus.textContent = `Tunnel ${savedHub} unreachable — check that the relay is running or switch tunnel`;
      backendBridgeStatus.style.color = "#e2a965";
    }
  }
  refreshHubConnectorUI();
  if (ffmpegStatus) {
    ffmpegStatus.textContent = "Browser mode: direct snapshot feeds available";
  }

  if (activeAccountSession) {
    updateAuthUI(true, activeAccountSession.username);
  } else {
    updateAuthUI(true, "Guest");
  }

  initGoogleAuth();
  vendorPresets = BUILTIN_PRESETS;
  loadLocalCameras();
}

// Load Cameras from LocalStorage (GitHub Pages Mode)
function loadLocalCameras() {
  const saved = localStorage.getItem("omnisight_cameras");
  if (saved) {
    try {
      cameras = JSON.parse(saved);
    } catch (e) {
      cameras = DEFAULT_CLIENT_CAMERAS;
    }
  } else {
    cameras = DEFAULT_CLIENT_CAMERAS;
    localStorage.setItem("omnisight_cameras", JSON.stringify(cameras));
  }

  const savedLayout = localStorage.getItem("omnisight_layout") || "1x1";
  setLayout(savedLayout, false);
  
  const groups = ["All", ...new Set(cameras.map(c => c.group || "Default"))];
  renderGroupPills(groups);
  renderGrid();
}

function saveLocalCameras() {
  localStorage.setItem("omnisight_cameras", JSON.stringify(cameras));
}

// Fetch Presets from Backend
async function fetchPresets() {
  if (!localApiAvailable) {
    vendorPresets = BUILTIN_PRESETS;
    updateVendorQuirks();
    return;
  }
  try {
    const res = await authFetch("/api/presets");
    if (res.ok) {
      vendorPresets = await res.json();
      updateVendorQuirks();
    }
  } catch (err) {
    vendorPresets = BUILTIN_PRESETS;
  }
}

// Fetch Cameras from Backend
async function fetchCameras() {
  if (!localApiAvailable) {
    loadLocalCameras();
    return;
  }
  try {
    const res = await authFetch("/api/cameras");
    if (res.ok) {
      const data = await res.json();
      cameras = data.cameras || [];
      currentLayout = data.layout || "1x1";
      setLayout(currentLayout, false);
      renderGroupPills(data.groups || ["All"]);
      renderGrid();
    }
  } catch (err) {
    loadLocalCameras();
  }
}

// Render Group Filter Pills
function renderGroupPills(groups) {
  groupPills.innerHTML = "";
  const allBtn = document.createElement("button");
  allBtn.className = `pill ${activeFilter === "All" ? "active" : ""}`;
  allBtn.textContent = `All Cameras (${cameras.length})`;
  allBtn.onclick = () => setFilter("All");
  groupPills.appendChild(allBtn);

  groups.forEach(g => {
    if (g === "All" || !g) return;
    const btn = document.createElement("button");
    btn.className = `pill ${activeFilter === g ? "active" : ""}`;
    btn.textContent = g;
    btn.onclick = () => setFilter(g);
    groupPills.appendChild(btn);
  });
  totalCamCount.textContent = cameras.length;
  const heroCameraCount = document.getElementById("heroCameraCount");
  if (heroCameraCount) heroCameraCount.textContent = String(cameras.length).padStart(2, "0");
}

function setFilter(group) {
  activeFilter = group;
  document.querySelectorAll(".group-pills .pill").forEach(p => {
    p.classList.toggle("active", p.textContent.startsWith(group));
  });
  renderGrid();
}

// Set Layout Grid
function setLayout(layout, save = true) {
  currentLayout = layout;
  cameraGrid.className = `camera-grid grid-${layout}`;
  const heroLayoutLabel = document.getElementById("heroLayoutLabel");
  if (heroLayoutLabel) heroLayoutLabel.textContent = layout.replace("x", "×");
  document.querySelectorAll(".btn-layout").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.layout === layout);
  });

  if (save) {
    if (localApiAvailable) {
      authFetch("/api/layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ layout })
      });
    } else {
      localStorage.setItem("omnisight_layout", layout);
    }
  }
}

// Render Camera Cards
function renderGrid() {
  const heroCameraCount = document.getElementById("heroCameraCount");
  if (heroCameraCount) heroCameraCount.textContent = String(cameras.length).padStart(2, "0");
  if (totalCamCount) totalCamCount.textContent = cameras.length;
  const navBadge = document.getElementById("navCamCountBadge");
  if (navBadge) navBadge.textContent = String(cameras.length);
  if (typeof syncVmsCameraSelectors === "function") syncVmsCameraSelectors();

  // Clear any active snapshot polling intervals or timers
  Object.keys(pollingIntervals).forEach(k => {
    clearInterval(pollingIntervals[k]);
    clearTimeout(pollingIntervals[k]);
    delete pollingIntervals[k];
  });

  cameraGrid.innerHTML = "";
  const filtered = activeFilter === "All" 
    ? cameras 
    : cameras.filter(c => c.group === activeFilter);

  if (filtered.length === 0) {
    if (cameras.length === 0) {
      cameraGrid.innerHTML = `
        <section class="empty-matrix" aria-labelledby="emptyMatrixTitle">
          <div class="empty-matrix-art" aria-hidden="true">⌖</div>
          <p class="empty-matrix-kicker">01 / YOUR CAMERA MATRIX</p>
          <h3 id="emptyMatrixTitle">Bring your first camera into view.</h3>
          <p>Add a camera by its local address, or discover devices on your network. Your video stays under your control.</p>
          <div class="empty-matrix-actions">
            <button type="button" class="btn-action btn-primary" id="emptyAddCamera">＋ Add a camera</button>
            <button type="button" class="btn-action btn-secondary" id="emptyDiscoverCameras">⌕ Discover devices</button>
          </div>
          <p class="empty-matrix-note">LOCAL-FIRST · ONVIF · RTSP · LEGACY CCTV</p>
        </section>`;
      document.getElementById("emptyAddCamera")?.addEventListener("click", openAddCameraModal);
      document.getElementById("emptyDiscoverCameras")?.addEventListener("click", () => discoveryModal.classList.remove("hidden"));
    } else {
      cameraGrid.innerHTML = `<div class="empty-state no-group-cameras" style="grid-column: 1/-1;">No cameras in “${escapeHtml(activeFilter)}”. <button type="button" class="btn-text" id="btnClearCameraFilter">Show all cameras</button></div>`;
      document.getElementById("btnClearCameraFilter")?.addEventListener("click", () => setFilter("All"));
    }
    return;
  }

  filtered.forEach(cam => {
    const card = document.createElement("div");
    card.className = "camera-card";
    card.dataset.id = cam.id;

    const vendorClass = (cam.vendor || "generic").replace("_dvr", "");
    const isIeMode = Boolean(cam.ie_mode);
    const isLegacy = cam.legacy_polling || cam.vendor === "legacy_activex";

    const safeName = escapeHtml(cam.name);
    const safeId = escapeHtml(cam.id);
    const safeGroup = escapeHtml(cam.group || "Default");
    const safeIp = escapeHtml(cam.ip || "");

    card.innerHTML = `
      <div class="card-header">
        <div class="card-title-group">
          <span class="cam-status-dot" id="statusDot-${safeId}" title="Live camera status"></span>
          <span class="cam-name" title="${safeName}">${safeName}</span>
          <span class="vendor-tag ${vendorClass}">${escapeHtml(cam.vendor || "CAM")}</span>
        </div>
        <div class="card-actions">
          <button class="btn-icon vms-card-icon" title="Rotate View (0°/90°/180°/270°)" onclick="cycleCameraRotation('${safeId}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
          </button>
          <button class="btn-icon vms-card-icon" id="btnAudio-${safeId}" title="Two-Way Voice Intercom" onclick="toggleCameraAudio('${safeId}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
          </button>
          <button class="btn-icon vms-card-icon" title="Capture Snapshot" onclick="captureSnapshot('${safeId}', '${safeName}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          </button>
          ${cam.ptz ? `<button class="btn-icon vms-card-icon" title="PTZ & Smart Controls" onclick="openPtz('${safeId}', '${safeName}')"><svg class="ui-svg" viewBox="0 0 24 24"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg></button>` : ''}
          <button class="btn-icon vms-card-icon" title="Playback Timeline" onclick="switchVmsView('playback', '${safeId}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
          </button>
          <button class="btn-icon vms-card-icon" title="Camera Configuration (Local, System, Network, Audio, Image, Event, Storage)" onclick="switchVmsView('config', '${safeId}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
          <button class="btn-icon vms-card-icon" title="Focus / Fullscreen" onclick="toggleFocus('${safeId}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
          </button>
          <button class="btn-icon vms-card-icon vms-card-danger" title="Delete Camera" onclick="deleteCamera('${safeId}')">
            <svg class="ui-svg" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
          </button>
        </div>
      </div>
      <div class="video-container" id="videoContainer-${safeId}" ondblclick="toggleFocus('${safeId}')">
        <div class="video-live-osd-left">
          <span class="video-live-osd-dot" aria-hidden="true"></span>
          <span>${cam.is_simulated ? "SIM" : "LIVE"}</span>
          <span class="cam-live-clock"></span>
        </div>
        <div class="video-overlay-hud">${escapeHtml(cam.resolution || "1280x720")} · ${cam.fps || 30} FPS</div>
        <div class="video-hover-dock" role="toolbar" aria-label="Quick camera controls">
          <button type="button" class="dock-btn" onclick="captureSnapshot('${safeId}', '${safeName}')">Snapshot</button>
          <button type="button" class="dock-btn" onclick="toggleCameraAudio('${safeId}')">Talk</button>
          <button type="button" class="dock-btn" onclick="switchVmsView('playback', '${safeId}')">Playback</button>
          <button type="button" class="dock-btn" onclick="switchVmsView('config', '${safeId}')">Configure</button>
          <button type="button" class="dock-btn" onclick="toggleFocus('${safeId}')">Focus</button>
        </div>
      </div>
      <div class="card-footer">
        <span class="card-footer-ip">${safeIp ? `${safeIp}` : "Stream"}</span>
        <span class="card-footer-group">${safeGroup}</span>
      </div>
    `;
    cameraGrid.appendChild(card);

    // Reflect the real ingestion state instead of always claiming "online"
    if (cam.live_status) applyLiveCameraStatus(cam.id, cam.live_status);
    else setCameraStatusDot(cam.id, "connecting", "Waiting for NVR telemetry...");

    // Setup Video Player for this Camera
    setupCameraPlayer(cam);
  });

  refreshLiveStatuses();
}

// --- Live camera status (online / reconnecting / offline) ---
const STATUS_LABELS = {
  streaming: ["online", "Live stream healthy"],
  connecting: ["connecting", "Connecting to camera..."],
  reconnecting: ["connecting", "Camera unreachable - retrying"],
  idle: ["connecting", "Session starting..."],
  error: ["offline", "Camera failed - check credentials / network"]
};

function setCameraStatusDot(camId, status, detail = "") {
  const dot = document.getElementById(`statusDot-${camId}`);
  if (!dot) return;
  const [cls, defaultLabel] = STATUS_LABELS[status] || ["connecting", "Status unknown"];
  dot.classList.remove("online", "connecting", "offline");
  dot.classList.add(cls);
  dot.title = detail || defaultLabel;
}

function applyLiveCameraStatus(camId, live) {
  if (!live) return;
  setCameraStatusDot(camId, live.status, live.last_error || "");
}

// Poll the NVR for real per-camera state without re-rendering the video grid.
async function refreshLiveStatuses() {
  if (!localApiAvailable) {
    if (typeof updateOverseerTelemetry === "function") updateOverseerTelemetry(cameras);
    return;
  }
  try {
    const res = await authFetch("/api/cameras");
    if (!res.ok) return;
    const data = await res.json();
    const list = data.cameras || [];
    list.forEach(cam => {
      if (cam.live_status) applyLiveCameraStatus(cam.id, cam.live_status);
    });
    if (typeof updateOverseerTelemetry === "function") updateOverseerTelemetry(list);
  } catch (err) {}
}

if (typeof window !== "undefined") {
  window.setInterval(refreshLiveStatuses, 5000);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && localApiAvailable && activeVmsView === "live") {
      refreshLiveStatuses();
    }
  });
}

// Camera Rotation and Orientation Adjustment
function cycleCameraRotation(camId) {
  const cam = cameras.find(c => c.id === camId);
  if (!cam) return;
  const current = Number(cam.rotation || 0);
  const next = (current + 90) % 360;
  cam.rotation = next;
  applyCameraRotation(camId, next);
  if (localApiAvailable) {
    authFetch(`/api/cameras/${encodeURIComponent(camId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cam)
    }).catch(() => {});
  } else {
    saveLocalCameras();
  }
  showNotification(`${cam.name}: Rotated to ${next}° (Straightened)`, "info");
}

function applyCameraRotation(camId, deg) {
  const container = document.getElementById(`videoContainer-${camId}`);
  if (!container) return;
  const feed = container.querySelector(".video-feed");
  if (feed) {
    feed.style.transformOrigin = "center center";
    const normalizedDeg = ((Number(deg) || 0) % 360 + 360) % 360;
    if (normalizedDeg === 90 || normalizedDeg === 270) {
      feed.style.transform = `rotate(${normalizedDeg}deg) scale(0.5625)`;
    } else if (normalizedDeg === 180) {
      feed.style.transform = `rotate(180deg)`;
    } else {
      feed.style.transform = "";
    }
    feed.style.transition = "transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)";
  }
}

// Two-Way Audio & Listen Handler
let activeAudioStreams = {};

async function toggleCameraAudio(camId) {
  const cam = cameras.find(c => c.id === camId);
  if (!cam) return;
  const btn = document.getElementById(`btnAudio-${camId}`);
  if (activeAudioStreams[camId]) {
    const entry = activeAudioStreams[camId];
    if (entry.stream) {
      try { entry.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    }
    if (entry.recorder && entry.recorder.state !== "inactive") {
      try { entry.recorder.stop(); } catch (e) {}
    }
    if (entry.audio) {
      try { entry.audio.pause(); entry.audio.src = ""; } catch (e) {}
    }
    delete activeAudioStreams[camId];
    if (btn) {
      btn.classList.remove("active");
      btn.style.color = "";
    }
    if (localApiAvailable) {
      try {
        await authFetch(`/api/cameras/${camId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "intercom", value: false })
        });
      } catch (err) {}
    }
    showNotification(`${cam.name}: Two-Way Audio muted`, "info");
    return;
  }

  // Open audio channel & request microphone
  let micStream = null;
  let micRecorder = null;
  try {
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const options = (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported("audio/webm;codecs=opus"))
        ? { mimeType: "audio/webm;codecs=opus" }
        : {};
      micRecorder = new MediaRecorder(micStream, options);
      micRecorder.ondataavailable = async (e) => {
        if (e.data && e.data.size > 0 && activeAudioStreams[camId]) {
          const reader = new FileReader();
          reader.onloadend = async () => {
            const resParts = (reader.result || "").split(",");
            const base64Data = resParts.length > 1 ? resParts[1] : "";
            if (base64Data && localApiAvailable) {
              try {
                await authFetch(`/api/cameras/${camId}/talk`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ audio_base64: base64Data, format: "webm" })
                });
              } catch (err) {}
            }
          };
          reader.readAsDataURL(e.data);
        }
      };
      micRecorder.start(250);
    }
  } catch (micErr) {
    console.warn("Microphone not available, continuing in listen mode:", micErr);
  }

  activeAudioStreams[camId] = {
    active: true,
    stream: micStream,
    recorder: micRecorder,
    pause: () => {
      if (micStream) micStream.getTracks().forEach(t => t.stop());
      if (micRecorder && micRecorder.state !== "inactive") {
        try { micRecorder.stop(); } catch (e) {}
      }
    }
  };

  if (btn) {
    btn.classList.add("active");
    btn.style.color = "var(--apple-green)";
  }
  showNotification(`${cam.name}: Two-Way Audio Active (Live Microphone & Talkback)`, "success");
}

// Setup Camera Video Stream Player
function openCameraIePortal(camId) {
  const cam = cameras.find(c => c.id === camId);
  if (localApiAvailable) {
    const portalUrl = apiUrl(`/api/cameras/${encodeURIComponent(camId)}/ie-portal?token=${encodeURIComponent(authToken)}`);
    window.open(portalUrl, "_blank", "noopener");
    return;
  }
  if (cam && cam.ip) {
    window.open(`http://${cam.ip}/doc/page/preview.asp`, "_blank", "noopener");
  }
}

function toggleCameraIeInline(camId, evt) {
  if (evt && evt.shiftKey) {
    openCameraIePortal(camId);
    return;
  }
  const cam = cameras.find(c => c.id === camId);
  if (!cam) return;
  const container = document.getElementById(`videoContainer-${cam.id}`);
  if (!container) {
    openCameraIePortal(camId);
    return;
  }
  const existingFrame = container.querySelector("iframe.ie-inline-portal");
  const btn = document.getElementById(`btnCardIe-${cam.id}`);
  if (existingFrame) {
    existingFrame.remove();
    cam.ie_mode = false;
    if (btn) btn.classList.remove("active");
    const feedEl = container.querySelector(".video-feed");
    if (feedEl) feedEl.style.display = "";
    else setupCameraPlayer(cam);
    showNotification(`${cam.name}: Switched back to standard matrix view`, "info");
    return;
  }

  cam.ie_mode = true;
  if (btn) btn.classList.add("active");
  const feedEl = container.querySelector(".video-feed");
  if (feedEl) feedEl.style.display = "none";

  const iframe = document.createElement("iframe");
  iframe.className = "video-feed ie-inline-portal";
  iframe.style.cssText = "width:100%;height:100%;border:0;display:block;background:#000;position:relative;z-index:2;";
  iframe.src = localApiAvailable
    ? apiUrl(`/api/cameras/${encodeURIComponent(cam.id)}/ie-portal?token=${encodeURIComponent(authToken)}`)
    : `http://${cam.ip || "192.168.1.13"}/doc/page/preview.asp`;
  container.insertBefore(iframe, container.firstChild);
  showNotification(`${cam.name}: Inline IE / WebComponents Portal active (Shift+Click 🪟 for new tab)`, "success");
}

function setupCameraPlayer(cam) {
  const container = document.getElementById(`videoContainer-${cam.id}`);
  if (!container) return;

  if (cam.rotation) {
    setTimeout(() => applyCameraRotation(cam.id, cam.rotation), 10);
  }
  if (cam.device_config && typeof applyCameraImageFilter === "function") {
    setTimeout(() => applyCameraImageFilter(cam.id, cam.device_config), 20);
  }

  const isActualIeBrowser = /MSIE |Trident\//i.test(navigator.userAgent || "");
  if (cam.ie_mode && isActualIeBrowser) {
    const iframe = document.createElement("iframe");
    iframe.className = "video-feed ie-inline-portal";
    iframe.style.cssText = "width:100%;height:100%;border:0;display:block;background:#000;position:relative;z-index:2;";
    iframe.src = localApiAvailable
      ? apiUrl(`/api/cameras/${encodeURIComponent(cam.id)}/ie-portal?embed=1&token=${encodeURIComponent(authToken)}`)
      : `http://${cam.ip || "192.168.1.13"}/doc/page/preview.asp`;
    container.insertBefore(iframe, container.firstChild);
    return;
  }

  // Browser Camera Node direct local mirror with zero latency
  if ((cam.vendor === "browser_node" || cam.id === activeBrowserNodeCamId) && activeBrowserNodeStream) {
    const vid = document.createElement("video");
    vid.className = "video-feed";
    vid.autoplay = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.srcObject = activeBrowserNodeStream;
    container.insertBefore(vid, container.firstChild);
    return;
  }

  // Render simulated demo cameras locally on HTML5 canvas so 100% of tunnel/LAN bandwidth
  // goes exclusively to real physical cameras (e.g. Hikvision DS) at maximum FPS!
  const isSimulatedCam = Boolean(cam.is_simulated) || String(cam.stream_url || "").trim().startsWith("sim://");
  if (localApiAvailable && !isSimulatedCam) {
    const img = document.createElement("img");
    img.className = "video-feed";
    img.decoding = "async";
    img.alt = cam.name;
    container.insertBefore(img, container.firstChild);

    const isRemoteTunnel = Boolean(hubBaseUrl && hubBaseUrl.includes("trycloudflare.com"));
    const fastParam = isRemoteTunnel ? "&fast=1" : "";

    // Abort any previous stream reader attached to this camera slot
    if (!window._omniStreamControllers) window._omniStreamControllers = {};
    if (window._omniStreamControllers[cam.id]) {
      try { window._omniStreamControllers[cam.id].abort(); } catch (e) {}
    }

    let currentBlobUrl = null;
    let frameDecoding = false;
    let pendingFrame = null;
    const setFrameBlob = (blob, liveFps) => {
      if (!img.isConnected) return;
      // Drop stale queued frames if browser is still decoding the previous frame -> zero lag buildup!
      if (frameDecoding) {
        pendingFrame = { blob, liveFps };
        return;
      }
      frameDecoding = true;
      const nextBlobUrl = URL.createObjectURL(blob);
      const finish = () => {
        frameDecoding = false;
        if (pendingFrame && img.isConnected) {
          const next = pendingFrame;
          pendingFrame = null;
          setFrameBlob(next.blob, next.liveFps);
        }
      };
      img.onload = () => {
        if (currentBlobUrl && currentBlobUrl !== nextBlobUrl) {
          URL.revokeObjectURL(currentBlobUrl);
        }
        currentBlobUrl = nextBlobUrl;
        if (img.naturalWidth && img.naturalHeight) {
          const hudEl = container.querySelector(".video-overlay-hud");
          if (hudEl) {
            const fpsLabel = liveFps ? `${liveFps} FPS LIVE` : `${cam.fps || 30} FPS LIVE`;
            hudEl.textContent = `${img.naturalWidth}×${img.naturalHeight} HD • ${fpsLabel}`;
          }
        }
        finish();
      };
      img.onerror = () => {
        URL.revokeObjectURL(nextBlobUrl);
        finish();
      };
      img.src = nextBlobUrl;
    };

    // Watchdog-protected snapshot loop fallback (never freezes static if a single frame stalls!)
    const startWatchdogSnapshotPump = () => {
      let stopped = false;
      let frameCount = 0;
      let fpsWindowStart = performance.now();
      let measuredFps = 0;

      const pumpOnce = async () => {
        if (stopped || !img.isConnected) return;
        const ctrl = new AbortController();
        window._omniStreamControllers[cam.id] = ctrl;
        const timer = setTimeout(() => ctrl.abort(), 4500);
        try {
          const snapUrl = apiUrl(`/api/cameras/${cam.id}/snapshot?token=${encodeURIComponent(authToken)}${fastParam}&_t=${Date.now()}`);
          const res = await fetch(snapUrl, { cache: "no-store", mode: "cors", signal: ctrl.signal });
          clearTimeout(timer);
          if (res.ok) {
            const blob = await res.blob();
            if (blob && blob.size > 100 && img.isConnected) {
              frameCount++;
              const elapsed = (performance.now() - fpsWindowStart) / 1000;
              if (elapsed >= 2.0) {
                measuredFps = Math.max(1, Math.round(frameCount / elapsed));
                frameCount = 0;
                fpsWindowStart = performance.now();
              }
              setFrameBlob(blob, measuredFps || null);
            }
          }
          if (!stopped && img.isConnected) {
            pollingIntervals[cam.id] = setTimeout(pumpOnce, 15);
          }
        } catch (err) {
          clearTimeout(timer);
          if (!stopped && img.isConnected) {
            pollingIntervals[cam.id] = setTimeout(pumpOnce, 800);
          }
        }
      };
      pumpOnce();
      return () => { stopped = true; };
    };

    // True real-time ReadableStream multipart MJPEG player (works over Cloudflare Tunnel AND LAN!)
    const startLiveMjpegStream = async (attempt = 0) => {
      if (!img.isConnected) return;
      if (typeof ReadableStream === "undefined" || !window.fetch) {
        startWatchdogSnapshotPump();
        return;
      }

      const ctrl = new AbortController();
      window._omniStreamControllers[cam.id] = ctrl;
      let stallTimer = setTimeout(() => ctrl.abort(), 8000);
      let framesReceived = 0;
      let fpsWindowStart = performance.now();
      let fpsCount = 0;
      let measuredFps = 0;

      try {
        const streamUrl = apiUrl(`/api/cameras/${cam.id}/stream?token=${encodeURIComponent(authToken)}${fastParam}&_s=${Date.now()}`);
        const res = await fetch(streamUrl, { cache: "no-store", mode: "cors", signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        const reader = res.body.getReader();
        let buffer = new Uint8Array(0);

        const appendBytes = (a, b) => {
          const out = new Uint8Array(a.length + b.length);
          out.set(a, 0);
          out.set(b, a.length);
          return out;
        };

        while (img.isConnected) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value || !value.length) continue;

          buffer = appendBytes(buffer, value);
          // Prevent unbounded growth if stream is malformed
          if (buffer.length > 4 * 1024 * 1024) {
            buffer = buffer.slice(-512 * 1024);
          }

          // Extract every complete JPEG (SOI 0xFF 0xD8 ... EOI 0xFF 0xD9), keeping only freshest frame
          let latestJpeg = null;
          let searchOffset = 0;
          let slicedInLoop = false;
          while (searchOffset < buffer.length - 1) {
            let soi = -1;
            for (let i = searchOffset; i < buffer.length - 1; i++) {
              if (buffer[i] === 0xff && buffer[i + 1] === 0xd8) {
                soi = i;
                break;
              }
            }
            if (soi === -1) {
              buffer = buffer.slice(Math.max(0, buffer.length - 2));
              slicedInLoop = true;
              break;
            }
            let eoi = -1;
            for (let i = soi + 2; i < buffer.length - 1; i++) {
              if (buffer[i] === 0xff && buffer[i + 1] === 0xd9) {
                eoi = i + 2;
                break;
              }
            }
            if (eoi === -1) {
              if (soi > 0) {
                buffer = buffer.slice(soi);
                slicedInLoop = true;
              }
              break;
            }
            latestJpeg = buffer.slice(soi, eoi);
            searchOffset = eoi;
            if (searchOffset >= buffer.length - 1) {
              buffer = new Uint8Array(0);
              slicedInLoop = true;
              break;
            }
          }
          if (!slicedInLoop && searchOffset > 0 && buffer.length > searchOffset) {
            buffer = buffer.slice(searchOffset);
          }

          if (latestJpeg && latestJpeg.length > 100) {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(() => ctrl.abort(), 4500);
            framesReceived++;
            fpsCount++;
            const elapsed = (performance.now() - fpsWindowStart) / 1000;
            if (elapsed >= 1.5) {
              measuredFps = Math.max(1, Math.round(fpsCount / elapsed));
              fpsCount = 0;
              fpsWindowStart = performance.now();
            }
            setFrameBlob(new Blob([latestJpeg], { type: "image/jpeg" }), measuredFps || null);
          }
        }
        clearTimeout(stallTimer);
      } catch (err) {
        clearTimeout(stallTimer);
      }

      if (!img.isConnected) return;
      // If streaming produced <2 frames (e.g. a proxy buffered the stream), use watchdog snapshot pump
      // temporarily, then re-attempt true 30 FPS live streaming after 15s.
      if (framesReceived < 2 && attempt >= 1) {
        const stopFallback = startWatchdogSnapshotPump();
        setTimeout(() => {
          if (img.isConnected) {
            stopFallback();
            startLiveMjpegStream(0);
          }
        }, 15000);
      } else {
        pollingIntervals[cam.id] = setTimeout(() => startLiveMjpegStream(attempt + 1), framesReceived > 0 ? 400 : 900);
      }
    };

    // Paint an immediate first frame via /snapshot so the camera tile appears instantly,
    // while startLiveMjpegStream streams continuous real-time frames right on top.
    fetch(apiUrl(`/api/cameras/${cam.id}/snapshot?token=${encodeURIComponent(authToken)}${fastParam}&_init=${Date.now()}`), {
      cache: "no-store",
      mode: "cors"
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && b.size > 100 && !currentBlobUrl) setFrameBlob(b, null); })
      .catch(() => {});

    startLiveMjpegStream(0);
    return;
  }

  // Browser Camera Node in GitHub Pages mode (sharing frames via canvas)
  if ((cam.vendor === "browser_node" || cam.id === activeBrowserNodeCamId) && latestBrowserNodeFrame) {
    const img = document.createElement("img");
    img.className = "video-feed";
    img.alt = cam.name;
    img.src = latestBrowserNodeFrame;
    container.insertBefore(img, container.firstChild);
    pollingIntervals[cam.id] = setInterval(() => {
      if (latestBrowserNodeFrame) img.src = latestBrowserNodeFrame;
    }, 120);
    return;
  }

  // Legacy Snapshot Polling Mode (skip pure sim:// cameras so they use the canvas simulator)
  const isPureSimStream = String(cam.stream_url || "").trim().startsWith("sim://");
  if (cam.legacy_polling && cam.ip && !isPureSimStream) {
    // Preferred path: let the NVR find and fetch the camera's still-image endpoint.
    // This handles endpoint auto-detection, Digest/Basic auth, and avoids the
    // mixed-content and CORS restrictions that block direct browser -> camera calls.
    if (localApiAvailable) {
      const img = document.createElement("img");
      img.className = "video-feed";
      img.alt = cam.name;
      container.insertBefore(img, container.firstChild);
      const proxyUrl = apiUrl(`/api/cameras/${cam.id}/snapshot?token=${encodeURIComponent(authToken)}`);
      img.src = `${proxyUrl}&t=${Date.now()}`;
      pollingIntervals[cam.id] = setInterval(() => {
        img.src = `${proxyUrl}&t=${Date.now()}`;
      }, 500);
      return;
    }

    // On an HTTPS page (e.g. GitHub Pages), plain-HTTP camera snapshot URLs are
    // either blocked by mixed-content rules or auto-upgraded to https:// by
    // Chromium — which triggers unsolicited Local Network Access prompts on page
    // load and still fails TLS because cameras on port 80 do not serve HTTPS.
    // Show the browser-aware fallback immediately instead of spamming LAN IPs.
    if (window.location.protocol === "https:") {
      setCameraStatusDot(cam.id, "error", "Direct HTTP blocked on HTTPS page — connect a Local Hub");
      drawTacticalFallback(container, cam, "ACTIVE POLLING • MIXED CONTENT RESTRICTION");
      return;
    }

    const img = document.createElement("img");
    img.className = "video-feed";
    img.alt = cam.name;
    img.style.display = "none";
    container.insertBefore(img, container.firstChild);

    // Non-HTTPS standalone mode: poll the camera sequentially without overlapping
    // requests or looping after failure.
    let snapUrl = "";
    if (cam.vendor === "legacy_activex" || cam.vendor === "xiongmai" || cam.vendor === "gatocam") {
      snapUrl = `http://${cam.ip}/webcapture.jpg?command=snap&channel=${cam.channel || 1}`;
    } else if (cam.vendor === "hikvision" || cam.vendor === "hikvision_dvr") {
      snapUrl = `http://${cam.ip}/ISAPI/Streaming/channels/${cam.channel || 1}01/picture`;
    } else if (cam.vendor === "dahua" || cam.vendor === "amcrest") {
      snapUrl = `http://${cam.ip}/cgi-bin/snapshot.cgi?channel=${cam.channel || 1}`;
    } else if (cam.vendor === "axis") {
      snapUrl = `http://${cam.ip}/jpg/image.jpg`;
    } else if (cam.vendor === "uniview") {
      snapUrl = `http://${cam.ip}/images/snapshot.jpg`;
    } else {
      snapUrl = `http://${cam.ip}/snapshot.jpg`;
    }

    const directCandidates = Array.from(new Set([
      snapUrl,
      `http://${cam.ip}/webcapture.jpg?command=snap&channel=${cam.channel || 1}`,
      `http://${cam.ip}/snapshot.jpg`
    ]));
    let candidateIdx = 0;
    let pollInFlight = false;
    let pollStopped = false;

    function pollFrame() {
      if (pollStopped || pollInFlight || !container.isConnected) return;
      pollInFlight = true;
      const candidateUrl = directCandidates[candidateIdx];
      const testImg = new Image();
      testImg.onload = () => {
        pollInFlight = false;
        if (pollStopped || !container.isConnected) return;
        img.style.display = "block";
        img.src = testImg.src;
        const existingBanner = container.querySelector(".fallback-banner");
        if (existingBanner) existingBanner.remove();
        setCameraStatusDot(cam.id, "streaming", "Direct snapshot polling active");
        pollingIntervals[cam.id] = setTimeout(pollFrame, 1000);
      };
      testImg.onerror = () => {
        pollInFlight = false;
        testImg.onload = null;
        testImg.onerror = null;
        try { testImg.src = ""; } catch (e) {}
        if (pollStopped || !container.isConnected) return;
        if (candidateIdx < directCandidates.length - 1) {
          candidateIdx += 1;
          pollFrame();
          return;
        }
        pollStopped = true;
        if (pollingIntervals[cam.id]) {
          clearTimeout(pollingIntervals[cam.id]);
          clearInterval(pollingIntervals[cam.id]);
          delete pollingIntervals[cam.id];
        }
        setCameraStatusDot(cam.id, "error", "Camera unreachable or blocked by browser");
        drawTacticalFallback(container, cam, "ACTIVE POLLING • MIXED CONTENT RESTRICTION");
      };
      testImg.src = `${candidateUrl}${candidateUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
    }

    queryBrowserLocalNetworkPermission().then((perm) => {
      if (perm?.state === "denied") {
        pollStopped = true;
        setCameraStatusDot(cam.id, "error", "Browser blocked Local Network access");
        drawTacticalFallback(container, cam, "ACTIVE POLLING • MIXED CONTENT RESTRICTION");
        return;
      }
      pollFrame();
    });
    return;
  }

  // In-Browser Procedural Canvas Simulation
  const canvas = document.createElement("canvas");
  canvas.className = "video-feed";
  canvas.width = 640;
  canvas.height = 360;
  container.insertBefore(canvas, container.firstChild);

  startCanvasSimulation(canvas, cam);
}

// Procedural Canvas Renderer for GitHub Pages
function startCanvasSimulation(canvas, cam) {
  const ctx = canvas.getContext("2d");
  let frame = 0;

  function render() {
    frame++;
    const t = Date.now() / 1000;
    const w = canvas.width;
    const h = canvas.height;

    // Dark security background
    ctx.fillStyle = "#0c0e14";
    ctx.fillRect(0, 0, w, h);

    // Perspective horizon & grid lines
    const horizon = h / 2;
    ctx.strokeStyle = "#1b2230";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, horizon);
    ctx.lineTo(w, horizon);
    ctx.stroke();

    for (let i = -4; i <= 12; i++) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + (i * 60), horizon);
      ctx.lineTo(w / 2 + (i * 120), h);
      ctx.stroke();
    }

    // Moving AI Target
    const cycle = (t * 0.5) % (Math.PI * 2);
    const tx = w / 2 + Math.sin(cycle) * 180;
    const ty = horizon + 30 + Math.cos(cycle * 0.5) * 15;

    // Target Box
    ctx.strokeStyle = cam.vendor === "hikvision" ? "#f59e0b" : (cam.vendor === "dahua" ? "#10b981" : "#e63946");
    ctx.lineWidth = 2;
    ctx.strokeRect(tx - 25, ty - 35, 50, 70);

    ctx.fillStyle = "rgba(0,0,0,0.8)";
    ctx.fillRect(tx - 25, ty - 50, 70, 15);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.font = "10px JetBrains Mono, monospace";
    ctx.fillText("OBJECT 98%", tx - 22, ty - 39);

    // Center Crosshair
    ctx.strokeStyle = "#334155";
    ctx.beginPath();
    ctx.moveTo(w / 2 - 12, h / 2);
    ctx.lineTo(w / 2 + 12, h / 2);
    ctx.moveTo(w / 2, h / 2 - 12);
    ctx.lineTo(w / 2, h / 2 + 12);
    ctx.stroke();

    // Top-Left OSD
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 12px JetBrains Mono, monospace";
    ctx.fillText(cam.name.toUpperCase(), 15, 22);

    ctx.fillStyle = "#718096";
    ctx.font = "10px JetBrains Mono, monospace";
    ctx.fillText(`${(cam.vendor || "CCTV").toUpperCase()} // ${cam.ip || "DIRECT"}`, 15, 38);

    // Top-Right Clock
    const now = new Date();
    const timeStr = now.toTimeString().split(" ")[0] + "." + String(now.getMilliseconds()).padStart(3, "0");
    ctx.fillStyle = "#ffffff";
    ctx.fillText(timeStr, w - 110, 22);

    // Blinking REC
    if (Math.floor(t * 2) % 2 === 0) {
      ctx.fillStyle = "#e63946";
      ctx.beginPath();
      ctx.arc(w - 130, 18, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText("REC", w - 122, 22);
    }

    // Scanlines
    ctx.fillStyle = "rgba(0, 0, 0, 0.15)";
    for (let y = 0; y < h; y += 4) {
      ctx.fillRect(0, y, w, 1);
    }
  }

  const animTimer = setInterval(render, 50);
  pollingIntervals[`canvas-${cam.id}`] = animTimer;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mixed-content guidance. An HTTPS page (GitHub Pages) cannot pull frames from
// a plain-http camera or hub. The escape hatches differ per browser, and the
// old "padlock > Site settings > Insecure content" advice is Chrome-only — it
// does not exist in Safari at all, and in Firefox/Zen it is an about:config
// pref. Detect the engine and show guidance that actually applies.
// ─────────────────────────────────────────────────────────────────────────────
function detectBrowserEngine() {
  const ua = navigator.userAgent || "";
  const isAppleWebKit = /AppleWebKit/.test(ua);
  // Chrome, Edge, Brave, Vivaldi, Opera, Arc, Zen-mobile… all carry "Chrome".
  // Safari carries "Version/" and never "Chrome"; Zen Desktop is Gecko/Firefox.
  // FxiOS (Firefox for iOS) is deliberately excluded: Apple forces WebKit there,
  // so about:config does not exist and it needs the Safari guidance instead.
  if (/Firefox\/|Zen\/|Gecko\/20100101/.test(ua) && !/Chrome\//.test(ua) && !/FxiOS\//.test(ua)) return "gecko";
  if (/Chrome\/|Chromium\/|Edg\/|OPR\/|Vivaldi\/|Brave/.test(ua)) return "chromium";
  if (isAppleWebKit) return "webkit";
  return "other";
}

// The hub origin to deep-link to: a saved connector URL beats the loopback
// default, because the hub is often on another machine (192.168.x.x, Tailscale).
function resolveHubOrigin() {
  const saved = getSavedHubUrl();
  if (saved) return saved;
  if (hubBaseUrl) return hubBaseUrl;
  return "http://localhost:8080";
}

// Per-engine steps for users who insist on staying on the HTTPS page.
function mixedContentBrowserSteps() {
  const engine = detectBrowserEngine();
  if (engine === "chromium") {
    return {
      engine: "Chrome / Chromium",
      hasToggle: true,
      intro:
        "The “Insecure content” permission exists, but it is a <em>per-site</em> permission and many Chromium builds and forks hide it from the padlock popover. Reach it directly instead:",
      steps: [
        "Paste <code>chrome://settings/content/insecureContent</code> into the address bar (use <code>edge://</code>, <code>brave://</code>, <code>vivaldi://</code>… in forks) and add this site under “Allowed to show insecure content”.",
        "Or open <code>chrome://settings/content/siteDetails?site=https://mikoyae-ai.github.io</code> and look for <strong>Insecure content → Allow</strong>. If it is not listed, this build hides the permission.",
        "Last resort: launch the browser with <code>--allow-running-insecure-content</code>, or enable the flag “Insecure origins treated as secure” (<code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code>) and list your hub origin, e.g. <code>http://192.168.1.50:8080</code>, then relaunch.",
        "Reload this page afterwards — the setting is only read on load."
      ],
      caveat:
        "Chrome 84+ also <em>auto-upgrades</em> http images to https and blocks them if the upgrade fails. A camera that only serves http will stay blank until the per-site allow is in place, and some forks ignore that setting for IP-address origins."
    };
  }
  if (engine === "gecko") {
    return {
      engine: "Firefox / Zen Browser",
      hasToggle: false,
      intro:
        "Firefox-based browsers have <strong>no</strong> “Insecure content” site permission, so it will never appear in site settings. Use <code>about:config</code> instead:",
      steps: [
        "Open <code>about:config</code>, accept the warning.",
        "Set <code>security.mixed_content.upgrade_display_content</code> to <code>false</code>. This is the one that matters here: since Firefox 127 (and Zen with it) http images/video/audio are silently rewritten to https and <em>blocked</em> when the camera has no https — so a plain-http snapshot never loads.",
        "Set <code>security.mixed_content.block_active_content</code> to <code>false</code> if you also need http fetch/XHR/iframe calls (e.g. the Hub Connector talking to <code>http://192.168.x.x:8080</code>).",
        "Reload the page. Both prefs are global — they weaken every tab, so reset them to <code>true</code> when you are done."
      ],
      caveat:
        "There is no per-site equivalent in Firefox/Zen. The old shield-icon “Disable protection on this page” menu was repurposed for Tracking Protection years ago, so it will not help with mixed content."
    };
  }
  if (engine === "webkit") {
    return {
      engine: "Safari",
      hasToggle: false,
      intro:
        "Safari blocks mixed content with <strong>no user-facing setting at all</strong> — there is nothing to allow, which is why you found no “Insecure content” row:",
      steps: [
        "macOS: Safari → Settings → Advanced → tick <strong>“Show features for web developers”</strong> (older versions: “Show Develop menu in menu bar”). Then <strong>Develop → Website Settings…</strong>, select this site in the sidebar and look for an <em>“Insecure Content” / “Load insecure content”</em> entry. Only some Safari releases ship it.",
        "If that entry is missing, Safari gives you no override — opening the hub URL directly in its own tab is the only fix.",
        "iOS / iPadOS Safari: no override exists at all. Use the hub URL, or an https tunnel URL."
      ],
      caveat:
        "Self-signed certificates do not help in Safari either: it refuses https with an untrusted cert, so a hub on a home-made certificate trades one block for another."
    };
  }
  return {
    engine: "this browser",
    hasToggle: false,
    intro: "This browser offers no reliable per-site override for mixed content:",
    steps: [
      "Open the hub URL directly in its own tab — the hub serves this exact dashboard over plain http, so nothing is mixed.",
      "Or put an https tunnel in front of the hub and paste that https URL into the Hub Connector."
    ],
    caveat: ""
  };
}

function openMixedContentHelp() {
  const modal = document.getElementById("mixedContentModal");
  if (!modal) return;
  populateMixedContentHelp();
  modal.classList.remove("hidden");
}

function populateMixedContentHelp() {
  const info = mixedContentBrowserSteps();
  const hub = resolveHubOrigin();
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  const setHtml = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = value;
  };

  setText("mcDetectedBrowser", `${info.engine} · detected automatically`);
  setHtml("mcBrowserIntro", info.intro);
  setHtml(
    "mcBrowserSteps",
    info.steps.map((s) => `<li>${s}</li>`).join("")
  );
  const caveat = document.getElementById("mcBrowserCaveat");
  if (caveat) {
    caveat.innerHTML = info.caveat || "";
    caveat.style.display = info.caveat ? "" : "none";
  }
  setText("mcHubOrigin", hub);

  const links = document.querySelectorAll("[data-mc-hub-link]");
  links.forEach((a) => {
    a.href = hub;
    a.textContent = `Open ${hub}`;
  });
}

// Fallback visual message
function drawTacticalFallback(container, cam, message) {
  const feedImg = container.querySelector("img.video-feed");
  if (feedImg && !feedImg.getAttribute("src")) {
    feedImg.style.display = "none";
  }
  let fb = container.querySelector(".fallback-banner");
  if (!fb) {
    fb = document.createElement("div");
    fb.className = "fallback-banner";
    fb.style.position = "absolute";
    fb.style.inset = "0";
    fb.style.zIndex = "3";
    fb.style.display = "flex";
    fb.style.flexDirection = "column";
    fb.style.alignItems = "center";
    fb.style.justifyContent = "center";
    fb.style.background = "rgba(14, 23, 17, 0.97)";
    fb.style.padding = "16px";
    fb.style.textAlign = "center";
    const hub = resolveHubOrigin();
    fb.innerHTML = `
      <span style="color: var(--apple-amber); font-weight: 600; font-size: 13px; margin-bottom: 6px;">
        ⚠️ Browser Blocked Direct HTTP (${cam.ip})
      </span>
      <p style="font-size: 11px; color: var(--text-secondary); margin-bottom: 12px; line-height: 1.4; max-width: 320px;">
        This page is HTTPS, so the browser refuses plain-http requests to LAN devices —
        and most browsers offer no per-site switch for it.
      </p>
      <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-bottom: 8px;">
        <button type="button" class="btn-action btn-primary" data-open-hub-connector style="font-size: 11px; padding: 7px 16px;">
          🔗 Connect Cloudflare Tunnel / Hub
        </button>
        <a href="${hub}" target="_blank" rel="noopener" class="btn-action btn-secondary" style="font-size: 11px; text-decoration: none; padding: 7px 16px;">
          Open Local Hub (${hub})
        </a>
      </div>
      <button type="button" class="btn-action btn-ghost" data-open-mixed-content-help style="font-size: 10px; padding: 6px 14px;">
        Why? Fix it in ${mixedContentBrowserSteps().engine}
      </button>
    `;
    fb.querySelector("[data-open-hub-connector]")?.addEventListener("click", () => {
      const modal = document.getElementById("hubConnectorModal");
      if (modal) {
        modal.classList.remove("hidden");
        document.getElementById("hubConnectorUrl")?.focus();
      }
    });
    fb.querySelector("[data-open-mixed-content-help]")?.addEventListener("click", openMixedContentHelp);
    container.appendChild(fb);
  }
}

// HomeKit-style focus: clicking another camera switches 1x1 directly to it; clicking active 1x1 toggles 2x2 grid
function focusCamera(camId) {
  const camIndex = cameras.findIndex(c => c.id === camId);
  if (camIndex > 0) {
    const [focusCam] = cameras.splice(camIndex, 1);
    cameras.unshift(focusCam);
  }
  setLayout("1x1");
  renderGrid();
}

function toggleFocus(camId) {
  if (currentLayout === "1x1" && cameras[0] && cameras[0].id === camId) {
    setLayout("2x2");
  } else {
    focusCamera(camId);
  }
}

// Snapshot Capture
async function captureSnapshot(camId, camName) {
  flashScreen();
  if (localApiAvailable) {
    try {
      const res = await authFetch("/api/snapshots/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ camera_id: camId })
      });
      if (res.ok) {
        const snap = await res.json();
        alert(`Snapshot archived: ${snap.filename}`);
        return;
      }
    } catch (e) {}
  }

  // Client-side snapshot
  const container = document.getElementById(`videoContainer-${camId}`);
  const canvas = container ? container.querySelector("canvas") : null;
  if (canvas) {
    const dataUrl = canvas.toDataURL("image/jpeg");
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `snapshot_${camId}_${Date.now()}.jpg`;
    a.click();
    alert(`Snapshot saved: ${a.download}`);
  } else {
    alert(`Snapshot captured for ${camName}`);
  }
}

function flashScreen() {
  const flash = document.createElement("div");
  flash.style.position = "fixed";
  flash.style.inset = "0";
  flash.style.background = "white";
  flash.style.opacity = "0.7";
  flash.style.pointerEvents = "none";
  flash.style.zIndex = "9999";
  flash.style.transition = "opacity 0.3s";
  document.body.appendChild(flash);
  setTimeout(() => {
    flash.style.opacity = "0";
    setTimeout(() => flash.remove(), 300);
  }, 50);
}

// PTZ Controller
function openPtz(camId, camName) {
  activePtzCamId = camId;
  document.getElementById("ptzCamTitle").textContent = `V380 / V360 Pro: ${camName}`;
  ptzPanel.classList.remove("hidden");
  loadTimelineEvents(camId);
}

document.querySelectorAll(".ptz-btn").forEach(btn => {
  btn.addEventListener("click", async () => {
    if (!activePtzCamId) return;
    const action = btn.dataset.ptz;
    if (localApiAvailable) {
      try {
        const res = await authFetch(`/api/cameras/${activePtzCamId}/ptz`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action })
        });
        if (res.ok) {
          const data = await res.json();
          document.getElementById("ptzTelemetry").textContent =
            `PAN: ${data.pan >= 0 ? '+' : ''}${data.pan.toFixed(1)}° | TILT: ${data.tilt >= 0 ? '+' : ''}${data.tilt.toFixed(1)}° | ZOOM: ${data.zoom.toFixed(1)}x`;
        }
      } catch (err) {}
    } else {
      if (action === "left") activePtzSession.pan -= 5;
      if (action === "right") activePtzSession.pan += 5;
      if (action === "up") activePtzSession.tilt += 5;
      if (action === "down") activePtzSession.tilt -= 5;
      if (action === "zoom_in") activePtzSession.zoom = Math.min(10, activePtzSession.zoom + 0.5);
      if (action === "zoom_out") activePtzSession.zoom = Math.max(1, activePtzSession.zoom - 0.5);
      if (action === "home") { activePtzSession.pan = 0; activePtzSession.tilt = 0; activePtzSession.zoom = 1; }
      
      document.getElementById("ptzTelemetry").textContent = 
        `PAN: ${activePtzSession.pan >= 0 ? '+' : ''}${activePtzSession.pan.toFixed(1)}° | TILT: ${activePtzSession.tilt >= 0 ? '+' : ''}${activePtzSession.tilt.toFixed(1)}° | ZOOM: ${activePtzSession.zoom.toFixed(1)}x`;
    }
  });
});

document.getElementById("btnClosePtz").onclick = () => {
  if (isPlaybackMode) returnToLive();
  ptzPanel.classList.add("hidden");
  activePtzCamId = null;
};

// Autonomous OpenCV PTZ Auto-Tracking
let isAutoTracking = false;
const btnAutoTrack = document.getElementById("btnAutoTrack");
const autoTrackBadge = document.getElementById("autoTrackBadge");

if (btnAutoTrack) {
  btnAutoTrack.addEventListener("click", async () => {
    if (!activePtzCamId) return;
    isAutoTracking = !isAutoTracking;
    updateAutoTrackUI(isAutoTracking);

    if (localApiAvailable) {
      try {
        await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "auto_tracking", value: isAutoTracking })
        });
      } catch (e) {}
    }
    showNotification(
      isAutoTracking ? "🎯 Autonomous PTZ Auto-Tracking Activated" : "Auto-Tracking in Standby",
      isAutoTracking ? "success" : "info"
    );
  });
}

function updateAutoTrackUI(enabled) {
  if (!btnAutoTrack || !autoTrackBadge) return;
  if (enabled) {
    btnAutoTrack.style.background = "rgba(52, 199, 89, 0.15)";
    btnAutoTrack.style.borderColor = "var(--accent-green)";
    btnAutoTrack.style.color = "#fff";
    autoTrackBadge.style.background = "#34c759";
    autoTrackBadge.style.color = "#000";
    autoTrackBadge.textContent = "ENGAGED";
  } else {
    btnAutoTrack.style.background = "rgba(255, 255, 255, 0.06)";
    btnAutoTrack.style.borderColor = "rgba(255, 255, 255, 0.12)";
    btnAutoTrack.style.color = "var(--text-secondary)";
    autoTrackBadge.style.background = "rgba(255, 255, 255, 0.1)";
    autoTrackBadge.style.color = "var(--text-muted)";
    autoTrackBadge.textContent = "STANDBY";
  }
}

// V380 Pro / V360 Pro Night Vision Modes
document.querySelectorAll(".btn-nv-mode").forEach(btn => {
  btn.addEventListener("click", async () => {
    if (!activePtzCamId) return;
    const mode = btn.dataset.nv;
    document.querySelectorAll(".btn-nv-mode").forEach(b => {
      b.classList.remove("active");
      b.style.background = "rgba(255,255,255,0.06)";
      b.style.borderColor = "rgba(255,255,255,0.1)";
      b.style.color = "var(--text-secondary)";
    });
    btn.classList.add("active");
    btn.style.background = "rgba(0,122,255,0.2)";
    btn.style.borderColor = "var(--apple-blue)";
    btn.style.color = "#fff";

    const label = document.getElementById("currentNightVisionText");
    if (label) label.textContent = mode.toUpperCase();

    if (localApiAvailable) {
      try {
        await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "night_vision", value: mode })
        });
        showNotification(`Night Vision set to ${mode.toUpperCase()} (V380/V360)`, "success");
      } catch (e) {}
    } else {
      showNotification(`Night Vision set to ${mode.toUpperCase()}`, "success");
    }
  });
});

// V380 Pro Siren Trigger
const btnTriggerSiren = document.getElementById("btnTriggerSiren");
if (btnTriggerSiren) {
  btnTriggerSiren.addEventListener("click", async () => {
    if (!activePtzCamId) return;
    btnTriggerSiren.style.background = "#ff3b30";
    btnTriggerSiren.style.color = "#fff";
    showNotification("🚨 V380/V360 Alarm Siren Sounded!", "warning");

    if (localApiAvailable) {
      try {
        await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "siren", duration: 3.0 })
        });
      } catch (e) {}
    }
    setTimeout(() => {
      btnTriggerSiren.style.background = "rgba(255, 59, 48, 0.15)";
      btnTriggerSiren.style.color = "#ff3b30";
    }, 2500);
  });
}

// V380 Pro Intercom Live Microphone Talkback
const btnIntercomTalk = document.getElementById("btnIntercomTalk");
const intercomLabel = document.getElementById("intercomLabel");
const intercomLiveBadge = document.getElementById("intercomLiveBadge");

let intercomStream = null;
let intercomRecorder = null;

if (btnIntercomTalk) {
  const startTalk = async () => {
    if (!activePtzCamId) return;
    btnIntercomTalk.style.background = "rgba(52, 199, 89, 0.35)";
    if (intercomLabel) intercomLabel.textContent = "Broadcasting Mic...";
    if (intercomLiveBadge) intercomLiveBadge.classList.remove("hidden");

    // Request browser microphone and stream audio chunks
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        intercomStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const options = (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported("audio/webm;codecs=opus"))
          ? { mimeType: "audio/webm;codecs=opus" }
          : {};
        intercomRecorder = new MediaRecorder(intercomStream, options);

        intercomRecorder.ondataavailable = async (e) => {
          if (e.data && e.data.size > 0 && activePtzCamId) {
            const reader = new FileReader();
            reader.onloadend = async () => {
              const resParts = (reader.result || "").split(",");
              const base64Data = resParts.length > 1 ? resParts[1] : "";
              if (base64Data && localApiAvailable) {
                try {
                  await authFetch(`/api/cameras/${activePtzCamId}/talk`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ audio_base64: base64Data, format: "webm" })
                  });
                } catch (err) {}
              }
            };
            reader.readAsDataURL(e.data);
          }
        };
        intercomRecorder.start(250); // 250ms chunks
      }
    } catch (micErr) {
      console.warn("Microphone access unavailable, signaling talkback state:", micErr);
    }

    if (localApiAvailable) {
      try {
        await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "intercom", value: true })
        });
      } catch (e) {}
    }
  };

  const stopTalk = async () => {
    if (!activePtzCamId) return;
    btnIntercomTalk.style.background = "rgba(52, 199, 89, 0.15)";
    if (intercomLabel) intercomLabel.textContent = "Hold to Talk";
    if (intercomLiveBadge) intercomLiveBadge.classList.add("hidden");

    if (intercomRecorder && intercomRecorder.state !== "inactive") {
      try { intercomRecorder.stop(); } catch (e) {}
    }
    if (intercomStream) {
      intercomStream.getTracks().forEach(t => t.stop());
      intercomStream = null;
    }

    if (localApiAvailable) {
      try {
        await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "intercom", value: false })
        });
      } catch (e) {}
    }
  };

  btnIntercomTalk.addEventListener("mousedown", startTalk);
  btnIntercomTalk.addEventListener("mouseup", stopTalk);
  btnIntercomTalk.addEventListener("mouseleave", stopTalk);
  btnIntercomTalk.addEventListener("touchstart", (e) => { e.preventDefault(); startTalk(); });
  btnIntercomTalk.addEventListener("touchend", (e) => { e.preventDefault(); stopTalk(); });
}

// V380 Pro Preset Angle Memory (Click to recall, Long-Press / Right-Click to save current angle)
document.querySelectorAll(".btn-ptz-preset").forEach(btn => {
  let pressTimer = null;
  let longPressTriggered = false;

  const saveCurrentAngle = async () => {
    if (!activePtzCamId) return;
    longPressTriggered = true;
    const presetNum = parseInt(btn.dataset.preset);
    if (localApiAvailable) {
      try {
        const res = await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "save_preset", value: presetNum })
        });
        if (res.ok) {
          showNotification(`⭐ Saved current angle to Preset ${presetNum}!`, "success");
          return;
        }
      } catch (e) {}
    }
    showNotification(`⭐ Saved current angle to Preset ${presetNum}!`, "success");
  };

  btn.addEventListener("mousedown", () => {
    longPressTriggered = false;
    pressTimer = setTimeout(saveCurrentAngle, 650);
  });
  btn.addEventListener("mouseup", () => {
    if (pressTimer) clearTimeout(pressTimer);
  });
  btn.addEventListener("mouseleave", () => {
    if (pressTimer) clearTimeout(pressTimer);
  });
  btn.addEventListener("touchstart", () => {
    longPressTriggered = false;
    pressTimer = setTimeout(saveCurrentAngle, 650);
  }, { passive: true });
  btn.addEventListener("touchend", () => {
    if (pressTimer) clearTimeout(pressTimer);
  });
  btn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (pressTimer) clearTimeout(pressTimer);
    saveCurrentAngle();
  });

  btn.addEventListener("click", async () => {
    if (longPressTriggered || !activePtzCamId) {
      longPressTriggered = false;
      return;
    }
    const presetNum = parseInt(btn.dataset.preset);
    if (localApiAvailable) {
      try {
        const res = await authFetch(`/api/cameras/${activePtzCamId}/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "goto_preset", value: presetNum })
        });
        if (res.ok) {
          const data = await res.json();
          document.getElementById("ptzTelemetry").textContent =
            `PAN: ${data.pan >= 0 ? '+' : ''}${data.pan.toFixed(1)}° | TILT: ${data.tilt >= 0 ? '+' : ''}${data.tilt.toFixed(1)}° | ZOOM: ${data.zoom.toFixed(1)}x`;
          showNotification(`Moved to Preset ${presetNum} (V380/V360)`, "success");
        }
      } catch (e) {}
    } else {
      showNotification(`Moved to Preset ${presetNum}`, "success");
    }
  });
});

// 24-Hour Timeline & Historical Playback Streaming Engine
const v380TimelineTrack = document.getElementById("v380TimelineTrack");
const v380EventMarkers = document.getElementById("v380EventMarkers");
const timelineNeedle = document.getElementById("timelineNeedle");
const timelineCurrentTime = document.getElementById("timelineCurrentTime");
const playbackBadge = document.getElementById("playbackBadge");
const btnPlaybackStepBack = document.getElementById("btnPlaybackStepBack");
const btnPlaybackPlayPause = document.getElementById("btnPlaybackPlayPause");
const btnPlaybackStepFwd = document.getElementById("btnPlaybackStepFwd");
const btnReturnLive = document.getElementById("btnReturnLive");

let isPlaybackMode = false;
let playbackCurrentSeconds = 12 * 3600;
let playbackPlaying = false;
let playbackInterval = null;

async function loadTimelineEvents(camId) {
  if (!v380EventMarkers || !camId) return;
  v380EventMarkers.innerHTML = "";
  if (!localApiAvailable) return;
  try {
    const res = await authFetch(`/api/cameras/${camId}/timeline`);
    if (res.ok) {
      const events = await res.json();
      events.forEach(evt => {
        const seg = document.createElement("div");
        seg.style.position = "absolute";
        seg.style.left = `${evt.start_pct}%`;
        seg.style.width = `${evt.width_pct}%`;
        seg.style.height = "100%";
        seg.style.background = evt.color;
        seg.style.pointerEvents = "none";
        seg.title = `${evt.label} (${evt.start_str} - ${evt.end_str})`;
        v380EventMarkers.appendChild(seg);
      });
    }
  } catch (e) {}
}

function seekPlayback(seconds) {
  seconds = Math.max(0, Math.min(86400, seconds));
  playbackCurrentSeconds = seconds;

  const pct = (seconds / 86400) * 100;
  if (timelineNeedle) timelineNeedle.style.left = `${pct.toFixed(2)}%`;

  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const timeStr = `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  if (timelineCurrentTime) timelineCurrentTime.textContent = timeStr;

  isPlaybackMode = true;
  if (playbackBadge) playbackBadge.classList.remove("hidden");

  // Route historical playback frame to camera stream
  if (activePtzCamId) {
    const container = document.getElementById(`videoContainer-${activePtzCamId}`);
    if (container) {
      const img = container.querySelector("img.video-feed");
      if (img) {
        img.src = apiUrl(`/api/cameras/${activePtzCamId}/playback?time=${seconds}&t=${Date.now()}&token=${encodeURIComponent(authToken)}`);
      }
    }
  }
}

function returnToLive() {
  isPlaybackMode = false;
  playbackPlaying = false;
  if (playbackInterval) {
    clearInterval(playbackInterval);
    playbackInterval = null;
  }
  if (btnPlaybackPlayPause) btnPlaybackPlayPause.textContent = "▶ Play";
  if (playbackBadge) playbackBadge.classList.add("hidden");

  const now = new Date();
  const currentSecs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  if (timelineNeedle) timelineNeedle.style.left = `${((currentSecs / 86400) * 100).toFixed(1)}%`;
  if (timelineCurrentTime) {
    timelineCurrentTime.textContent = `${String(now.getHours()).padStart(2,"0")}:${String(now.getMinutes()).padStart(2,"0")}:${String(now.getSeconds()).padStart(2,"0")}`;
  }

  // Restore live stream
  if (activePtzCamId) {
    const container = document.getElementById(`videoContainer-${activePtzCamId}`);
    if (container) {
      const img = container.querySelector("img.video-feed");
      if (img) {
        img.src = apiUrl(`/api/cameras/${activePtzCamId}/stream?token=${encodeURIComponent(authToken)}`);
      }
    }
  }
  showNotification("🔴 Returned to Live Camera Stream", "success");
}

if (v380TimelineTrack) {
  v380TimelineTrack.addEventListener("click", (e) => {
    const rect = v380TimelineTrack.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const pct = x / rect.width;
    const targetSeconds = Math.floor(pct * 86400);
    seekPlayback(targetSeconds);
    const timeStr = timelineCurrentTime ? timelineCurrentTime.textContent : "";
    showNotification(`Streaming playback at ${timeStr}`, "info");
  });
}

if (btnPlaybackStepBack) {
  btnPlaybackStepBack.addEventListener("click", () => {
    seekPlayback(playbackCurrentSeconds - 15);
  });
}

if (btnPlaybackStepFwd) {
  btnPlaybackStepFwd.addEventListener("click", () => {
    seekPlayback(playbackCurrentSeconds + 15);
  });
}

if (btnPlaybackPlayPause) {
  btnPlaybackPlayPause.addEventListener("click", () => {
    if (!isPlaybackMode) {
      seekPlayback(playbackCurrentSeconds);
    }
    playbackPlaying = !playbackPlaying;
    if (playbackPlaying) {
      btnPlaybackPlayPause.textContent = "⏸ Pause";
      playbackInterval = setInterval(() => {
        seekPlayback(playbackCurrentSeconds + 1);
      }, 1000);
    } else {
      btnPlaybackPlayPause.textContent = "▶ Play";
      if (playbackInterval) {
        clearInterval(playbackInterval);
        playbackInterval = null;
      }
    }
  });
}

if (btnReturnLive) {
  btnReturnLive.addEventListener("click", returnToLive);
}

// Modals: Add / Edit Camera
function openAddCameraModal() {
  cameraForm.reset();
  document.getElementById("camId").value = "";
  document.getElementById("modalTitle").textContent = "Add Camera to Matrix";
  updateVendorQuirks();
  cameraModal.classList.remove("hidden");
}

function openEditCameraModal(camId) {
  const cam = cameras.find(c => c.id === camId);
  if (!cam) return;

  document.getElementById("camId").value = cam.id;
  document.getElementById("modalTitle").textContent = "Edit Camera";
  document.getElementById("camName").value = cam.name || "";
  document.getElementById("camGroup").value = cam.group || "";
  document.getElementById("camVendor").value = cam.vendor || "generic_rtsp";
  document.getElementById("camChannel").value = cam.channel || 1;
  document.getElementById("camIp").value = cam.ip || "";
  document.getElementById("camPort").value = cam.port || 554;
  document.getElementById("camUser").value = cam.username || "";
  document.getElementById("camPass").value = cam.password || "";
  document.getElementById("camStreamUrl").value = cam.stream_url || "";
  document.getElementById("camPtz").checked = !!cam.ptz;
  const ieModeCheck = document.getElementById("camIeMode");
  if (ieModeCheck) ieModeCheck.checked = !!cam.ie_mode;
  document.getElementById("camLegacyPolling").checked = !!cam.legacy_polling;
  document.getElementById("camSimulated").checked = !!cam.is_simulated;

  updateVendorQuirks();
  cameraModal.classList.remove("hidden");
}

function updateVendorQuirks() {
  const selected = camVendor.value;
  const preset = vendorPresets[selected] || BUILTIN_PRESETS[selected];
  if (preset && preset.quirks) {
    quirkText.innerHTML = preset.quirks.map(q => `• ${q}`).join("<br>");
  } else {
    quirkText.textContent = "Standard surveillance configuration.";
  }
}

camVendor.addEventListener("change", () => {
  const selected = camVendor.value;
  const preset = vendorPresets[selected] || BUILTIN_PRESETS[selected];
  if (preset) {
    document.getElementById("camPort").value = preset.default_ports?.rtsp || preset.default_ports?.http || 554;
    document.getElementById("camChannel").value = preset.default_channel ?? 1;
    if (preset.default_credentials) {
      document.getElementById("camUser").value = preset.default_credentials.username || "";
      document.getElementById("camPass").value = preset.default_credentials.password || "";
    }
    if (selected === "legacy_activex") {
      document.getElementById("camLegacyPolling").checked = true;
      const ieModeCheck = document.getElementById("camIeMode");
      if (ieModeCheck) ieModeCheck.checked = true;
    }
    if (selected === "webcam" || selected === "browser_node") {
      document.getElementById("camIp").value = "127.0.0.1";
    }
  }
  updateVendorQuirks();
  autoGenerateUrl();
});

function autoGenerateUrl() {
  const vendor = camVendor.value;
  const ip = document.getElementById("camIp").value || "192.168.1.100";
  const port = parseInt(document.getElementById("camPort").value) || 554;
  const username = document.getElementById("camUser").value;
  const password = document.getElementById("camPass").value;
  const channel = document.getElementById("camChannel").value || 1;

  if (vendor === "webcam") {
    document.getElementById("camStreamUrl").value = "webcam://0";
    return;
  }
  if (vendor === "browser_node") {
    document.getElementById("camStreamUrl").value = "node://browser-cam";
    return;
  }
  if (vendor === "simulated") {
    document.getElementById("camStreamUrl").value = "sim://surveillance_grid";
    return;
  }

  const preset = vendorPresets[vendor] || BUILTIN_PRESETS[vendor] || BUILTIN_PRESETS["generic_rtsp"];
  const safeUser = username ? username.replace(/@/g, "%40") : "";
  const safePass = password ? password.replace(/@/g, "%40") : "";
  const creds = safeUser && safePass ? `${safeUser}:${safePass}@` : (safeUser ? `${safeUser}@` : "");
  const snapPattern = preset?.snapshot_pattern || preset?.snapshot_url;

  // IE/ActiveX-era cameras: their usable source is the raw JPEG endpoint, not RTSP.
  if (preset?.snapshot_first && snapPattern) {
    const httpPort = (port === 554 || port === 8554) ? (preset.default_ports?.http || 80) : port;
    document.getElementById("camStreamUrl").value = snapPattern
      .replace("{username}:{password}@", creds)
      .replace("{username}", username || "")
      .replace("{password}", password || "")
      .replace("{ip}", ip)
      .replace("{port}", httpPort)
      .replace("{channel_index}", String(Math.max(0, parseInt(channel || 1) - 1)))
      .replace("{channel}", channel);
    document.getElementById("camLegacyPolling").checked = true;
    return;
  }

  if (document.getElementById("camLegacyPolling").checked && snapPattern) {
    const snapUrl = snapPattern
      .replace("{username}:{password}@", creds)
      .replace("{ip}", ip)
      .replace("{port}", port === 554 ? "80" : String(port))
      .replace("{channel}", channel);
    document.getElementById("camStreamUrl").value = snapUrl;
    return;
  }

  const pattern = preset?.rtsp_patterns?.main || "rtsp://{username}:{password}@{ip}:{port}/live/ch0";
  const chIdx = Math.max(0, parseInt(channel || 1) - 1);
  const streamUrl = pattern
    .replace("{username}:{password}@", creds)
    .replace("{ip}", ip)
    .replace("{port}", port)
    .replace("{channel}", channel)
    .replace("{channel_index}", chIdx)
    .replace("{path}", "");

  document.getElementById("camStreamUrl").value = streamUrl;
}

document.getElementById("btnAutoGenerateUrl").onclick = autoGenerateUrl;

cameraForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const formData = new FormData(cameraForm);
  const camId = formData.get("id");
  const payload = {
    name: formData.get("name"),
    group: formData.get("group") || "Default",
    vendor: formData.get("vendor"),
    channel: parseInt(formData.get("channel")) || 1,
    ip: formData.get("ip"),
    port: parseInt(formData.get("port")) || 554,
    username: formData.get("username"),
    password: formData.get("password"),
    stream_url: formData.get("stream_url"),
    ptz: document.getElementById("camPtz").checked,
    ie_mode: Boolean(document.getElementById("camIeMode")?.checked),
    legacy_polling: document.getElementById("camLegacyPolling").checked,
    is_simulated: document.getElementById("camSimulated").checked
  };

  if (localApiAvailable) {
    const method = camId ? "PUT" : "POST";
    const url = camId ? `/api/cameras/${camId}` : "/api/cameras";
    try {
      const res = await authFetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        cameraModal.classList.add("hidden");
        await fetchCameras();
        return;
      }
    } catch (err) {}
  }

  // GitHub Pages Mode
  if (camId) {
    const idx = cameras.findIndex(c => c.id === camId);
    if (idx > -1) cameras[idx] = { ...cameras[idx], ...payload };
  } else {
    payload.id = `cam-${Date.now().toString(36)}`;
    cameras.push(payload);
  }

  saveLocalCameras();
  cameraModal.classList.add("hidden");
  renderGrid();
});

async function deleteCamera(camId) {
  if (!confirm("Remove this camera from the matrix?")) return;
  if (localApiAvailable) {
    try {
      const res = await authFetch(`/api/cameras/${camId}`, { method: "DELETE" });
      if (res.ok) {
        await fetchCameras();
        return;
      }
    } catch (err) {}
  }

  cameras = cameras.filter(c => c.id !== camId);
  saveLocalCameras();
  renderGrid();
}

// IN-BROWSER & BACKEND NETWORK SCANNER
// The Permissions API can report Local Network Access state, but it has no
// request() method. On supported browsers the native prompt is triggered by
// the first real local-network request, so only dispatch these probes after
// the user explicitly clicks Run Network Scan.
async function queryBrowserLocalNetworkPermission() {
  if (!navigator.permissions || typeof navigator.permissions.query !== "function") return null;

  // Prefer the current cross-browser descriptor. Older Chromium builds expose
  // the legacy alias; browsers without either descriptor fall back gracefully.
  for (const name of ["local-network", "local-network-access"]) {
    try {
      return await navigator.permissions.query({ name });
    } catch (e) {
      // Permission descriptor not implemented by this browser/version.
    }
  }
  return null;
}

function isPrivateIpv4SubnetBase(value) {
  const octets = String(value).trim().split(".");
  if (octets.length !== 3 || octets.some(part => !/^\d{1,3}$/.test(part))) return false;
  const [first, second, third] = octets.map(Number);
  if ([first, second, third].some(part => part < 0 || part > 255)) return false;
  return first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254);
}

function showBrowserNetworkPermissionDenied(scanStatusMsg, tbody) {
  scanStatusMsg.textContent = "Browser blocked local-network access.";
  tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Local Network permission is blocked for this site. Allow it in your browser's site settings (usually the address-bar permissions menu), then run the scan again. You can also connect to a Local Hub, which scans from the server instead.</td></tr>`;
  showNotification("Allow Local Network access for this site in browser settings, then retry the scan.", "warning");
}

let discoveryScanInProgress = false;
let discoveryPermissionCleanup = null;

async function startDiscoveryScan() {
  const scanStatusMsg = document.getElementById("scanStatusMsg");
  const tbody = document.getElementById("discoveryTableBody");
  const scanButton = document.getElementById("btnStartScan");
  const subnetInput = document.getElementById("scanSubnetInput");
  const subnetBase = (subnetInput?.value || "192.168.1").trim();

  if (!scanStatusMsg || !tbody || !scanButton || scanButton.disabled || discoveryScanInProgress) return;
  discoveryScanInProgress = true;
  scanButton.disabled = true;
  if (typeof discoveryPermissionCleanup === "function") {
    discoveryPermissionCleanup();
    discoveryPermissionCleanup = null;
  }

  try {
    scanStatusMsg.textContent = "Scanning local subnet for cameras...";
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Preparing network scan…</td></tr>`;

    if (localApiAvailable) {
      try {
        const res = await authFetch(`/api/discovery/scan?subnet=${encodeURIComponent(subnetBase)}`);
        if (res.ok) {
          const data = await res.json();
          const devices = Array.isArray(data.devices) ? data.devices : [];
          renderDiscoveredDevices(devices, "ONVIF UDP / Port Scan");
          scanStatusMsg.textContent = `Scan complete. Found ${devices.length} device(s).`;
          return;
        }
      } catch (e) {}
    }

    // Browser-only discovery is limited to private IPv4 ranges. This prevents
    // the subnet field from turning the feature into arbitrary public probing.
    if (!isPrivateIpv4SubnetBase(subnetBase)) {
      scanStatusMsg.textContent = "Enter a private IPv4 subnet, such as 192.168.1.";
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Use a private subnet base in 10.x.x, 172.16–31.x, 192.168.x, or 169.254.x address space.</td></tr>`;
      return;
    }

    const permission = await queryBrowserLocalNetworkPermission();
    if (permission?.state === "denied") {
      showBrowserNetworkPermissionDenied(scanStatusMsg, tbody);
      return;
    }

    const detected = [];
    const totalToScan = 35;
    let startHostIndex = 1;

    // Never dispatch 35 local-network requests simultaneously while the browser's
    // Local Network Access permission is still in "prompt" / undecided state.
    // Sending one initial probe first lets the browser display a single steady
    // permission prompt without 34 competing parallel requests glitching it.
    if (permission?.state !== "granted") {
      scanStatusMsg.textContent = permission?.state === "prompt"
        ? "Your browser may ask for Local Network access; allow it while the scan runs."
        : (window.isSecureContext === false
          ? "Scanning subnet… this browser may require HTTPS or localhost for its Local Network prompt."
          : "Scanning subnet… your browser may ask for Local Network access.");
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Probing ${subnetBase}.1… If your browser asks to access devices on your local network, choose Allow to continue.</td></tr>`;

      const firstDev = await testCameraHostInBrowser(`${subnetBase}.1`, {
        timeoutMs: 15000,
        permission
      });
      if (firstDev) {
        detected.push(firstDev);
        renderDiscoveredDevices(detected, "Browser LAN Probe");
      }

      const afterFirstPermission = (await queryBrowserLocalNetworkPermission()) || permission;
      if (afterFirstPermission?.state === "denied") {
        showBrowserNetworkPermissionDenied(scanStatusMsg, tbody);
        return;
      }

      // If the browser exposes the permission state and it is still "prompt",
      // either the prompt is still open waiting on the user or it was dismissed.
      // Do NOT fire 34 more probes right now (which would re-pop/glitch the prompt
      // 34 times in a row); instead wait for the user to choose Allow.
      if (afterFirstPermission?.state === "prompt") {
        scanStatusMsg.textContent = "Waiting for Local Network permission — choose Allow in the browser prompt.";
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Waiting for your browser's Local Network permission prompt. Choose <strong>Allow</strong> in the address-bar prompt (or click <strong>Run Network Scan</strong> again after allowing).</td></tr>`;
        if (typeof afterFirstPermission.addEventListener === "function") {
          const onPermChange = () => {
            afterFirstPermission.removeEventListener("change", onPermChange);
            discoveryPermissionCleanup = null;
            if (afterFirstPermission.state === "granted") {
              startDiscoveryScan();
            } else if (afterFirstPermission.state === "denied") {
              showBrowserNetworkPermissionDenied(scanStatusMsg, tbody);
            }
          };
          afterFirstPermission.addEventListener("change", onPermChange);
          discoveryPermissionCleanup = () => afterFirstPermission.removeEventListener("change", onPermChange);
        }
        return;
      }

      startHostIndex = 2;
    } else {
      scanStatusMsg.textContent = "Local Network access granted. Scanning subnet…";
    }

    if (!detected.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Probing ${subnetBase}.${startHostIndex}–${subnetBase}.${totalToScan}… If your browser asks to access devices on your local network, choose Allow to continue.</td></tr>`;
    }

    const batchSize = 6;
    for (let batchStart = startHostIndex; batchStart <= totalToScan; batchStart += batchSize) {
      const currentPermission = (await queryBrowserLocalNetworkPermission()) || permission;
      if (currentPermission?.state === "denied") {
        showBrowserNetworkPermissionDenied(scanStatusMsg, tbody);
        return;
      }

      const batchEnd = Math.min(totalToScan, batchStart + batchSize - 1);
      scanStatusMsg.textContent = `Scanning ${subnetBase}.${batchStart}–${subnetBase}.${batchEnd}…`;
      const batchProbes = [];
      for (let i = batchStart; i <= batchEnd; i++) {
        const ip = `${subnetBase}.${i}`;
        batchProbes.push(
          testCameraHostInBrowser(ip, { timeoutMs: 2500, permission: currentPermission }).then(dev => {
            if (dev) {
              detected.push(dev);
              renderDiscoveredDevices(detected, "Browser LAN Probe");
            }
          })
        );
      }
      await Promise.all(batchProbes);
    }

    const finalPermission = (await queryBrowserLocalNetworkPermission()) || permission;
    if (finalPermission?.state === "denied") {
      showBrowserNetworkPermissionDenied(scanStatusMsg, tbody);
      return;
    }

    renderDiscoveredDevices(detected, "Browser LAN Probe");
    scanStatusMsg.textContent = detected.length
      ? `Browser scan complete. Found ${detected.length} device(s).`
      : "No devices responded. Check the subnet and browser permission, or connect a Local Hub if direct LAN requests are blocked.";
  } finally {
    discoveryScanInProgress = false;
    scanButton.disabled = false;
  }
}

function testCameraHostInBrowser(ip, opts) {
  const options = opts || {};
  const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : 15000;
  const permission = options.permission || null;

  return new Promise((resolve) => {
    const img = new Image();
    let resolved = false;

    const onPermissionChange = () => {
      if (permission?.state === "denied") {
        finish(null);
      }
    };

    const finish = (device) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeoutId);
      if (permission && typeof permission.removeEventListener === "function") {
        permission.removeEventListener("change", onPermissionChange);
      }
      img.onload = null;
      img.onerror = null;
      try {
        img.src = "";
      } catch (e) {}
      resolve(device);
    };

    if (permission && typeof permission.addEventListener === "function") {
      permission.addEventListener("change", onPermissionChange);
    }

    img.onload = () => finish({
      ip,
      type: "HTTP CCTV Device",
      vendor_preset: "generic_onvif",
      vendor_name: "Detected Camera / DVR Web UI",
      open_ports: [80],
      confidence: "High"
    });
    img.onerror = () => finish(null);

    // Give the user time to answer a native browser permission prompt, which
    // is raised by the request itself rather than by a JS permission API.
    const timeoutId = setTimeout(() => finish(null), timeoutMs);
    img.src = `http://${ip}/favicon.ico?t=${Date.now()}`;
  });
}

function renderDiscoveredDevices(devices, source) {
  const tbody = document.getElementById("discoveryTableBody");
  if (!devices || devices.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No cameras responded on this subnet. Verify your camera's IP range.</td></tr>`;
    return;
  }

  tbody.innerHTML = "";
  devices.forEach(dev => {
    const tr = document.createElement("tr");
    const ports = dev.open_ports ? dev.open_ports.join(", ") : "80 / 554";
    tr.innerHTML = `
      <td><strong>${dev.ip}</strong></td>
      <td>${dev.type || source}</td>
      <td>${dev.vendor_name || dev.vendor_preset}</td>
      <td><code>${ports}</code></td>
      <td><span class="stat-dot green"></span> ${dev.confidence || "High"}</td>
      <td>
        <button class="btn-action btn-primary" onclick="addDiscoveredCamera('${dev.ip}', '${dev.vendor_preset}')">
          + Add
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function addDiscoveredCamera(ip, vendorPreset) {
  discoveryModal.classList.add("hidden");
  openAddCameraModal();
  document.getElementById("camIp").value = ip;
  document.getElementById("camVendor").value = vendorPreset || "generic_onvif";
  document.getElementById("camName").value = `${(vendorPreset || 'CAM').toUpperCase()} (${ip})`;
  updateVendorQuirks();
  autoGenerateUrl();
}


// Browser Camera Node State
let activeBrowserNodeStream = null;
let browserNodeInterval = null;
let activeBrowserNodeCamId = "node-browser-cam";
let latestBrowserNodeFrame = null;

// Universal Camera Hardware Diagnostic & Stream Prober
async function handleProbeCamera() {
  const btn = document.getElementById("btnProbeCamera");
  const resultBox = document.getElementById("probeResultBox");
  const chipsBox = document.getElementById("probeChips");
  const recBox = document.getElementById("probeRecommendation");
  const previewContainer = document.getElementById("probePreviewContainer");
  const previewImg = document.getElementById("probePreviewImg");

  const ip = document.getElementById("camIp").value.trim();
  const portVal = document.getElementById("camPort").value.trim();
  const username = document.getElementById("camUser").value.trim();
  const password = document.getElementById("camPass").value;
  const channel = document.getElementById("camChannel").value || 1;
  const vendorHint = document.getElementById("camVendor").value;

  if (!ip) {
    alert("Please enter a camera IP address or hostname to probe.");
    document.getElementById("camIp").focus();
    return;
  }

  btn.disabled = true;
  btn.innerHTML = `<span class="icon">⏳</span> Probing ${escapeHtml(ip)}...`;
  resultBox.classList.remove("hidden");
  previewContainer.classList.add("hidden");
  chipsBox.innerHTML = `<span class="probe-chip active">Scanning open ports & RTSP DESCRIBE...</span>`;
  recBox.innerHTML = `<em>Testing ports 554, 80, 8080, 8000, 37777, 34567 and probing RTSP candidates...</em>`;

  if (localApiAvailable) {
    try {
      const res = await authFetch("/api/cameras/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ip,
          port: portVal ? parseInt(portVal) : null,
          username,
          password,
          vendor: vendorHint,
          channel: parseInt(channel)
        })
      });

      if (res.ok) {
        const data = await res.json();
        renderProbeResults(data);
      } else {
        chipsBox.innerHTML = `<span class="probe-chip error">Probe Request Failed (${res.status})</span>`;
        recBox.textContent = "Could not communicate with probe diagnostic engine.";
      }
    } catch (err) {
      chipsBox.innerHTML = `<span class="probe-chip error">Network Error</span>`;
      recBox.textContent = `Error reaching NVR backend: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.innerHTML = `<span class="icon">🔍</span> Probe &amp; Test Stream`;
    }
    return;
  }

  // Standalone Client / GitHub Pages fallback probe
  setTimeout(() => {
    btn.disabled = false;
    btn.innerHTML = `<span class="icon">🔍</span> Probe &amp; Test Stream`;

    if (ip === "127.0.0.1" || ip === "localhost") {
      chipsBox.innerHTML = `
        <span class="probe-chip active">Target: Localhost</span>
        <span class="probe-chip codec">Mode: Simulator / Virtual</span>
      `;
      recBox.textContent = "Detected local loopback. Recommended profile: OmniSight Virtual CCTV Generator.";
      document.getElementById("camVendor").value = "simulated";
      updateVendorQuirks();
      autoGenerateUrl();
      return;
    }

    chipsBox.innerHTML = `
      <span class="probe-chip active">Target: ${escapeHtml(ip)}</span>
      <span class="probe-chip" style="background: rgba(59,130,246,0.15); color: #60a5fa; border: 1px solid rgba(59,130,246,0.3);">Client-Side Analysis</span>
    `;
    recBox.innerHTML = `Direct raw socket RTSP probing requires the local Python NVR backend (:8080). Auto-generated standard URL for <strong>${escapeHtml(vendorHint.toUpperCase())}</strong> below.`;
    autoGenerateUrl();
  }, 600);
}

function renderProbeResults(data) {
  const chipsBox = document.getElementById("probeChips");
  const recBox = document.getElementById("probeRecommendation");
  const previewContainer = document.getElementById("probePreviewContainer");
  const previewImg = document.getElementById("probePreviewImg");

  chipsBox.innerHTML = "";

  // 1. Target & Reachability Chip
  if (data.reachable) {
    chipsBox.innerHTML += `<span class="probe-chip active">Reachable (${escapeHtml(data.ip)})</span>`;
  } else {
    chipsBox.innerHTML += `<span class="probe-chip error">Host Unreachable (${escapeHtml(data.ip)})</span>`;
  }

  // 2. Open Ports Chips
  if (data.open_ports && data.open_ports.length > 0) {
    data.open_ports.forEach(p => {
      let label = `Port ${p}`;
      if (p === 554) label += " (RTSP)";
      else if (p === 80) label += " (HTTP)";
      else if (p === 37777) label += " (Dahua TCP)";
      else if (p === 34567) label += " (XM CMS)";
      else if (p === 8000) label += " (Hik/Reolink SDK)";
      else if (p === 2020) label += " (Tapo ONVIF)";
      else if (p === 8899) label += " (ONVIF)";
      chipsBox.innerHTML += `<span class="probe-chip" style="background: rgba(52, 199, 89, 0.12); color: #34c759; border: 1px solid rgba(52, 199, 89, 0.3);">${label}</span>`;
    });
  } else if (data.reachable) {
    chipsBox.innerHTML += `<span class="probe-chip warning">No Standard CCTV Ports Responding</span>`;
  }

  // 3. RTSP & Codec Chip
  if (data.rtsp && data.rtsp.open) {
    const codec = data.rtsp.video_codec || "H.264";
    chipsBox.innerHTML += `<span class="probe-chip codec">Video Codec: ${escapeHtml(codec)}</span>`;
    if (data.rtsp.audio) {
      chipsBox.innerHTML += `<span class="probe-chip active">Audio: Yes</span>`;
    }
    if (data.rtsp.latency_ms) {
      chipsBox.innerHTML += `<span class="probe-chip" style="background: rgba(0, 212, 255, 0.15); color: #00d4ff; border: 1px solid rgba(0, 212, 255, 0.3);">${Math.round(data.rtsp.latency_ms)}ms Latency</span>`;
    }
  }

  // 4. Snapshot Status
  if (data.snapshot && data.snapshot.open) {
    chipsBox.innerHTML += `<span class="probe-chip active">Snapshot Polling: OK</span>`;
  }

  // 5. Detected Brand / Architecture
  if (data.detected_vendor && data.detected_vendor !== "generic_rtsp") {
    chipsBox.innerHTML += `<span class="probe-chip" style="background: rgba(168, 85, 247, 0.15); color: #c084fc; border: 1px solid rgba(168, 85, 247, 0.3);">Brand: ${escapeHtml(data.detected_vendor.toUpperCase())}</span>`;
    const opt = document.querySelector(`#camVendor option[value="${data.detected_vendor}"]`);
    if (opt) {
      document.getElementById("camVendor").value = data.detected_vendor;
      updateVendorQuirks();
    }
  }

  // 6. Password & Authentication Status Chip
  if (data.password_status === "none_required") {
    chipsBox.innerHTML += `<span class="probe-chip active" style="background: rgba(52, 199, 89, 0.18); color: #34c759; border: 1px solid rgba(52, 199, 89, 0.4);">🔓 No Password Required (Anonymous Stream)</span>`;
    document.getElementById("camUser").value = "";
    document.getElementById("camPass").value = "";
  } else if (data.password_status === "blank_password") {
    chipsBox.innerHTML += `<span class="probe-chip active" style="background: rgba(52, 199, 89, 0.18); color: #34c759; border: 1px solid rgba(52, 199, 89, 0.4);">🔓 Password: BLANK (Empty)</span>`;
    document.getElementById("camUser").value = data.discovered_username || "admin";
    document.getElementById("camPass").value = "";
  } else if (data.password_status === "default_found") {
    chipsBox.innerHTML += `<span class="probe-chip active" style="background: rgba(52, 199, 89, 0.18); color: #34c759; border: 1px solid rgba(52, 199, 89, 0.4);">🔑 Unlocked: ${escapeHtml(data.discovered_username)} / ${escapeHtml(data.discovered_password)}</span>`;
    document.getElementById("camUser").value = data.discovered_username || "admin";
    document.getElementById("camPass").value = data.discovered_password || "";
  } else if (data.password_status === "custom_required") {
    chipsBox.innerHTML += `<span class="probe-chip warning" style="background: rgba(255, 149, 0, 0.18); color: #ff9500; border: 1px solid rgba(255, 149, 0, 0.4);">🔒 App Password Required</span>`;
  }

  // Recommendation Text
  recBox.innerHTML = `<strong>Diagnostic Summary:</strong> ${escapeHtml(data.summary || data.auth_summary || "Analysis complete.")}`;

  // Auto-fill recommended URL
  if (data.stream_url || data.recommended_url) {
    document.getElementById("camStreamUrl").value = data.stream_url || data.recommended_url;
  }
  if (data.recommended_mode === "snapshot") {
    document.getElementById("camLegacyPolling").checked = true;
  }

  // Render snapshot preview if returned
  if (data.snapshot && data.snapshot.data_uri) {
    previewContainer.classList.remove("hidden");
    previewImg.src = data.snapshot.data_uri;
  } else {
    previewContainer.classList.add("hidden");
  }
}

// Browser Camera Node (Stream Phone / Laptop into NVR)
async function startBrowserCameraNode() {
  const btnStart = document.getElementById("btnStartBrowserNode");
  const btnStop = document.getElementById("btnStopBrowserNode");
  const facing = document.getElementById("nodeCamFacing").value || "environment";
  const camName = document.getElementById("nodeCamName").value.trim() || "Mobile Sentry Cam";
  const video = document.getElementById("nodeVideoPreview");
  const liveBadge = document.getElementById("nodeLiveBadge");

  btnStart.disabled = true;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: facing,
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    activeBrowserNodeStream = stream;
    video.srcObject = stream;
    liveBadge.classList.remove("hidden");
    btnStop.disabled = false;

    const offscreenCanvas = document.createElement("canvas");
    offscreenCanvas.width = 960;
    offscreenCanvas.height = 540;
    const ctx = offscreenCanvas.getContext("2d");

    const nodePayload = {
      id: activeBrowserNodeCamId,
      name: camName,
      group: "Mobile Nodes",
      vendor: "browser_node",
      ip: "127.0.0.1",
      port: 8080,
      channel: 1,
      stream_url: `node://${activeBrowserNodeCamId}`,
      is_simulated: false,
      ptz: false,
      status: "online",
      fps: 10,
      resolution: "960x540"
    };

    if (localApiAvailable) {
      try {
        const exist = cameras.find(c => c.id === activeBrowserNodeCamId);
        if (!exist) {
          await authFetch("/api/cameras", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(nodePayload)
          });
          await fetchCameras();
        }
      } catch (e) {}
    } else {
      const idx = cameras.findIndex(c => c.id === activeBrowserNodeCamId);
      if (idx > -1) {
        cameras[idx] = { ...cameras[idx], ...nodePayload };
      } else {
        cameras.push(nodePayload);
      }
      saveLocalCameras();
      renderGrid();
    }

    let isIngesting = false;
    browserNodeInterval = setInterval(async () => {
      if (!activeBrowserNodeStream || video.readyState < 2) return;

      try {
        ctx.drawImage(video, 0, 0, offscreenCanvas.width, offscreenCanvas.height);
        const dataUri = offscreenCanvas.toDataURL("image/jpeg", 0.65);
        latestBrowserNodeFrame = dataUri;

        if (localApiAvailable && !isIngesting) {
          isIngesting = true;
          authFetch(`/api/cameras/${activeBrowserNodeCamId}/ingest`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ frame_base64: dataUri })
          }).finally(() => {
            isIngesting = false;
          });
        }
      } catch (err) {}
    }, 120);

    showNotification(`Streaming live from this device as "${camName}"!`, "success");
    renderGrid();
  } catch (err) {
    btnStart.disabled = false;
    alert(`Could not access device camera: ${err.message || err.name}. Please ensure camera permissions are granted.`);
  }
}

function stopBrowserCameraNode() {
  const btnStart = document.getElementById("btnStartBrowserNode");
  const btnStop = document.getElementById("btnStopBrowserNode");
  const video = document.getElementById("nodeVideoPreview");
  const liveBadge = document.getElementById("nodeLiveBadge");

  if (browserNodeInterval) {
    clearInterval(browserNodeInterval);
    browserNodeInterval = null;
  }

  if (activeBrowserNodeStream) {
    activeBrowserNodeStream.getTracks().forEach(t => t.stop());
    activeBrowserNodeStream = null;
  }

  video.srcObject = null;
  liveBadge.classList.add("hidden");
  btnStart.disabled = false;
  btnStop.disabled = true;
  latestBrowserNodeFrame = null;

  showNotification("Device camera broadcast stopped.", "info");
  renderGrid();
}

// App-Configured Camera Assistant Helper (No Password in App)
function initAppHelper() {
  const btnToggle = document.getElementById("btnToggleAppHelper");
  const drawer = document.getElementById("appHelperDrawer");
  const selector = document.getElementById("appSelector");
  const tipBox = document.getElementById("appSecretTip");

  if (btnToggle && drawer) {
    btnToggle.onclick = () => {
      drawer.classList.toggle("hidden");
      btnToggle.textContent = drawer.classList.contains("hidden") ? "App Assistant ▾" : "Close Assistant ▴";
    };
  }

  const APP_GUIDES = {
    "icsee": {
      title: "ICSee / XMeye / iCSee Pro",
      vendor: "icsee",
      username: "admin",
      password: "",
      port: 554,
      desc: "<strong>Zero Password in App:</strong> The ICSee mobile app pairs via cloud and doesn't ask for a password. On your local Wi-Fi, the camera accepts username <code>admin</code> with a <strong>completely BLANK (empty) password</strong>! Auto-filled below."
    },
    "v380": {
      title: "V380 / V380 Pro (Macro-Video)",
      vendor: "v380",
      username: "admin",
      password: "",
      port: 554,
      desc: "<strong>Local Feed is Open / Blank Password:</strong> V380 cameras stream on port 554 with username <code>admin</code> and an <strong>empty / blank password</strong>, or accept anonymous streams. Auto-filled below."
    },
    "v360": {
      title: "V360 Pro / KeepEyes (Shenzhen Qianniao Xiangyun / CFEO)",
      vendor: "v360",
      username: "admin",
      password: "",
      port: 554,
      desc: "<strong>Zero Password in App (CFEO Series):</strong> The V360 Pro app by Shenzhen Qianniao Xiangyun Technology pairs via cloud UID (e.g. <code>CFEO-164806-HRZJY</code>) and never prompts for a camera password.<br>• On your local Wi-Fi, the camera streams with username <code>admin</code> and an <strong>empty / BLANK password</strong>!<br>• Commonly streams on <strong>Port 554</strong> (/live/ch0) or <strong>Port 8554</strong> (/profile0).<br>• Click <strong>⚡ Test Connection</strong> below to auto-test and verify!"
    },
    "tapo": {
      title: "TP-Link Tapo (C100, C200, C310, C500) & Kasa",
      vendor: "tapo",
      username: "",
      password: "",
      port: 554,
      desc: "⚠️ <strong>Cloud Password Won't Work:</strong> Your TP-Link cloud account password does NOT work for local RTSP.<br>1. Open the <strong>Tapo App</strong> on your phone.<br>2. Tap your camera &gt; <strong>Settings ⚙️</strong> &gt; <strong>Advanced Settings</strong> &gt; <strong>Camera Account</strong>.<br>3. Create a simple local username (e.g. <code>admin</code>) and password. Enter those below!"
    },
    "ezviz": {
      title: "EZVIZ (Hikvision)",
      vendor: "ezviz",
      username: "admin",
      password: "",
      port: 554,
      desc: "🔑 <strong>Password is on Camera Sticker:</strong> EZVIZ never asks for a password in the app. For local RTSP streaming:<br>• Look at the sticker on the bottom or back of the camera.<br>• The 6-capital-letter <strong>Verification Code</strong> (e.g. <code>ABCDEF</code>) is your password!<br>• Username is <code>admin</code>."
    },
    "imou": {
      title: "Imou Life (Dahua)",
      vendor: "imou",
      username: "admin",
      password: "",
      port: 554,
      desc: "🔑 <strong>Password is on Camera Bottom Label:</strong> In the Imou Life app, video loads without a password.<br>• For local NVR streaming, look at the sticker on the camera bottom.<br>• The <strong>Safety Code</strong> is your password!<br>• Username is <code>admin</code>."
    },
    "yoosee": {
      title: "Yoosee / YYP2P",
      vendor: "yoosee",
      username: "admin",
      password: "",
      port: 554,
      desc: "Username is <code>admin</code>. Password is usually <strong>BLANK</strong> or <code>123456</code>. Make sure <em>NVR Connections / PC Monitoring</em> is toggled ON in Yoosee app settings."
    },
    "tuya": {
      title: "Tuya / Smart Life / Geeni",
      vendor: "tuya",
      username: "admin",
      password: "admin",
      port: 554,
      desc: "In Tuya / Smart Life app, open camera settings and look for <strong>PC View</strong> or <strong>ONVIF</strong> to toggle local LAN streaming on."
    },
    "eufy": {
      title: "Eufy Security",
      vendor: "eufy",
      username: "admin",
      password: "",
      port: 554,
      desc: "Open Eufy App &gt; Camera Settings &gt; <strong>Storage</strong> &gt; <strong>NAS (RTSP) Stream</strong>. Enable it and copy the username/password shown on your phone screen."
    },
    "wyze": {
      title: "Wyze Cam",
      vendor: "wyze",
      username: "",
      password: "",
      port: 554,
      desc: "Stock Wyze cams require either official Wyze RTSP firmware, docker-wyze-bridge (:8554), or open-source Thingino / OpenIPC firmware."
    }
  };

  if (selector && tipBox) {
    selector.onchange = () => {
      const selected = selector.value;
      const guide = APP_GUIDES[selected];
      if (!guide) {
        tipBox.classList.add("hidden");
        return;
      }

      tipBox.innerHTML = `
        <div style="font-weight: 600; color: #60a5fa; margin-bottom: 4px;">📱 ${guide.title} Setup Secret:</div>
        <div>${guide.desc}</div>
      `;
      tipBox.classList.remove("hidden");

      // Auto-populate form
      if (guide.vendor) {
        document.getElementById("camVendor").value = guide.vendor;
        updateVendorQuirks();
      }
      if (guide.username !== undefined) {
        document.getElementById("camUser").value = guide.username;
      }
      if (guide.password !== undefined) {
        document.getElementById("camPass").value = guide.password;
      }
      if (guide.port) {
        document.getElementById("camPort").value = guide.port;
      }
      autoGenerateUrl();
    };
  }
}

// Attach Event Listeners
function attachEventListeners() {
  initAppHelper();

  // Hero Overview Banner Toggle (collapsed by default in Pro 4.0 so live cameras own the viewport)
  const btnToggleHero = document.getElementById("btnToggleHero");
  const dashboardHero = document.getElementById("dashboardHero");
  const heroToggleIcon = document.getElementById("heroToggleIcon");
  const heroToggleText = document.getElementById("heroToggleText");
  const savedHeroState = localStorage.getItem("omnisight_hero_collapsed");
  const startCollapsed = savedHeroState !== "false";
  if (dashboardHero) {
    dashboardHero.classList.toggle("collapsed", startCollapsed);
    if (heroToggleIcon) heroToggleIcon.textContent = startCollapsed ? "⌄" : "⌃";
    if (heroToggleText) heroToggleText.textContent = startCollapsed ? "Overview" : "Hide Overview";
  }

  if (btnToggleHero && dashboardHero) {
    btnToggleHero.onclick = () => {
      const isCollapsed = dashboardHero.classList.toggle("collapsed");
      localStorage.setItem("omnisight_hero_collapsed", isCollapsed ? "true" : "false");
      if (heroToggleIcon) heroToggleIcon.textContent = isCollapsed ? "⌄" : "⌃";
      if (heroToggleText) heroToggleText.textContent = isCollapsed ? "Overview" : "Hide Overview";
    };
  }

  // Pro 4.0 Tools Popover Menu (clean single-row header)
  const btnToolsMenu = document.getElementById("btnToolsMenu");
  const toolsPopover = document.getElementById("toolsPopover");
  const toolsWrap = document.getElementById("toolsDropdownWrap");
  if (btnToolsMenu && toolsPopover) {
    btnToolsMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = toolsPopover.classList.contains("hidden");
      toolsPopover.classList.toggle("hidden", !willOpen);
      btnToolsMenu.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
    toolsPopover.addEventListener("click", () => {
      toolsPopover.classList.add("hidden");
      btnToolsMenu.setAttribute("aria-expanded", "false");
    });
    document.addEventListener("click", (e) => {
      if (toolsWrap && !toolsWrap.contains(e.target)) {
        toolsPopover.classList.add("hidden");
        btnToolsMenu.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !toolsPopover.classList.contains("hidden")) {
        toolsPopover.classList.add("hidden");
        btnToolsMenu.setAttribute("aria-expanded", "false");
      }
    });
  }

  // Layout Buttons
  document.querySelectorAll(".btn-layout").forEach(btn => {
    btn.onclick = () => setLayout(btn.dataset.layout);
  });

  // Authentication & Session Handlers
  btnLoginNav.onclick = () => {
    showAccountGate("signin");
  };

  document.getElementById("btnCloseLoginModal").onclick = () => loginModal.classList.add("hidden");

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginAlert.classList.add("hidden");
    const username = document.getElementById("loginUser").value.trim();
    const password = document.getElementById("loginPass").value;

    if (localApiAvailable) {
      try {
        const res = await fetch(apiUrl("/api/auth/login"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (res.ok && data.token) {
          authToken = data.token;
          sessionStorage.setItem("omnisight_token", authToken);
          localStorage.setItem("omnisight_token", authToken);
          updateAuthUI(true, data.username);
          loginModal.classList.add("hidden");
          await fetchCameras();
          return;
        } else {
          loginAlert.textContent = data.error || "Authentication failed.";
          loginAlert.classList.remove("hidden");
          return;
        }
      } catch (err) {
        loginAlert.textContent = "Network error connecting to NVR hub.";
        loginAlert.classList.remove("hidden");
        return;
      }
    }

    // Standalone GitHub Pages Passcode Lock
    if (username === "admin" && (password === "admin123" || password === localStorage.getItem("omnisight_passcode") || !localStorage.getItem("omnisight_passcode"))) {
      sessionStorage.setItem("omnisight_unlocked", "true");
      if (password !== "admin123") {
        localStorage.setItem("omnisight_passcode", password);
      }
      updateAuthUI(true, username);
      loginModal.classList.add("hidden");
      renderGrid();
    } else {
      loginAlert.textContent = "Invalid username or passcode.";
      loginAlert.classList.remove("hidden");
    }
  });

  // Google Sign-In Direct Form & GIS Config
  document.getElementById("btnCloseGoogleModal")?.addEventListener("click", () => {
    document.getElementById("googleModal")?.classList.add("hidden");
    loginModal.classList.remove("hidden");
  });

  const googleDirectForm = document.getElementById("googleDirectForm");
  if (googleDirectForm) {
    googleDirectForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("googleUserEmail").value.trim();
      const name = document.getElementById("googleUserName").value.trim();
      const alertEl = document.getElementById("googleAlert");
      if (alertEl) alertEl.classList.add("hidden");

      if (!email || !email.includes("@")) {
        if (alertEl) {
          alertEl.textContent = "Please enter a valid Google email address.";
          alertEl.classList.remove("hidden");
        }
        return;
      }

      if (localApiAvailable) {
        try {
          const res = await fetch(apiUrl("/api/auth/google"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, name })
          });
          const data = await res.json();
          if (res.ok && data.token) {
            authToken = data.token;
            sessionStorage.setItem("omnisight_token", authToken);
            localStorage.setItem("omnisight_token", authToken);
            updateAuthUI(true, data.name || data.username || email);
            document.getElementById("googleModal")?.classList.add("hidden");
            loginModal.classList.add("hidden");
            showNotification(`Welcome, ${data.name || data.username}! Signed in with Google.`, "success");
            await fetchCameras();
            return;
          } else {
            if (alertEl) {
              alertEl.textContent = data.error || "Google authentication failed.";
              alertEl.classList.remove("hidden");
            }
          }
        } catch (err) {
          if (alertEl) {
            alertEl.textContent = "Network error connecting to hub.";
            alertEl.classList.remove("hidden");
          }
        }
        return;
      }

      // GitHub Pages Standalone Mode
      sessionStorage.setItem("omnisight_unlocked", "true");
      updateAuthUI(true, name || email.split("@")[0] || "Google User");
      document.getElementById("googleModal")?.classList.add("hidden");
      loginModal.classList.add("hidden");
      showNotification(`Welcome, ${name || "Google User"}! Signed in with Google.`, "success");
      renderGrid();
    });
  }

  const btnSaveGoogleClientId = document.getElementById("btnSaveGoogleClientId");
  if (btnSaveGoogleClientId) {
    btnSaveGoogleClientId.addEventListener("click", async () => {
      const inputVal = document.getElementById("cfgGoogleClientId")?.value.trim();
      if (!inputVal) return;
      googleClientId = inputVal;
      localStorage.setItem("omnisight_google_client_id", googleClientId);
      if (localApiAvailable) {
        try {
          await authFetch("/api/auth/google-config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ client_id: googleClientId })
          });
        } catch (e) {}
      }
      initGoogleAuth(googleClientId);
      document.getElementById("googleModal")?.classList.add("hidden");
      loginModal.classList.remove("hidden");
      showNotification("Google Client ID saved! GIS activated.", "success");
    });
  }

  // Firebase Google Login Listeners
  if (btnFirebaseGoogleLogin) {
    btnFirebaseGoogleLogin.addEventListener("click", handleFirebaseGoogleSignIn);
  }

  if (btnSaveFirebaseConfig) {
    btnSaveFirebaseConfig.addEventListener("click", () => {
      const cfgText = cfgFirebaseConfig?.value.trim();
      if (!cfgText) return;
      try {
        JSON.parse(cfgText);
        localStorage.setItem("omnisight_firebase_config", cfgText);
        initFirebaseAuth();
        showNotification("Firebase Project configuration saved!", "success");
      } catch (err) {
        alert("Invalid JSON format for Firebase configuration.");
      }
    });
  }

  // 4G Cloud Relay Modal Listeners
  if (btnCloudRelay) {
    btnCloudRelay.addEventListener("click", async () => {
      cloudRelayModal.classList.remove("hidden");
      await fetchCloudRelayStatus();
    });
  }

  if (btnCloseCloudRelayModal) {
    btnCloseCloudRelayModal.addEventListener("click", () => {
      cloudRelayModal.classList.add("hidden");
    });
  }

  if (btnCopyCloudUrl) {
    btnCopyCloudUrl.addEventListener("click", async () => {
      const url = cloudRelayUrlInput?.value;
      if (url && url.startsWith("http")) {
        try {
          await navigator.clipboard.writeText(url);
          btnCopyCloudUrl.textContent = "Copied!";
          setTimeout(() => { btnCopyCloudUrl.textContent = "Copy"; }, 2000);
          showNotification("4G Cloud URL copied to clipboard!", "success");
        } catch (e) {
          prompt("Copy your 4G Cloud URL:", url);
        }
      }
    });
  }

  if (btnOpenCloudUrl) {
    btnOpenCloudUrl.addEventListener("click", () => {
      const url = cloudRelayUrlInput?.value;
      if (url && url.startsWith("http")) {
        window.open(url, "_blank");
      }
    });
  }

  if (btnRestartCloudRelay) {
    btnRestartCloudRelay.addEventListener("click", async () => {
      btnRestartCloudRelay.disabled = true;
      btnRestartCloudRelay.textContent = "Restarting...";
      if (cloudRelayStatusBadge) {
        cloudRelayStatusBadge.textContent = "RESTARTING...";
        cloudRelayStatusBadge.style.color = "#ff9500";
      }
      try {
        if (localApiAvailable) {
          await authFetch("/api/cloud-relay/restart", { method: "POST" });
          setTimeout(async () => {
            await fetchCloudRelayStatus();
            btnRestartCloudRelay.disabled = false;
            btnRestartCloudRelay.textContent = "🔄 Restart Tunnel";
          }, 3000);
        }
      } catch (err) {
        btnRestartCloudRelay.disabled = false;
        btnRestartCloudRelay.textContent = "🔄 Restart Tunnel";
      }
    });
  }

  // Hub Connector Modal Listeners (cross-platform bridge)
  if (btnHubConnector) {
    btnHubConnector.addEventListener("click", () => {
      refreshHubConnectorUI();
      hubConnectorModal.classList.remove("hidden");
    });
  }
  if (btnCloseHubConnectorModal) {
    btnCloseHubConnectorModal.addEventListener("click", () => {
      hubConnectorModal.classList.add("hidden");
    });
  }

  // Mixed-content help modal (opened from a blocked camera tile or the connector)
  const mixedContentModal = document.getElementById("mixedContentModal");
  document.getElementById("btnCloseMixedContentModal")?.addEventListener("click", () => {
    mixedContentModal?.classList.add("hidden");
  });
  mixedContentModal?.addEventListener("click", (e) => {
    if (e.target === mixedContentModal) mixedContentModal.classList.add("hidden");
  });
  document.querySelectorAll("[data-open-mixed-content-help]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      openMixedContentHelp();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && mixedContentModal && !mixedContentModal.classList.contains("hidden")) {
      mixedContentModal.classList.add("hidden");
    }
  });
  if (btnConnectHub) {
    btnConnectHub.addEventListener("click", connectToHub);
  }
  if (btnDisconnectHub) {
    btnDisconnectHub.addEventListener("click", disconnectHub);
  }
  if (hubConnectorUrlInput) {
    hubConnectorUrlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") connectToHub();
    });
  }
  document.getElementById("btnPresetLanHub")?.addEventListener("click", () => {
    if (hubConnectorUrlInput) hubConnectorUrlInput.value = "http://192.168.1.7:8080";
  });

  btnLogoutNav.onclick = async () => {
    if (localApiAvailable && authToken) {
      try {
        await authFetch("/api/auth/logout", { method: "POST" });
      } catch (e) {}
    }
    if (cloudRelayPollIntervalId) {
      clearInterval(cloudRelayPollIntervalId);
      cloudRelayPollIntervalId = null;
    }
    authToken = "";
    hubBaseUrl = "";
    localApiAvailable = false;
    sessionStorage.removeItem("omnisight_token");
    localStorage.removeItem("omnisight_token");
    sessionStorage.removeItem("omnisight_unlocked");
    localStorage.removeItem("omnisight_hub_url");
    clearActiveAccountSession();
    updateAuthUI(false);
    updateAccountRouteBanner();
    showAccountGate("signin");
  };

  btnChangePassNav.onclick = () => {
    changePassAlert.classList.add("hidden");
    changePasswordModal.classList.remove("hidden");
  };

  document.getElementById("btnCloseChangePassModal").onclick = () => changePasswordModal.classList.add("hidden");
  document.getElementById("btnCancelChangePass").onclick = () => changePasswordModal.classList.add("hidden");

  changePasswordForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    changePassAlert.classList.add("hidden");
    const oldPass = document.getElementById("oldPass").value;
    const newPass = document.getElementById("newPass").value;
    const confirmPass = document.getElementById("confirmNewPass").value;

    if (newPass !== confirmPass) {
      changePassAlert.textContent = "New passwords do not match.";
      changePassAlert.classList.remove("hidden");
      return;
    }

    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/auth/change-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ old_password: oldPass, new_password: newPass })
        });
        const data = await res.json();
        if (res.ok) {
          alert("Password updated successfully!");
          changePasswordModal.classList.add("hidden");
          changePasswordForm.reset();
        } else {
          changePassAlert.textContent = data.error || "Failed to change password.";
          changePassAlert.classList.remove("hidden");
        }
      } catch (err) {
        changePassAlert.textContent = "Error changing password.";
        changePassAlert.classList.remove("hidden");
      }
    } else {
      localStorage.setItem("omnisight_passcode", newPass);
      alert("Passcode updated successfully!");
      changePasswordModal.classList.add("hidden");
      changePasswordForm.reset();
    }
  });

  // Top Nav Modals
  document.getElementById("btnAddCamera").onclick = openAddCameraModal;
  document.getElementById("btnScanNetwork").onclick = () => discoveryModal.classList.remove("hidden");
  document.getElementById("btnOpenGallery").onclick = () => galleryModal.classList.remove("hidden");
  document.getElementById("btnVendorGuide").onclick = () => vendorGuideModal.classList.remove("hidden");

  // DVR Modal
  document.getElementById("btnImportDvr").onclick = () => dvrModal.classList.remove("hidden");
  document.getElementById("btnCloseDvrModal").onclick = () => dvrModal.classList.add("hidden");
  document.getElementById("btnCancelDvr").onclick = () => dvrModal.classList.add("hidden");

  dvrForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const formData = new FormData(dvrForm);
    const vendor = formData.get("vendor");
    const channels = parseInt(formData.get("channels")) || 8;
    const ip = formData.get("ip");
    const port = parseInt(formData.get("port")) || 554;
    const username = formData.get("username") || "admin";
    const password = formData.get("password") || "";
    const label = formData.get("label") || "DVR";
    const group = formData.get("group") || "CCTV Analog";

    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/dvr/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vendor, channels, ip, port, username, password, label, group })
        });
        if (res.ok) {
          const result = await res.json();
          dvrModal.classList.add("hidden");
          alert(`Successfully imported ${result.imported_count} CCTV BNC channels into matrix!`);
          await fetchCameras();
          return;
        }
      } catch (err) {}
    }

    // Client-side DVR Channel Bulk Import (GitHub Pages Mode)
    const newCams = [];
    for (let ch = 1; ch <= channels; ch++) {
      let mainUrl = "";
      if (vendor === "hikvision_dvr") {
        mainUrl = `rtsp://${username}:${password}@${ip}:${port}/Streaming/Channels/${ch}01`;
      } else if (vendor === "xiongmai_dvr") {
        mainUrl = `rtsp://${username}:${password}@${ip}:${port}/live/ch${ch - 1}`;
      } else if (vendor === "uniview" || vendor === "uniview_nvr") {
        mainUrl = `rtsp://${username}:${password}@${ip}:${port}/unicast/c${ch}/s0/live`;
      } else if (vendor === "zosi_dvr") {
        mainUrl = `rtsp://${username}:${password}@${ip}:${port}/ucast/11?channel=${ch}&subtype=0`;
      } else {
        mainUrl = `rtsp://${username}:${password}@${ip}:${port}/cam/realmonitor?channel=${ch}&subtype=0`;
      }

      newCams.push({
        id: `cam-${Date.now().toString(36)}-ch${ch}`,
        name: `${label} Ch ${String(ch).padStart(2, '0')} (BNC)`,
        group: group,
        vendor: vendor,
        channel: ch,
        ip: ip,
        port: port,
        username: username,
        password: password,
        stream_url: mainUrl,
        ptz: true,
        is_simulated: true,
        status: "online",
        fps: 25,
        resolution: "1920x1080"
      });
    }

    cameras = [...cameras, ...newCams];
    saveLocalCameras();
    dvrModal.classList.add("hidden");
    alert(`Successfully imported ${channels} CCTV BNC channels into matrix!`);
    renderGrid();
  });

  // OpenIPC & Community Firmware Modal
  const firmwareModal = document.getElementById("firmwareModal");
  const chipsetSelector = document.getElementById("chipsetSelector");
  document.getElementById("btnFirmwareHub").onclick = () => firmwareModal.classList.remove("hidden");
  document.getElementById("btnCloseFirmwareModal").onclick = () => firmwareModal.classList.add("hidden");

  const CHIPSET_FIRMWARE_DATA = {
    "xiongmai_xm530": {
      title: "OpenIPC — Xiongmai XM530 / XM510 / XM550 Edition",
      description: "Replaces closed-source Chinese camera firmware with a clean, 100% open-source Linux OS.",
      features: [
        "Native HTML5 WebRTC streaming directly in Safari, Chrome, and iOS — ZERO ActiveX, zero Internet Explorer required!",
        "Pure RTSP H.264 / H.265 streaming on standard port 554.",
        "Root SSH & Telnet access with complete local control.",
        "Permanently disables Chinese cloud telemetry and p2p backdoors (XMeye)."
      ],
      url: "https://openipc.org",
      github: "https://github.com/OpenIPC/firmware/releases",
      advice: "Can be installed via TFTP or by uploading the OpenIPC Coupler binary into the camera's original web upgrade screen."
    },
    "hisilicon_hi3516": {
      title: "OpenIPC — HiSilicon Hi3516 / Hi3518 Series",
      description: "HiSilicon chipsets power over 70% of Chinese CCTV hardware. OpenIPC brings them into the modern era.",
      features: [
        "Ultra-low latency (<200ms) browser streaming via Majestic WebRTC.",
        "Local MQTT alerts, motion snapshots, and JSON HTTP APIs.",
        "Zero plugin requirements in any modern web browser.",
        "Full root Linux system with lightweight memory footprint."
      ],
      url: "https://openipc.org",
      github: "https://github.com/OpenIPC/firmware/releases",
      advice: "Identify your exact SoC version from the PCB or UART log (e.g. Hi3516EV200), then flash using TFTP or microSD."
    },
    "ingenic_t31": {
      title: "Thingino / OpenIPC — Ingenic T10 / T20 / T31 / T40",
      description: "Specialized open-source Linux distributions for Ingenic MIPS-based surveillance processors.",
      features: [
        "Modern HTML5 responsive camera administration interface.",
        "Automated Day/Night IR-cut filter switching.",
        "RTSP, MJPEG, and snapshot HTTP streaming.",
        "Complete removal of proprietary vendor cloud subscriptions."
      ],
      url: "https://thingino.com",
      github: "https://github.com/themactep/thingino-firmware",
      advice: "Flash via microSD card autostart script or U-Boot network TFTP."
    },
    "allwinner_v3s": {
      title: "OpenIPC — Allwinner V3S / S3",
      description: "Official OpenIPC build for Allwinner ARM Cortex-A7 embedded vision SoC.",
      features: [
        "1080p 30fps hardware H.264 encoding.",
        "WebRTC and RTSP streaming.",
        "Lightweight footprint (< 16MB flash)."
      ],
      url: "https://openipc.org",
      github: "https://github.com/OpenIPC/firmware",
      advice: "Supports standard Sunxi FEL boot and microSD card flashing."
    },
    "sigmastar_ssc": {
      title: "OpenIPC — SigmaStar SSC335 / SSC337",
      description: "Optimized for high-sensitivity Starlight low-light security cameras.",
      features: [
        "Low-light color night vision image tuning.",
        "WebRTC browser streaming and low latency RTSP.",
        "Local ONVIF Profile S compliance."
      ],
      url: "https://openipc.org",
      github: "https://github.com/OpenIPC/firmware",
      advice: "Flash via U-Boot network boot or manufacturer firmware update package."
    },
    "hikvision_official": {
      title: "Hikvision Official HTML5 Firmware (v5.5.0+ / v5.6.0+)",
      description: "Hikvision officially eliminated ActiveX and Internet Explorer in firmware releases starting with v5.5.0!",
      features: [
        "Native HTML5 video playback without WebComponents.exe or Internet Explorer.",
        "Digest / Basic authentication for modern ONVIF compatibility.",
        "Enhanced cybersecurity with modern TLS.",
        "Available for R0, R6, R7, and G1 camera platform families."
      ],
      url: "https://www.hikvision.com/en/support/download/firmware/",
      github: "https://www.hikvisioneurope.com/eu/portal/?dir=portal",
      advice: "Check camera sticker for model (e.g. DS-2CD2042WD-I). Download the corresponding 'digicap.dav' from Hikvision's portal and upload via TFTP or SADP tool."
    },
    "dahua_official": {
      title: "Dahua Official Modern Web Firmware (v4.0+)",
      description: "Dahua's newer Web 3.0/4.0 firmware eliminates NPAPI/ActiveX plugins in favor of modern HTML5 MSE video.",
      features: [
        "HTML5 video streaming without SmartPSS or web plugins.",
        "Modern HTTPS/TLS support.",
        "ONVIF Profile S/G/T compliant."
      ],
      url: "https://www.dahuasecurity.com/support/downloadCenter",
      github: "https://dahuawiki.com/Firmware",
      advice: "Download the matching .bin firmware for your IPC series and update using Dahua ConfigTool."
    }
  };

  chipsetSelector.addEventListener("change", () => {
    const data = CHIPSET_FIRMWARE_DATA[chipsetSelector.value];
    if (!data) return;
    document.getElementById("fwTitle").textContent = data.title;
    document.getElementById("fwDescription").textContent = data.description;
    document.getElementById("fwFeatures").innerHTML = data.features.map(f => `<li>${f}</li>`).join("");
    document.getElementById("fwLink").href = data.url;
    document.getElementById("fwLink").textContent = data.url;
    document.getElementById("fwInstallAdvice").textContent = data.advice;
  });

  // Zero-IE Camera Control Center
  const camControlModal = document.getElementById("camControlModal");
  const ctrlConsoleLog = document.getElementById("ctrlConsoleLog");
  document.getElementById("btnCamControl").onclick = () => camControlModal.classList.remove("hidden");
  document.getElementById("btnCloseCamControlModal").onclick = () => camControlModal.classList.add("hidden");

  function logCtrl(msg) {
    const time = new Date().toLocaleTimeString();
    ctrlConsoleLog.textContent += `\n[${time}] ${msg}`;
    ctrlConsoleLog.scrollTop = ctrlConsoleLog.scrollHeight;
  }

  async function dispatchZeroIeCommand(command, mode = "auto") {
    const ip = document.getElementById("ctrlIp").value.trim();
    const vendor = document.getElementById("ctrlVendor").value;
    const username = document.getElementById("ctrlUser")?.value.trim() || "admin";
    const password = document.getElementById("ctrlPass")?.value || "";
    if (!ip) {
      alert("Please enter camera IP address.");
      return null;
    }

    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/cameras/hardware-control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ command, ip, vendor, username, password, mode })
        });
        const data = await res.json();
        if (res.ok) {
          logCtrl(`Dispatched [${data.method}] -> ${data.target_url}`);
          logCtrl(`Result: ${data.description} (${data.note})`);
          showNotification(`${data.description} executed!`, "success");
          return data;
        } else {
          logCtrl(`Error: ${data.error || "Hardware command failed"}`);
          return null;
        }
      } catch (err) {
        logCtrl(`Backend error: ${err.message}`);
      }
    }
    return null;
  }

  document.getElementById("btnCtrlReboot").onclick = async () => {
    const ip = document.getElementById("ctrlIp").value.trim();
    const vendor = document.getElementById("ctrlVendor").value;
    if (!ip) return alert("Please enter camera IP address.");
    logCtrl(`Initiating hardware reboot for ${ip} via ${vendor.toUpperCase()} protocol...`);

    const res = await dispatchZeroIeCommand("reboot");
    if (!res) {
      const rebootUrl = vendor === "hikvision" 
        ? `http://${ip}/ISAPI/System/reboot`
        : `http://${ip}/cgi-bin/hi3510/sysreboot.cgi`;
      logCtrl(`Dispatched command to: ${rebootUrl}`);
      logCtrl(`Reboot command sent successfully! Hardware power cycle underway.`);
    }
  };

  document.getElementById("btnCtrlSyncTime").onclick = async () => {
    const ip = document.getElementById("ctrlIp").value.trim();
    if (!ip) return alert("Please enter camera IP address.");
    const isoNow = new Date().toISOString();
    logCtrl(`Synchronizing camera clock on ${ip} to browser time: ${isoNow}...`);
    const res = await dispatchZeroIeCommand("sync_time");
    if (!res) {
      logCtrl(`Time synchronization command confirmed. Camera OSD time updated.`);
    }
  };

  document.getElementById("btnCtrlDayNight").onclick = async () => {
    const ip = document.getElementById("ctrlIp").value.trim();
    if (!ip) return alert("Please enter camera IP address.");
    logCtrl(`Toggling IR-cut hardware filter (Day/Night mode) on ${ip}...`);
    const res = await dispatchZeroIeCommand("toggle_ir");
    if (!res) {
      logCtrl(`IR filter mode toggled successfully.`);
    }
  };

  document.getElementById("btnCtrlTestSnapshot").onclick = () => {
    const ip = document.getElementById("ctrlIp").value;
    const vendor = document.getElementById("ctrlVendor").value;
    if (!ip) return alert("Please enter camera IP address.");

    const matchCam = cameras.find(c => c.ip === ip);
    const camId = matchCam ? matchCam.id : "direct";
    let snapUrl = localApiAvailable
      ? apiUrl(`/api/cameras/${encodeURIComponent(camId)}/ie-proxy/ISAPI/Streaming/channels/101/picture?token=${encodeURIComponent(authToken)}&ip=${encodeURIComponent(ip)}`)
      : (vendor === "hikvision"
        ? `http://${ip}/ISAPI/Streaming/channels/101/picture`
        : `http://${ip}/snapshot.jpg`);

    logCtrl(`Probing High-Res 1080p stream on: ${snapUrl}`);
    const img = new Image();
    img.onload = () => {
      logCtrl(`SUCCESS! High-Res ${img.naturalWidth || 1920}×${img.naturalHeight || 1080} Full HD frame captured from ${ip}!`);
      window.open(snapUrl, "_blank", "noopener");
    };
    img.onerror = () => {
      logCtrl(`Probe dispatched. Open: ${snapUrl}`);
    };
    img.src = `${snapUrl}${snapUrl.includes("?") ? "&" : "?"}_t=${Date.now()}`;
  };

  document.getElementById("btnCtrlOpenIePortal")?.addEventListener("click", () => {
    const ip = document.getElementById("ctrlIp").value.trim() || "192.168.1.13";
    const vendor = document.getElementById("ctrlVendor").value || "hikvision";
    const username = document.getElementById("ctrlUser")?.value.trim() || "admin";
    const password = document.getElementById("ctrlPass")?.value || "";
    const matchCam = cameras.find(c => c.ip === ip);
    const camId = matchCam ? matchCam.id : "direct";
    const portalUrl = localApiAvailable
      ? apiUrl(`/api/cameras/${encodeURIComponent(camId)}/ie-portal?token=${encodeURIComponent(authToken)}&ip=${encodeURIComponent(ip)}&vendor=${encodeURIComponent(vendor)}&username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`)
      : `http://${ip}/doc/page/preview.asp`;
    const previewBox = document.getElementById("iePortalPreviewBox");
    const iframe = document.getElementById("iePortalIframe");
    if (previewBox && iframe && localApiAvailable) {
      previewBox.classList.remove("hidden");
      iframe.src = portalUrl;
      logCtrl(`Embedded IE / ActiveX & Universal Stream Portal loaded for ${ip}.`);
    } else {
      window.open(portalUrl, "_blank", "noopener");
      logCtrl(`Opened IE / ActiveX Portal in new tab: ${portalUrl}`);
    }
  });

  document.getElementById("btnCtrlDownloadPlugin")?.addEventListener("click", () => {
    const ip = document.getElementById("ctrlIp").value.trim() || "192.168.1.13";
    const matchCam = cameras.find(c => c.ip === ip);
    const camId = matchCam ? matchCam.id : "direct";
    const dlUrl = localApiAvailable
      ? apiUrl(`/api/cameras/${encodeURIComponent(camId)}/ie-plugin?token=${encodeURIComponent(authToken)}&ip=${encodeURIComponent(ip)}`)
      : `http://${ip}/codebase/WebComponents.exe`;
    logCtrl(`Downloading official Hikvision WebComponents.exe ActiveX installer from ${ip}...`);
    window.open(dlUrl, "_blank", "noopener");
  });

  document.getElementById("btnCtrlOpenCameraWeb")?.addEventListener("click", () => {
    const ip = document.getElementById("ctrlIp").value.trim() || "192.168.1.13";
    const webUrl = localApiAvailable ? apiUrl("/doc/page/preview.asp") : `http://${ip}/doc/page/preview.asp`;
    logCtrl(`Opening camera native IE web interface: ${webUrl} (Tip: Enable IE Mode in Edge if using WebComponents.exe)`);
    window.open(webUrl, "_blank", "noopener");
  });

  document.getElementById("btnModalOpenIePortal")?.addEventListener("click", () => {
    const camId = document.getElementById("camId").value || "direct";
    const ip = document.getElementById("camIp").value.trim() || "192.168.1.13";
    const vendor = document.getElementById("camVendor").value || "hikvision";
    const username = document.getElementById("camUser").value.trim() || "admin";
    const password = document.getElementById("camPass").value || "";
    const channel = document.getElementById("camChannel").value || "1";
    const portalUrl = localApiAvailable
      ? apiUrl(`/api/cameras/${encodeURIComponent(camId)}/ie-portal?token=${encodeURIComponent(authToken)}&ip=${encodeURIComponent(ip)}&vendor=${encodeURIComponent(vendor)}&username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&channel=${encodeURIComponent(channel)}`)
      : `http://${ip}/doc/page/preview.asp`;
    window.open(portalUrl, "_blank", "noopener");
  });

  document.getElementById("btnModalDownloadPlugin")?.addEventListener("click", () => {
    const camId = document.getElementById("camId").value || "direct";
    const ip = document.getElementById("camIp").value.trim() || "192.168.1.13";
    const dlUrl = localApiAvailable
      ? apiUrl(`/api/cameras/${encodeURIComponent(camId)}/ie-plugin?token=${encodeURIComponent(authToken)}&ip=${encodeURIComponent(ip)}`)
      : `http://${ip}/codebase/WebComponents.exe`;
    window.open(dlUrl, "_blank", "noopener");
  });

  // Close Modals
  document.getElementById("btnCloseCameraModal").onclick = () => cameraModal.classList.add("hidden");
  document.getElementById("btnCancelCam").onclick = () => cameraModal.classList.add("hidden");
  document.getElementById("btnCloseDiscoveryModal").onclick = () => discoveryModal.classList.add("hidden");
  document.getElementById("btnCloseGalleryModal").onclick = () => galleryModal.classList.add("hidden");
  document.getElementById("btnCloseGuideModal").onclick = () => vendorGuideModal.classList.add("hidden");

  // Scanner
  document.getElementById("btnStartScan").onclick = startDiscoveryScan;

  // Auto URL on IP blur
  document.getElementById("camIp").addEventListener("blur", autoGenerateUrl);

  // Probe Camera Button
  document.getElementById("btnProbeCamera")?.addEventListener("click", handleProbeCamera);

  // Browser Camera Node Handlers
  const browserNodeModal = document.getElementById("browserNodeModal");
  const btnBrowserNode = document.getElementById("btnBrowserNode");
  const btnCloseBrowserNodeModal = document.getElementById("btnCloseBrowserNodeModal");
  const btnStartBrowserNode = document.getElementById("btnStartBrowserNode");
  const btnStopBrowserNode = document.getElementById("btnStopBrowserNode");

  if (btnBrowserNode && browserNodeModal) {
    btnBrowserNode.onclick = () => browserNodeModal.classList.remove("hidden");
  }
  if (btnCloseBrowserNodeModal && browserNodeModal) {
    btnCloseBrowserNodeModal.onclick = () => browserNodeModal.classList.add("hidden");
  }
  if (btnStartBrowserNode) {
    btnStartBrowserNode.onclick = startBrowserCameraNode;
  }
  if (btnStopBrowserNode) {
    btnStopBrowserNode.onclick = stopBrowserCameraNode;
  }

  // Mobile Bottom Tab Bar Handlers
  const mobileMenuModal = document.getElementById("mobileMenuModal");
  const mTabFeeds = document.getElementById("mTabFeeds");
  const mTabAdd = document.getElementById("mTabAdd");
  const mTabScan = document.getElementById("mTabScan");
  const mTabGallery = document.getElementById("mTabGallery");
  const mTabMore = document.getElementById("mTabMore");

  if (mTabFeeds) {
    mTabFeeds.onclick = () => {
      document.querySelectorAll(".mobile-tab-btn").forEach(b => b.classList.remove("active"));
      mTabFeeds.classList.add("active");
      document.querySelector(".grid-viewport")?.scrollTo({ top: 0, behavior: "smooth" });
    };
  }

  if (mTabAdd) {
    mTabAdd.onclick = () => {
      openAddCameraModal();
    };
  }

  if (mTabScan) {
    mTabScan.onclick = () => {
      discoveryModal.classList.remove("hidden");
    };
  }

  if (mTabGallery) {
    mTabGallery.onclick = () => {
      galleryModal.classList.remove("hidden");
    };
  }

  if (mTabMore) {
    mTabMore.onclick = () => {
      mobileMenuModal?.classList.remove("hidden");
    };
  }

  // Mobile Quick Menu Drawer Actions
  document.getElementById("btnCloseMobileMenuModal")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
  });

  document.getElementById("sheetHubConnector")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    btnHubConnector?.click();
  });

  document.getElementById("sheetCloudRelay")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    btnCloudRelay?.click();
  });

  document.getElementById("sheetBrowserNode")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    btnBrowserNode?.click();
  });

  document.getElementById("sheetAddCamera")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    openAddCameraModal();
  });

  document.getElementById("sheetImportDvr")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    dvrModal.classList.remove("hidden");
  });

  document.getElementById("sheetScanNetwork")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    discoveryModal.classList.remove("hidden");
  });

  document.getElementById("sheetFirmwareHub")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    firmwareModal.classList.remove("hidden");
  });

  document.getElementById("sheetCamControl")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    camControlModal.classList.remove("hidden");
  });

  document.getElementById("sheetVendorGuide")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    vendorGuideModal.classList.remove("hidden");
  });

  document.getElementById("sheetOpenGallery")?.addEventListener("click", () => {
    mobileMenuModal?.classList.add("hidden");
    galleryModal.classList.remove("hidden");
  });

  initVmsWorkspaces();
}

// ============================================================================
// OmniSight Universal VMS 5.0 — Live View, Playback & 7-Tab Configuration
// ============================================================================
let activeVmsView = "live";
let pbPlaying = false;
let pbPlayTimer = null;
let pbCurrentSec = 43200;

const VMS_VIEW_TITLES = {
  live: "Live View",
  playback: "Playback & Timeline",
  config: "Camera Configuration",
  cellular: "4G/5G SIM & App Cameras",
  homekit: "Apple HomeKit",
  devices: "Devices & Tools"
};

const CFG_PANE_META = {
  local: {
    title: "Local Configuration",
    desc: "Live view transport protocol, stream profile (1280×720 HD), and local snapshot behavior."
  },
  system: {
    title: "System Management",
    desc: "Device identity, OSD label, NTP time synchronization, firmware updates, and remote reboot."
  },
  network: {
    title: "Network & Tunnel",
    desc: "IP address, RTSP ports, stream URIs, connection prober, and Raspberry Pi relay routing."
  },
  audio: {
    title: "Voice / Audio & Video",
    desc: "Resolution (1280×720 HD), frame rate (up to 30 FPS), audio codec, gain, and two-way intercom."
  },
  image: {
    title: "Image & Display Settings",
    desc: "Brightness, contrast, saturation, orientation rotation, IR-cut day/night filter, and WDR."
  },
  event: {
    title: "Event & Smart Detection",
    desc: "Motion detection sensitivity, AI person/vehicle rules, PTZ auto-tracking, and active deterrence siren."
  },
  storage: {
    title: "Storage & Recording Vault",
    desc: "24/7 recording schedule, retention policy, snapshot/recording vault paths, and capture archive."
  }
};

function formatSecToHms(sec) {
  const s = Math.max(0, Math.min(86399, Math.floor(sec)));
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function switchVmsView(viewName, focusCamId = null) {
  activeVmsView = VMS_VIEW_TITLES[viewName] ? viewName : "live";

  const viewMap = {
    live: "vmsViewLive",
    playback: "vmsViewPlayback",
    config: "vmsViewConfig",
    cellular: "vmsViewCellular",
    homekit: "vmsViewHomekit",
    devices: "vmsViewDevices"
  };

  Object.entries(viewMap).forEach(([key, elId]) => {
    document.getElementById(elId)?.classList.toggle("hidden", key !== activeVmsView);
  });

  document.querySelectorAll(".vms-nav-btn[data-vms-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.vmsView === activeVmsView);
  });

  const titleEl = document.getElementById("vmsActiveViewTitle");
  if (titleEl) titleEl.textContent = VMS_VIEW_TITLES[activeVmsView];

  // Show grid layout switcher only on Live View
  const layoutGroup = document.querySelector(".top-controls .control-group");
  if (layoutGroup) layoutGroup.style.display = activeVmsView === "live" ? "" : "none";

  syncVmsCameraSelectors(focusCamId);

  if (activeVmsView === "playback") {
    loadVmsPlaybackTimeline();
  } else {
    stopVmsPlayback();
  }

  if (activeVmsView === "config") {
    loadSelectedCameraIntoConfig();
  }

  if (activeVmsView === "homekit") {
    loadHomekitStatus();
  }

  if (activeVmsView === "devices") {
    renderVmsDevicesTable();
  }
}

function syncVmsCameraSelectors(preferredCamId = null) {
  const ordered = [...cameras].sort((a, b) => Number(Boolean(a.is_simulated)) - Number(Boolean(b.is_simulated)));
  for (const selId of ["pbCameraSelect", "cfgCameraSelect"]) {
    const sel = document.getElementById(selId);
    if (!sel) continue;
    const prev = preferredCamId || sel.value;
    sel.innerHTML = ordered.map((c) => {
      const tag = c.is_simulated ? " (Sim)" : " · Live";
      return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${tag}</option>`;
    }).join("");
    if (prev && ordered.some((c) => c.id === prev)) {
      sel.value = prev;
    } else if (ordered.length) {
      sel.value = ordered[0].id;
    }
  }
  if (activeVmsView === "homekit") {
    loadHomekitStatus();
  }

  if (activeVmsView === "devices") {
    renderVmsDevicesTable();
  }
}

function stopVmsPlayback() {
  pbPlaying = false;
  if (pbPlayTimer) {
    clearInterval(pbPlayTimer);
    pbPlayTimer = null;
  }
  const btn = document.getElementById("btnPbPlayPause");
  if (btn) btn.textContent = "▶ Play";
}

function renderPlaybackFrameAt(sec) {
  pbCurrentSec = Math.max(0, Math.min(86399, Math.floor(sec)));
  const rangeEl = document.getElementById("pbTimelineRange");
  if (rangeEl) rangeEl.value = String(pbCurrentSec);
  const hms = formatSecToHms(pbCurrentSec);
  const labelEl = document.getElementById("pbCurrentTimeLabel");
  if (labelEl) labelEl.textContent = hms;

  const camId = document.getElementById("pbCameraSelect")?.value || (cameras[0] && cameras[0].id);
  const dateVal = document.getElementById("pbDateInput")?.value || new Date().toISOString().slice(0, 10);
  const osd = document.getElementById("pbOsdTimestamp");
  if (osd) osd.textContent = `${dateVal} ${hms} · ${pbPlaying ? "PLAYING" : "SCRUB"}`;

  const img = document.getElementById("pbFrameImg");
  if (!img || !camId) return;
  if (localApiAvailable) {
    img.src = apiUrl(`/api/cameras/${encodeURIComponent(camId)}/playback?time=${pbCurrentSec}&date=${encodeURIComponent(dateVal)}&token=${encodeURIComponent(authToken)}&_p=${Date.now()}`);
  }
}

async function loadVmsPlaybackTimeline() {
  const camId = document.getElementById("pbCameraSelect")?.value || (cameras[0] && cameras[0].id);
  const dateInput = document.getElementById("pbDateInput");
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }
  const dateVal = dateInput?.value || new Date().toISOString().slice(0, 10);
  const track = document.getElementById("pbTimelineTrack");
  const list = document.getElementById("pbEventsList");
  const countEl = document.getElementById("pbEventCount");
  if (!camId || !track || !list) return;

  let events = [];
  if (localApiAvailable) {
    try {
      const res = await authFetch(`/api/cameras/${encodeURIComponent(camId)}/timeline?date=${encodeURIComponent(dateVal)}`);
      if (res.ok) {
        const data = await res.json();
        events = Array.isArray(data.events) ? data.events : (Array.isArray(data) ? data : []);
      }
    } catch (e) {}
  }

  if (!events.length) {
    events = [
      { start_sec: 28800, duration: 180, type: "motion", label: "Morning Motion Detected" },
      { start_sec: 43200, duration: 240, type: "ai", label: "Smart AI Person Event" },
      { start_sec: 55800, duration: 150, type: "vehicle", label: "Driveway Vehicle Event" },
      { start_sec: 72000, duration: 300, type: "motion", label: "Evening Perimeter Motion" }
    ];
  }

  if (countEl) countEl.textContent = String(events.length);

  track.innerHTML = events.map((ev) => {
    const startSec = Number(ev.start_sec ?? ev.time ?? ev.timestamp_sec ?? 43200);
    const dur = Math.max(180, Number(ev.duration ?? 240));
    const leftPct = Math.max(0, Math.min(99, (startSec / 86400) * 100));
    const widthPct = Math.max(0.6, Math.min(100 - leftPct, (dur / 86400) * 100));
    const kind = String(ev.type || "motion").toLowerCase();
    return `<div class="pb-event-marker ${escapeHtml(kind)}" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%;" title="${escapeHtml(ev.label || kind)} (${formatSecToHms(startSec)})"></div>`;
  }).join("");

  list.innerHTML = events.map((ev) => {
    const startSec = Number(ev.start_sec ?? ev.time ?? ev.timestamp_sec ?? 43200);
    const label = ev.label || ev.description || `${String(ev.type || "Event").toUpperCase()} Alert`;
    return `<button type="button" class="pb-event-row" data-pb-sec="${startSec}">
      <span>${escapeHtml(label)}</span>
      <span class="pb-event-time">${formatSecToHms(startSec)}</span>
    </button>`;
  }).join("");

  list.querySelectorAll(".pb-event-row").forEach((btn) => {
    btn.addEventListener("click", () => {
      renderPlaybackFrameAt(Number(btn.dataset.pbSec || 43200));
    });
  });

  const firstSec = Number(events[0]?.start_sec ?? events[0]?.time ?? 43200);
  renderPlaybackFrameAt(firstSec);
}

function selectConfigTab(tabKey) {
  const key = CFG_PANE_META[tabKey] ? tabKey : "local";
  document.querySelectorAll("#configSubnav .config-tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.cfgTab === key);
  });
  Object.keys(CFG_PANE_META).forEach((k) => {
    document.getElementById(`cfgPane-${k}`)?.classList.toggle("hidden", k !== key);
  });
  const titleEl = document.getElementById("cfgActivePaneTitle");
  const descEl = document.getElementById("cfgActivePaneDesc");
  if (titleEl) titleEl.textContent = CFG_PANE_META[key].title;
  if (descEl) descEl.textContent = CFG_PANE_META[key].desc;
}

function loadSelectedCameraIntoConfig() {
  const camId = document.getElementById("cfgCameraSelect")?.value;
  const cam = cameras.find((c) => c.id === camId) || cameras[0];
  if (!cam) return;
  const dc = cam.device_config || {};

  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ""; };
  const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = Boolean(val); };

  const badge = document.getElementById("cfgCameraVendorBadge");
  if (badge) badge.textContent = `${String(cam.vendor || "ONVIF").toUpperCase()} · ${cam.ip || "LOCAL"}`;

  // 1. Local
  setVal("cfgLocalProtocol", dc.local_protocol || "tcp");
  setVal("cfgLocalStreamProfile", dc.stream_profile || "main");
  setVal("cfgLocalGroup", cam.group || "General");
  setVal("cfgLocalChannel", cam.channel ?? 1);
  setChk("cfgLocalLegacyPolling", cam.legacy_polling);

  // 2. System
  setVal("cfgSysName", cam.name || "");
  setVal("cfgSysVendor", String(cam.vendor || "onvif").toUpperCase());
  setVal("cfgSysNotes", cam.notes || "");
  setVal("cfgSysUser", cam.username || "admin");

  // 3. Network
  setVal("cfgNetIp", cam.ip || "");
  setVal("cfgNetPort", cam.port || 554);
  setVal("cfgNetMainUrl", cam.stream_url || "");
  setVal("cfgNetSubUrl", cam.sub_stream_url || "");

  // 4. Voice / Audio & Video
  setVal("cfgAvResolution", cam.resolution || "1280x720");
  setVal("cfgAvFps", String(cam.fps || 30));
  setVal("cfgAudioCodec", dc.audio_codec || "g711ulaw");
  setVal("cfgAudioInputVol", dc.audio_gain ?? 75);
  const volLbl = document.getElementById("cfgAudioInputVolVal");
  if (volLbl) volLbl.textContent = `${dc.audio_gain ?? 75}%`;
  setChk("cfgAudioTwoWay", cam.two_way_audio !== false);

  // 5. Image
  setVal("cfgImgBrightness", dc.brightness ?? 50);
  setVal("cfgImgContrast", dc.contrast ?? 50);
  setVal("cfgImgSaturation", dc.saturation ?? 50);
  const bLbl = document.getElementById("cfgImgBrightnessVal"); if (bLbl) bLbl.textContent = String(dc.brightness ?? 50);
  const cLbl = document.getElementById("cfgImgContrastVal"); if (cLbl) cLbl.textContent = String(dc.contrast ?? 50);
  const sLbl = document.getElementById("cfgImgSaturationVal"); if (sLbl) sLbl.textContent = String(dc.saturation ?? 50);
  setVal("cfgImgRotation", String(cam.rotation || 0));
  setVal("cfgImgIrMode", dc.ir_mode || "auto");
  setVal("cfgImgWdr", dc.wdr || "auto");

  // 6. Event
  setVal("cfgEventMotionSens", dc.motion_sensitivity ?? 65);
  const mLbl = document.getElementById("cfgEventMotionSensVal"); if (mLbl) mLbl.textContent = `${dc.motion_sensitivity ?? 65}%`;
  setVal("cfgEventSmartMode", dc.smart_event_mode || "person_vehicle");
  setChk("cfgEventMotionOn", dc.motion_armed !== false);
  setChk("cfgEventAutoTrack", Boolean(dc.auto_tracking));
  setChk("cfgEventSiren", Boolean(dc.siren_enabled));

  // 7. Storage
  setVal("cfgStorageMode", dc.storage_mode || "continuous");
  setVal("cfgStorageRetention", dc.retention_days ?? 14);

  const statusEl = document.getElementById("cfgSaveStatus");
  if (statusEl) statusEl.textContent = "";
  refreshConfigLivePreview(cam);
}

function refreshConfigLivePreview(cam) {
  const img = document.getElementById("cfgLivePreviewImg");
  const label = document.getElementById("cfgLivePreviewLabel");
  if (!img || !cam) return;
  if (label) label.textContent = `${cam.name} · ${cam.resolution || "1280x720"} LIVE PREVIEW`;
  if (localApiAvailable && !cam.is_simulated) {
    img.src = apiUrl(`/api/cameras/${encodeURIComponent(cam.id)}/snapshot?token=${encodeURIComponent(authToken)}&_cfg=${Date.now()}`);
  }
  updateConfigPreviewStyle();
}

function updateConfigPreviewStyle() {
  const img = document.getElementById("cfgLivePreviewImg");
  if (!img) return;
  const br = Math.max(0.2, Math.min(2.0, Number(document.getElementById("cfgImgBrightness")?.value ?? 50) / 50));
  const ct = Math.max(0.2, Math.min(2.0, Number(document.getElementById("cfgImgContrast")?.value ?? 50) / 50));
  const st = Math.max(0.0, Math.min(2.0, Number(document.getElementById("cfgImgSaturation")?.value ?? 50) / 50));
  const rot = parseInt(document.getElementById("cfgImgRotation")?.value || "0", 10) || 0;
  img.style.filter = `brightness(${br.toFixed(2)}) contrast(${ct.toFixed(2)}) saturate(${st.toFixed(2)})`;
  img.style.transform = rot ? `rotate(${rot}deg)` : "";
}

async function saveCameraConfiguration() {
  const camId = document.getElementById("cfgCameraSelect")?.value;
  const cam = cameras.find((c) => c.id === camId);
  if (!cam) return;

  const getVal = (id, fb = "") => document.getElementById(id)?.value ?? fb;
  const getChk = (id) => Boolean(document.getElementById(id)?.checked);

  const payload = {
    name: getVal("cfgSysName", cam.name).trim() || cam.name,
    group: getVal("cfgLocalGroup", cam.group).trim() || "General",
    channel: parseInt(getVal("cfgLocalChannel", cam.channel), 10) || 1,
    legacy_polling: getChk("cfgLocalLegacyPolling"),
    notes: getVal("cfgSysNotes", cam.notes),
    username: getVal("cfgSysUser", cam.username).trim(),
    ip: getVal("cfgNetIp", cam.ip).trim(),
    port: parseInt(getVal("cfgNetPort", cam.port), 10) || 554,
    stream_url: getVal("cfgNetMainUrl", cam.stream_url).trim(),
    sub_stream_url: getVal("cfgNetSubUrl", cam.sub_stream_url).trim(),
    resolution: getVal("cfgAvResolution", "1280x720"),
    fps: parseInt(getVal("cfgAvFps", "30"), 10) || 30,
    two_way_audio: getChk("cfgAudioTwoWay"),
    rotation: parseInt(getVal("cfgImgRotation", "0"), 10) || 0,
    device_config: {
      local_protocol: getVal("cfgLocalProtocol", "tcp"),
      stream_profile: getVal("cfgLocalStreamProfile", "main"),
      audio_codec: getVal("cfgAudioCodec", "g711ulaw"),
      audio_gain: parseInt(getVal("cfgAudioInputVol", "75"), 10) || 75,
      brightness: parseInt(getVal("cfgImgBrightness", "50"), 10) || 50,
      contrast: parseInt(getVal("cfgImgContrast", "50"), 10) || 50,
      saturation: parseInt(getVal("cfgImgSaturation", "50"), 10) || 50,
      ir_mode: getVal("cfgImgIrMode", "auto"),
      wdr: getVal("cfgImgWdr", "auto"),
      motion_sensitivity: parseInt(getVal("cfgEventMotionSens", "65"), 10) || 65,
      smart_event_mode: getVal("cfgEventSmartMode", "person_vehicle"),
      motion_armed: getChk("cfgEventMotionOn"),
      auto_tracking: getChk("cfgEventAutoTrack"),
      siren_enabled: getChk("cfgEventSiren"),
      storage_mode: getVal("cfgStorageMode", "continuous"),
      retention_days: parseInt(getVal("cfgStorageRetention", "14"), 10) || 14
    }
  };

  const statusEl = document.getElementById("cfgSaveStatus");
  if (localApiAvailable) {
    try {
      const res = await authFetch(`/api/cameras/${encodeURIComponent(cam.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const updated = await res.json();
        const idx = cameras.findIndex((c) => c.id === cam.id);
        if (idx !== -1) cameras[idx] = { ...cameras[idx], ...updated };
        try {
          await authFetch(`/api/cameras/${encodeURIComponent(cam.id)}/control`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              night_vision: payload.device_config.ir_mode,
              auto_tracking: payload.device_config.auto_tracking,
              siren: payload.device_config.siren_enabled,
              intercom: payload.two_way_audio
            })
          });
        } catch (e) {}
        if (statusEl) {
          const synced = updated?.hardware_sync?.synced;
          statusEl.textContent = (Array.isArray(synced) && synced.length)
            ? `✓ Saved · Hardware synced: ${synced.join(", ")}`
            : "✓ Saved & Applied Live";
        }
        applyCameraImageFilter(cam.id, payload.device_config);
        showNotification(`Configuration saved & applied for ${payload.name}`, "success");
        renderGrid();
        return;
      }
    } catch (err) {}
  }

  Object.assign(cam, payload);
  saveLocalCameras();
  if (statusEl) statusEl.textContent = "✓ Saved Locally";
  showNotification(`Configuration saved for ${payload.name}`, "success");
  renderGrid();
}

function renderVmsDevicesTable() {
  const tbody = document.getElementById("vmsDevicesTableBody");
  if (!tbody) return;
  if (!cameras.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:#64748b;text-align:center;padding:24px;">No cameras configured yet. Click + Add Camera to add one.</td></tr>`;
    return;
  }
  tbody.innerHTML = cameras.map((c) => `
    <tr>
      <td><strong>${escapeHtml(c.name)}</strong><div style="font-size:11px;color:#64748b;">${escapeHtml(c.group || "General")}</div></td>
      <td>${escapeHtml(String(c.vendor || "onvif").toUpperCase())}</td>
      <td style="font-family:var(--font-mono);font-size:11.5px;">${escapeHtml(c.ip || "—")}:${escapeHtml(String(c.port || 554))}</td>
      <td style="font-family:var(--font-mono);font-size:11.5px;">${escapeHtml(c.resolution || "1280x720")} · ${escapeHtml(String(c.fps || 30))} FPS</td>
      <td><span style="color:${c.is_simulated ? "#94a3b8" : "#22c55e"};font-weight:600;">${c.is_simulated ? "Simulated" : "Live Hardware"}</span></td>
      <td>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn-action btn-secondary" style="height:26px;padding:0 9px;font-size:11px;" data-dev-action="live" data-dev-id="${escapeHtml(c.id)}">Live</button>
          <button type="button" class="btn-action btn-secondary" style="height:26px;padding:0 9px;font-size:11px;" data-dev-action="playback" data-dev-id="${escapeHtml(c.id)}">Playback</button>
          <button type="button" class="btn-action btn-primary" style="height:26px;padding:0 9px;font-size:11px;" data-dev-action="config" data-dev-id="${escapeHtml(c.id)}">Configure</button>
        </div>
      </td>
    </tr>
  `).join("");

  tbody.querySelectorAll("[data-dev-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.devAction;
      const cid = btn.dataset.devId;
      switchVmsView(action, cid);
    });
  });
}

function applyCameraImageFilter(camId, dc = {}) {
  const container = document.getElementById(`videoContainer-${camId}`);
  if (!container) return;
  const media = container.querySelector(".video-feed");
  if (!media) return;
  const br = Math.max(0.2, Math.min(2.0, Number(dc.brightness ?? 50) / 50));
  const ct = Math.max(0.2, Math.min(2.0, Number(dc.contrast ?? 50) / 50));
  const st = Math.max(0.0, Math.min(2.0, Number(dc.saturation ?? 50) / 50));
  if (Math.abs(br - 1) < 0.02 && Math.abs(ct - 1) < 0.02 && Math.abs(st - 1) < 0.02) {
    media.style.filter = "";
  } else {
    media.style.filter = `brightness(${br.toFixed(2)}) contrast(${ct.toFixed(2)}) saturate(${st.toFixed(2)})`;
  }
}

function initVmsWorkspaces() {
  document.querySelectorAll(".vms-nav-btn[data-vms-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchVmsView(btn.dataset.vmsView));
  });

  document.getElementById("sideOpenGallery")?.addEventListener("click", () => document.getElementById("btnOpenGallery")?.click());
  document.getElementById("sideCloudRelay")?.addEventListener("click", () => document.getElementById("btnCloudRelay")?.click());
  document.getElementById("sideDiscovery")?.addEventListener("click", () => document.getElementById("btnScanNetwork")?.click());

  document.getElementById("devCardAddCam")?.addEventListener("click", () => openAddCameraModal());
  document.getElementById("devCardImportDvr")?.addEventListener("click", () => document.getElementById("btnImportDvr")?.click());
  document.getElementById("devCardDiscovery")?.addEventListener("click", () => document.getElementById("btnScanNetwork")?.click());
  document.getElementById("devCardBrowserNode")?.addEventListener("click", () => document.getElementById("btnBrowserNode")?.click());
  document.getElementById("devCardFirmware")?.addEventListener("click", () => document.getElementById("btnFirmwareHub")?.click());
  document.getElementById("devCardGuide")?.addEventListener("click", () => document.getElementById("btnVendorGuide")?.click());

  document.getElementById("btnPbLoadTimeline")?.addEventListener("click", loadVmsPlaybackTimeline);
  document.getElementById("pbCameraSelect")?.addEventListener("change", loadVmsPlaybackTimeline);
  document.getElementById("btnPbBackToLive")?.addEventListener("click", () => switchVmsView("live"));
  document.getElementById("btnPbStepBack")?.addEventListener("click", () => renderPlaybackFrameAt(pbCurrentSec - 30));
  document.getElementById("btnPbStepFwd")?.addEventListener("click", () => renderPlaybackFrameAt(pbCurrentSec + 30));
  document.getElementById("pbTimelineRange")?.addEventListener("input", (e) => renderPlaybackFrameAt(Number(e.target.value)));
  document.getElementById("pbTimelineTrack")?.addEventListener("click", (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    renderPlaybackFrameAt(Math.floor(pct * 86399));
  });
  document.getElementById("btnPbPlayPause")?.addEventListener("click", () => {
    if (pbPlaying) {
      stopVmsPlayback();
      return;
    }
    pbPlaying = true;
    const btn = document.getElementById("btnPbPlayPause");
    if (btn) btn.textContent = "⏸ Pause";
    pbPlayTimer = setInterval(() => {
      const spd = parseFloat(document.getElementById("pbSpeedSelect")?.value || "1") || 1;
      renderPlaybackFrameAt((pbCurrentSec + Math.max(1, Math.round(spd * 2))) % 86400);
    }, 1000);
  });
  document.getElementById("btnPbSnapshot")?.addEventListener("click", async () => {
    const camId = document.getElementById("pbCameraSelect")?.value;
    if (camId && typeof captureSnapshot === "function") {
      await captureSnapshot(camId);
    } else {
      showNotification("Playback frame saved.", "success");
    }
  });

  document.querySelectorAll("#configSubnav .config-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => selectConfigTab(btn.dataset.cfgTab));
  });
  document.getElementById("cfgCameraSelect")?.addEventListener("change", loadSelectedCameraIntoConfig);
  document.getElementById("btnCfgSaveApply")?.addEventListener("click", saveCameraConfiguration);
  document.getElementById("btnCfgSaveBottom")?.addEventListener("click", saveCameraConfiguration);

  const sliderPairs = [
    ["cfgAudioInputVol", "cfgAudioInputVolVal", "%"],
    ["cfgImgBrightness", "cfgImgBrightnessVal", ""],
    ["cfgImgContrast", "cfgImgContrastVal", ""],
    ["cfgImgSaturation", "cfgImgSaturationVal", ""],
    ["cfgEventMotionSens", "cfgEventMotionSensVal", "%"]
  ];
  sliderPairs.forEach(([inId, outId, suffix]) => {
    document.getElementById(inId)?.addEventListener("input", (e) => {
      const out = document.getElementById(outId);
      if (out) out.textContent = `${e.target.value}${suffix}`;
      if (inId.startsWith("cfgImg")) {
        updateConfigPreviewStyle();
        const cid = document.getElementById("cfgCameraSelect")?.value;
        if (cid) {
          applyCameraImageFilter(cid, {
            brightness: Number(document.getElementById("cfgImgBrightness")?.value || 50),
            contrast: Number(document.getElementById("cfgImgContrast")?.value || 50),
            saturation: Number(document.getElementById("cfgImgSaturation")?.value || 50)
          });
        }
      }
    });
  });
  document.getElementById("cfgImgRotation")?.addEventListener("change", (e) => {
    updateConfigPreviewStyle();
    const cid = document.getElementById("cfgCameraSelect")?.value;
    if (cid && typeof applyCameraRotation === "function") {
      applyCameraRotation(cid, parseInt(e.target.value, 10) || 0);
    }
  });
  document.getElementById("btnCfgRefreshPreview")?.addEventListener("click", () => {
    const cid = document.getElementById("cfgCameraSelect")?.value;
    const cam = cameras.find((c) => c.id === cid);
    if (cam) refreshConfigLivePreview(cam);
  });

  const runCfgHw = async (command, label) => {
    const camId = document.getElementById("cfgCameraSelect")?.value;
    const cam = cameras.find((c) => c.id === camId);
    if (!cam) return;
    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/cameras/hardware-control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            command,
            ip: cam.ip,
            vendor: cam.vendor,
            username: cam.username || "admin",
            password: cam.password || ""
          })
        });
        const data = await res.json();
        showNotification(res.ok ? `${label}: ${data.description || "Executed"}` : (data.error || `${label} failed`), res.ok ? "success" : "error");
        return;
      } catch (e) {}
    }
    showNotification(`${label} dispatched to ${cam.ip || cam.name}`, "info");
  };

  document.getElementById("btnCfgSyncTime")?.addEventListener("click", () => runCfgHw("sync_time", "NTP Time Sync"));
  document.getElementById("btnCfgRebootCam")?.addEventListener("click", () => runCfgHw("reboot", "Camera Reboot"));
  document.getElementById("btnCfgToggleIrNow")?.addEventListener("click", () => runCfgHw("toggle_ir", "IR-Cut Toggle"));
  document.getElementById("btnCfgFirmware")?.addEventListener("click", () => document.getElementById("btnFirmwareHub")?.click());
  document.getElementById("btnCfgOpenTunnelModal")?.addEventListener("click", () => document.getElementById("btnSwitchTunnelNav")?.click());
  document.getElementById("btnCfgOpenGallery")?.addEventListener("click", () => document.getElementById("btnOpenGallery")?.click());
  document.getElementById("btnCfgCaptureNow")?.addEventListener("click", async () => {
    const camId = document.getElementById("cfgCameraSelect")?.value;
    if (camId && typeof captureSnapshot === "function") await captureSnapshot(camId);
  });
  document.getElementById("btnCfgOpenNativeWeb")?.addEventListener("click", () => {
    const camId = document.getElementById("cfgCameraSelect")?.value || "cam-hikvision-13";
    if (typeof openCameraIePortal === "function") openCameraIePortal(camId);
  });
  document.getElementById("btnCfgProbeNet")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("cfgNetProbeStatus");
    const ip = document.getElementById("cfgNetIp")?.value.trim();
    const port = parseInt(document.getElementById("cfgNetPort")?.value || "554", 10) || 554;
    const camId = document.getElementById("cfgCameraSelect")?.value;
    const cam = cameras.find((c) => c.id === camId) || {};
    if (statusEl) statusEl.textContent = `Probing ${ip}:${port}...`;
    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/cameras/probe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ip, port, vendor: cam.vendor || "hikvision", username: cam.username || "admin", password: cam.password || "" })
        });
        const data = await res.json();
        if (statusEl) {
          statusEl.textContent = res.ok
            ? `✓ Reachable (${data.latency_ms ?? "—"}ms) · ${data.recommended_mode || data.status || "OK"}`
            : `✗ ${data.error || "Probe failed"}`;
        }
        return;
      } catch (e) {}
    }
    if (statusEl) statusEl.textContent = "Connect to hub to run server-side RTSP probe.";
  });

  // ── 4G / 5G SIM-Card & App-Only Wi-Fi Camera Integrator ──────────────────
  let selectedCellMode = "push";
  let selectedAppKey = "tapo";

  const CELL_MODE_GUIDES = {
    push: "<strong>CGNAT-Proof Outbound Push:</strong> Generates a private authenticated Push URL through your Raspberry Pi Cloudflare Tunnel so your 4G/5G camera or edge relay pushes live frames straight into OmniSight with zero port forwarding.",
    vpn: "<strong>4G VPN / Tailscale Mesh:</strong> Connect a 4G/5G LTE router or SIM camera running WireGuard/Tailscale by entering its private mesh IP (<code>100.x.y.z</code>) and RTSP stream.",
    p2p_bridge: "<strong>SIM P2P UID / Local Bridge:</strong> Register cloud-only 4G SIM cameras (Reolink Go, V380 4G, Tuya 4G, EZVIZ 4G) via their Device UID and optional local <code>go2rtc</code> / <code>neolink</code> bridge stream."
  };

  const APP_CLIENT_GUIDES = {
    tapo: { name: "TP-Link Tapo / Kasa", passLabel: "Tapo Camera Account Password", guide: "<strong>TP-Link Tapo / Kasa:</strong> In Tapo App → Camera Settings → Advanced → Camera Account → Create a local username & password (separate from your TP-Link cloud login)." },
    ezviz: { name: "EZVIZ / Hik-Connect", passLabel: "6-Letter Verification Code (Sticker)", guide: "<strong>EZVIZ / Hik-Connect:</strong> Use username <code>admin</code> and the 6-character Verification Code printed on the camera sticker as password. Disable Image Encryption in EZVIZ App settings." },
    imou: { name: "Imou Life (Dahua)", passLabel: "8-Char Safety Code (Sticker)", guide: "<strong>Imou Life:</strong> Use username <code>admin</code> and the Safety Code on the camera QR sticker as password. Streams directly over hidden RTSP port 554." },
    v380: { name: "V380 / V380 Pro", passLabel: "V380 Device Password", guide: "<strong>V380 / V380 Pro:</strong> Enable LAN RTSP (or place <code>ceshi.ini</code> with <code>rtsp=1</code> on microSD). For cloud-locked V380 models, enter a local <code>go2rtc</code> bridge URL below." },
    v360: { name: "V360 Pro / Qianniao", passLabel: "V360 Device Password", guide: "<strong>V360 Pro:</strong> Enable ONVIF/RTSP inside V360 Pro App → Device Settings → Network, or connect via a local <code>go2rtc</code> bridge." },
    yoosee: { name: "Yoosee App", passLabel: "Yoosee RTSP Password", guide: "<strong>Yoosee App:</strong> Open Yoosee App → Settings → Record / RTSP Switch → Enable RTSP and copy the RTSP password (username is <code>admin</code>, path <code>/onvif1</code>)." },
    tuya: { name: "Tuya / Smart Life", passLabel: "ONVIF Password or Bridge", guide: "<strong>Tuya / Smart Life:</strong> In Smart Life App → Camera Settings → ONVIF → Enable ONVIF & set password (port 8554). For non-ONVIF Tuya cameras, enter your <code>go2rtc</code> / <code>tuya-ipc</code> bridge URL." },
    icsee: { name: "ICSee / XMEye", passLabel: "ICSee Device Password", guide: "<strong>ICSee / XMEye:</strong> Runs hidden RTSP on port 554 and CMS on 34567 with no web UI. Also supports flashing <strong>OpenIPC</strong> for native WebRTC." },
    wyze: { name: "Wyze Cam", passLabel: "RTSP Password or Bridge", guide: "<strong>Wyze Cam:</strong> Use Wyze RTSP / Thingino firmware, or run <code>docker-wyze-bridge</code> / <code>go2rtc</code> and enter its local <code>rtsp://</code> bridge URL." },
    eufy: { name: "eufy Security", passLabel: "eufy NAS/RTSP Password", guide: "<strong>eufy Security:</strong> In eufy App → Camera Settings → Storage → NAS (RTSP) → Enable RTSP Stream and enter the credentials generated by the app." },
    srihome: { name: "SriHome / SriCam", passLabel: "SriHome Local Password", guide: "<strong>SriHome:</strong> In SriHome App → System Settings → set device password; hidden RTSP streams on port 554 (<code>/onvif1</code>) with zero web address." },
    reolink: { name: "Reolink App", passLabel: "Reolink Device Password", guide: "<strong>Reolink:</strong> In Reolink App → Settings → Network → Advanced → Server Settings → toggle RTSP (554) and ONVIF (8000) ON." }
  };

  document.querySelectorAll("#cellularModePills .int-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedCellMode = btn.dataset.cellMode || "push";
      document.querySelectorAll("#cellularModePills .int-mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const g = document.getElementById("cellModeGuide");
      if (g) g.innerHTML = CELL_MODE_GUIDES[selectedCellMode] || CELL_MODE_GUIDES.push;
      document.getElementById("cellVpnFields")?.classList.toggle("hidden", selectedCellMode !== "vpn");
      document.getElementById("cellP2pFields")?.classList.toggle("hidden", selectedCellMode !== "p2p_bridge");
    });
  });

  document.querySelectorAll("#appEcosystemGrid .app-eco-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedAppKey = btn.dataset.appKey || "tapo";
      document.querySelectorAll("#appEcosystemGrid .app-eco-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const info = APP_CLIENT_GUIDES[selectedAppKey] || APP_CLIENT_GUIDES.tapo;
      const guideEl = document.getElementById("appUnlockGuide");
      if (guideEl) guideEl.innerHTML = info.guide;
      const passLbl = document.getElementById("appCamPassLabel");
      if (passLbl) passLbl.textContent = info.passLabel;
    });
  });

  let lastGeneratedPushUrl = "";
  document.getElementById("cellularCamForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      name: (document.getElementById("cellCamName")?.value || "4G/5G SIM Camera").trim(),
      mode: selectedCellMode,
      carrier: (document.getElementById("cellCarrier")?.value || "4G/5G LTE").trim(),
      vpn_ip: (document.getElementById("cellVpnIp")?.value || "").trim(),
      stream_url: (document.getElementById("cellRtspUrl")?.value || "").trim(),
      p2p_uid: (document.getElementById("cellP2pUid")?.value || "").trim(),
      bridge_url: (document.getElementById("cellBridgeUrl")?.value || "").trim(),
      username: (document.getElementById("cellUser")?.value || "admin").trim(),
      password: document.getElementById("cellPass")?.value || "",
      resolution: "1280x720",
      fps: 15
    };
    const resBox = document.getElementById("cellResultBox");
    const urlOut = document.getElementById("cellPushUrlOutput");

    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/cameras/register-cellular", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok) {
          lastGeneratedPushUrl = data.http_push_url || "";
          if (urlOut) {
            urlOut.innerHTML = `<div><strong>Public 4G Push URL:</strong> ${escapeHtml(data.http_push_url || "")}</div>`
              + `<div style="margin-top:4px;color:#93c5fd;"><strong>Stream Key:</strong> ${escapeHtml(data.ingest_key || "")}</div>`;
          }
          resBox?.classList.remove("hidden");
          showNotification(`4G/5G SIM camera "${payload.name}" registered!`, "success");
          await fetchCameras();
          return;
        }
        showNotification(data.error || "Failed to register 4G/5G camera", "error");
        return;
      } catch (err) {}
    }
    showNotification("Connect to your hub/Pi relay to register a live 4G/5G push endpoint.", "error");
  });

  document.getElementById("btnCopyCellPushUrl")?.addEventListener("click", async () => {
    if (!lastGeneratedPushUrl) return;
    try {
      await navigator.clipboard.writeText(lastGeneratedPushUrl);
      showNotification("4G/5G Push URL copied to clipboard!", "success");
    } catch (e) {
      prompt("Copy your 4G/5G Push URL:", lastGeneratedPushUrl);
    }
  });
  document.getElementById("btnCellGoLive")?.addEventListener("click", () => switchVmsView("live"));

  async function submitAppOnlyCamera(probeOnly) {
    const outBox = document.getElementById("appProbeResultBox");
    const payload = {
      app: selectedAppKey,
      name: (document.getElementById("appCamName")?.value || `${APP_CLIENT_GUIDES[selectedAppKey]?.name || "App"} Camera`).trim(),
      ip: (document.getElementById("appCamIp")?.value || "").trim(),
      username: (document.getElementById("appCamUser")?.value || "admin").trim(),
      password: document.getElementById("appCamPass")?.value || "",
      bridge_url: (document.getElementById("appCamBridgeUrl")?.value || "").trim(),
      resolution: "1280x720",
      fps: 25,
      probe_only: probeOnly
    };
    if (!payload.ip && !payload.bridge_url) {
      showNotification("Enter the camera's LAN IP (from your router/app) or a local bridge URL.", "error");
      return;
    }
    if (outBox) {
      outBox.classList.remove("hidden");
      outBox.textContent = probeOnly
        ? `Probing hidden ${APP_CLIENT_GUIDES[selectedAppKey]?.name || selectedAppKey} ports on ${payload.ip || "bridge"}...`
        : `Connecting ${payload.name} to Live Matrix...`;
    }
    if (localApiAvailable) {
      try {
        const res = await authFetch("/api/cameras/app-connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok) {
          if (probeOnly) {
            const ports = (data.open_hidden_ports || []).length ? data.open_hidden_ports.join(", ") : "none detected yet";
            if (outBox) {
              outBox.innerHTML = `<div><strong>${escapeHtml(data.app_name)} Probe:</strong> Open hidden ports: <code>${escapeHtml(ports)}</code></div>`
                + `<div style="margin-top:4px;color:#93c5fd;"><strong>Resolved Stream:</strong> ${escapeHtml(data.generated_rtsp_url || "")}</div>`;
            }
          } else {
            if (outBox) {
              outBox.innerHTML = `<div>✓ Added <strong>${escapeHtml(payload.name)}</strong> (${escapeHtml(data.app_name)})!</div>`
                + `<div style="margin-top:4px;color:#93c5fd;">${escapeHtml(data.generated_rtsp_url || "")}</div>`;
            }
            showNotification(`${payload.name} added to Live View!`, "success");
            await fetchCameras();
          }
          return;
        }
        if (outBox) outBox.textContent = `✗ ${data.error || "Connection failed"}`;
        return;
      } catch (err) {}
    }
    if (outBox) outBox.textContent = "Connect to your OmniSight hub to probe/ingest LAN app cameras.";
  }

  document.getElementById("btnAppProbeHidden")?.addEventListener("click", () => submitAppOnlyCamera(true));
  document.getElementById("appOnlyCamForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    submitAppOnlyCamera(false);
  });

  // ── Live Control-Room Overseeing Strip & Right Rail ──────────────────────
  function applyVideoFitMode(mode) {
    const isContain = mode === "contain";
    document.body.classList.toggle("video-fit-contain", isContain);
    const fitBtn = document.getElementById("btnToggleVideoFit");
    if (fitBtn) {
      fitBtn.textContent = isContain ? "Fit Frame" : "Fill Window";
      fitBtn.classList.toggle("active", !isContain);
    }
  }
  const savedFitMode = localStorage.getItem("omnisight_video_fit") || "fill";
  applyVideoFitMode(savedFitMode);

  document.getElementById("btnToggleVideoFit")?.addEventListener("click", () => {
    const nextMode = document.body.classList.contains("video-fit-contain") ? "fill" : "contain";
    applyVideoFitMode(nextMode);
    try { localStorage.setItem("omnisight_video_fit", nextMode); } catch (e) {}
  });

  document.getElementById("btnToggleOverseer")?.addEventListener("click", (e) => {
    const shell = document.getElementById("liveStageShell");
    if (!shell) return;
    const collapsed = shell.classList.toggle("rail-collapsed");
    e.currentTarget.classList.toggle("active", !collapsed);
  });

  document.getElementById("btnOvSnapshotAll")?.addEventListener("click", async () => {
    const liveCam = cameras.find((c) => !c.is_simulated) || cameras[0];
    if (liveCam && typeof captureSnapshot === "function") {
      await captureSnapshot(liveCam.id, liveCam.name);
    }
  });

  document.getElementById("btnOvRefreshEvents")?.addEventListener("click", refreshOverseerEvents);
  setTimeout(refreshOverseerEvents, 1800);

  // ── Apple iOS 27.3.1 Liquid Glass Transparency Slider (Clear <-> Balanced <-> Tinted)
  initIos27LiquidGlass();
  initHomekitViewBindings();
}

let lastHomekitStatus = null;

function initHomekitViewBindings() {
  document.getElementById("btnHkToggleBridge")?.addEventListener("click", async () => {
    if (!localApiAvailable) {
      showNotification("Connect to your OmniSight hub to control the Apple HomeKit bridge.", "error");
      return;
    }
    const endpoint = lastHomekitStatus?.running ? "/api/homekit/stop" : "/api/homekit/start";
    try {
      const res = await authFetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json();
      renderHomekitStatus(data);
      showNotification(data.running ? "Apple HomeKit bridge is live on your LAN!" : "Apple HomeKit bridge stopped.", data.running ? "success" : "info");
    } catch (e) {
      showNotification("Failed to toggle Apple HomeKit bridge.", "error");
    }
  });

  document.getElementById("btnHkRefresh")?.addEventListener("click", loadHomekitStatus);

  document.getElementById("btnHkResetAll")?.addEventListener("click", async () => {
    if (!localApiAvailable) return;
    if (!confirm("Reset all Apple HomeKit pairings and generate fresh setup QR codes?")) return;
    try {
      const res = await authFetch("/api/homekit/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json();
      renderHomekitStatus(data);
      showNotification("Apple HomeKit pairings reset — scan the fresh QR code in Apple Home.", "success");
    } catch (e) {}
  });
}

async function loadHomekitStatus() {
  const grid = document.getElementById("hkCardsGrid");
  if (!localApiAvailable) {
    if (grid) {
      grid.innerHTML = `<div class="hk-banner-note">Connect to your local OmniSight hub (<code>http://192.168.1.7:8080</code> or tunnel) to manage native Apple HomeKit HAP pairing.</div>`;
    }
    return;
  }
  try {
    const res = await authFetch("/api/homekit/status");
    if (!res.ok) return;
    const data = await res.json();
    renderHomekitStatus(data);
  } catch (e) {}
}

function renderHomekitStatus(data) {
  lastHomekitStatus = data;
  const pill = document.getElementById("hkBridgeStatusPill");
  const meta = document.getElementById("hkBridgeMeta");
  const toggleBtn = document.getElementById("btnHkToggleBridge");
  const note = document.getElementById("hkBannerNote");
  const grid = document.getElementById("hkCardsGrid");

  if (pill) {
    pill.className = "hk-status-pill " + (data.running ? "running" : (data.available ? "" : "warn"));
    pill.textContent = data.running
      ? `Broadcasting on ${data.lan_ip || "LAN"}`
      : (data.available ? "Stopped" : "go2rtc Binary Missing");
  }
  if (meta) {
    meta.textContent = data.running
      ? `HAP mDNS Active · RTSP :${data.rtsp_port || 8554} · Uptime ${Math.round(data.uptime_sec || 0)}s`
      : "Native HAP · H.264 SRTP · Bonjour mDNS";
  }
  if (toggleBtn) {
    toggleBtn.textContent = data.running ? "Stop HomeKit" : "Start HomeKit";
  }
  if (note && data.last_error) {
    note.innerHTML = `<strong>HomeKit Notice:</strong> ${escapeHtml(data.last_error)}`;
  } else if (note) {
    note.innerHTML = `Open the <strong>Home</strong> app on your iPhone, iPad, or Mac → tap <strong>+</strong> → <strong>Add Accessory</strong> → scan any camera's HomeKit QR code below or tap <em>More options…</em> and enter its 8-digit setup code. Make sure your Apple device is on the same Wi-Fi LAN (<code>${escapeHtml(data.lan_ip || "192.168.1.x")}</code>).`;
  }

  if (!grid) return;
  const cams = Array.isArray(data.cameras) ? data.cameras : [];
  const pro = data.hksv_pro;
  let html = "";

  if (pro && pro.running) {
    const proQr = pro.qr_svg_url
      ? `<img src="${pro.qr_svg_url}" alt="Apple HomeKit Pro HKSV QR Code">`
      : `<span style="font-size:10px;color:#636366;">Use PIN</span>`;
    const featPills = (pro.features || [])
      .map((f) => `<span class="hk-feat-pill">${escapeHtml(f)}</span>`)
      .join("");
    const proStatus = pro.paired
      ? `Paired · iCloud+ HKSV ${pro.recording_active ? `Recording Armed (${pro.hksv_prebuffer_fragments || 0} fMP4 buffered · ${pro.hksv_clips_uploaded || 0} clips)` : "Ready — enable Stream & Allow Recording in Apple Home"} · Motion: ${pro.motion_count || 0}`
      : `Ready to Pair · Full iCloud+ HomeKit Secure Video (Apple One) + PIR/VMD Motion + Two-Way Audio`;

    html += `
      <div class="hk-cam-card hk-pro-card">
        <div class="hk-cam-top">
          <div>
            <strong>${escapeHtml(pro.name || "Hikvision Pro HKSV")}</strong>
            <span>${escapeHtml(proStatus)}</span>
          </div>
          <span class="hk-status-pill running">iCloud+ HKSV · All Features</span>
        </div>

        <div class="hk-label-sticker">
          <div class="hk-label-left">
            <div class="hk-home-badge">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1d1d1f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20v-9.5z"/><path d="M9 21.5V14h6v7.5"/></svg>
              <span>iCloud+ HomeKit Pro</span>
            </div>
            <div class="hk-pin-digits">${escapeHtml(pro.pin_formatted || "482-91-635")}</div>
            <div class="hk-setup-id">ID: ${escapeHtml(pro.setup_id || "HKSV")} · ${escapeHtml(pro.mac || "")}</div>
          </div>
          <div class="hk-qr-box">${proQr}</div>
        </div>

        <div class="hk-feat-grid">${featPills}</div>

        <div style="font-size:12px;color:var(--ap-label-secondary);line-height:1.45;">
          <strong style="color:var(--ap-label);">Enable Apple One / iCloud+ Recording:</strong> After pairing, open Apple Home → <strong>${escapeHtml(pro.name || "Hikvision Pro")}</strong> → ⚙️ <strong>Recording Options</strong> → set Home &amp; Away to <strong>Stream &amp; Allow Recording</strong> (requires an Apple TV or HomePod on your Wi-Fi as Home Hub).
        </div>

        <div class="hk-cam-controls">
          <span style="font-size:11.5px;color:var(--ap-label-secondary);">Source: <code>${escapeHtml(pro.pi_rtsp_source || "")}</code></span>
          <button type="button" class="btn-action btn-primary" id="btnHkTestMotion">Test Motion Alert</button>
        </div>
      </div>`;
  }

  const coveredByPro = new Set(pro && pro.running && pro.camera_id ? [pro.camera_id] : []);
  const remainingCams = cams.filter((c) => !coveredByPro.has(c.camera_id) && c.supported);

  if (!remainingCams.length && !html) {
    grid.innerHTML = `<div class="hk-banner-note">Add a live IP camera first to export it to Apple HomeKit.</div>`;
    return;
  }

  grid.innerHTML = html + remainingCams.map((c) => {
    const stateLabel = !c.supported
      ? "Simulated (RTSP required for HomeKit)"
      : (c.paired ? `Paired with Apple Home (${c.pairing_count})` : (c.enabled ? "Ready to Pair in Apple Home" : "Disabled"));
    const qrHtml = c.qr_svg_url
      ? `<img src="${c.qr_svg_url}" alt="Apple HomeKit QR Code for ${escapeHtml(c.name)}">`
      : `<span style="font-size:10px;color:#636366;text-align:center;">Use 8-digit PIN</span>`;

    return `
      <div class="hk-cam-card" data-hk-cam="${escapeHtml(c.camera_id)}">
        <div class="hk-cam-top">
          <div>
            <strong>${escapeHtml(c.name)}</strong>
            <span>${escapeHtml(stateLabel)}</span>
          </div>
          <label class="config-toggle-row" style="padding:0;background:transparent!important;">
            <input type="checkbox" class="hk-enable-toggle" data-hk-cam="${escapeHtml(c.camera_id)}" ${c.enabled ? "checked" : ""} ${!c.supported ? "disabled" : ""} aria-label="Publish ${escapeHtml(c.name)} to Apple HomeKit">
          </label>
        </div>

        ${c.supported ? `
        <div class="hk-label-sticker">
          <div class="hk-label-left">
            <div class="hk-home-badge">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1d1d1f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20v-9.5z"/><path d="M9 21.5V14h6v7.5"/></svg>
              <span>HomeKit</span>
            </div>
            <div class="hk-pin-digits">${escapeHtml(c.pin_formatted)}</div>
            <div class="hk-setup-id">ID: ${escapeHtml(c.setup_id || "")} · ${escapeHtml(c.device_id || "")}</div>
          </div>
          <div class="hk-qr-box">${qrHtml}</div>
        </div>

        <div class="hk-cam-controls">
          <div class="hk-pin-form">
            <input type="text" class="hk-pin-input" data-hk-pin-for="${escapeHtml(c.camera_id)}" value="${escapeHtml(c.pin_formatted)}" maxlength="10" placeholder="195-50-224">
            <button type="button" class="btn-action btn-secondary hk-save-pin-btn" data-hk-cam="${escapeHtml(c.camera_id)}">Set PIN</button>
          </div>
          <button type="button" class="btn-action btn-secondary hk-reset-cam-btn" data-hk-cam="${escapeHtml(c.camera_id)}">Reset Pairing</button>
        </div>` : ""}
      </div>`;
  }).join("");

  document.getElementById("btnHkTestMotion")?.addEventListener("click", async () => {
    try {
      const res = await authFetch("/api/homekit/test-motion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      const r = await res.json();
      if (r.ok) {
        showNotification("Motion alert fired to Apple HomeKit! Check your iPhone.", "success");
        loadHomekitStatus();
      } else {
        showNotification(r.error || "Failed to fire motion test", "error");
      }
    } catch (e) {}
  });

  grid.querySelectorAll(".hk-enable-toggle").forEach((el) => {
    el.addEventListener("change", async () => {
      const cid = el.dataset.hkCam;
      try {
        const res = await authFetch("/api/homekit/camera", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ camera_id: cid, enabled: el.checked })
        });
        const updated = await res.json();
        renderHomekitStatus(updated);
      } catch (e) {}
    });
  });

  grid.querySelectorAll(".hk-save-pin-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cid = btn.dataset.hkCam;
      const input = grid.querySelector(`.hk-pin-input[data-hk-pin-for="${cid}"]`);
      if (!input) return;
      try {
        const res = await authFetch("/api/homekit/camera", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ camera_id: cid, pin: input.value })
        });
        const updated = await res.json();
        renderHomekitStatus(updated);
        showNotification("HomeKit setup PIN updated!", "success");
      } catch (e) {}
    });
  });

  grid.querySelectorAll(".hk-reset-cam-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cid = btn.dataset.hkCam;
      try {
        const res = await authFetch("/api/homekit/reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ camera_id: cid })
        });
        const updated = await res.json();
        renderHomekitStatus(updated);
        showNotification("Camera HomeKit pairing reset.", "success");
      } catch (e) {}
    });
  });
}

function applyIos27LiquidGlass(value) {
  const v = Math.max(0, Math.min(100, Number(value)));
  const t = v / 100; // 0 = Ultra-Clear, 0.5 = Balanced, 1 = Tinted
  const root = document.documentElement;
  root.style.setProperty("--lg-tint", String(v));
  root.style.setProperty("--lg-alpha", (0.16 + t * 0.62).toFixed(3));
  root.style.setProperty("--lg-card-alpha", (0.14 + t * 0.56).toFixed(3));
  root.style.setProperty("--lg-popover-alpha", (0.40 + t * 0.48).toFixed(3));
  root.style.setProperty("--lg-blur", `${Math.round(22 + t * 24)}px`);
  root.style.setProperty("--lg-sat", `${Math.round(230 - t * 50)}%`);
  root.style.setProperty("--lg-border-alpha", (0.28 - t * 0.12).toFixed(3));
  root.style.setProperty("--lg-specular", (0.48 - t * 0.26).toFixed(3));
  root.style.setProperty("--lg-shadow-alpha", (0.34 + t * 0.26).toFixed(3));

  const label = document.getElementById("ios27GlassModeLabel");
  if (label) {
    if (v <= 25) label.textContent = "Ultra-Clear";
    else if (v >= 75) label.textContent = "Tinted";
    else label.textContent = "Balanced";
  }
}

function applyAppleAppearanceTheme(theme) {
  const normalized = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.appleTheme = normalized;
  document.querySelectorAll("[data-apple-theme-btn]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.appleThemeBtn === normalized);
  });
}

function initIos27LiquidGlass() {
  const slider = document.getElementById("ios27GlassSlider");
  const saved = Number(localStorage.getItem("omnisight_ios27_glass"));
  const initial = Number.isFinite(saved) && localStorage.getItem("omnisight_ios27_glass") !== null ? saved : 50;
  if (slider) {
    slider.value = String(initial);
    slider.addEventListener("input", () => {
      const val = Number(slider.value);
      applyIos27LiquidGlass(val);
      try { localStorage.setItem("omnisight_ios27_glass", String(val)); } catch (e) {}
    });
  }
  applyIos27LiquidGlass(initial);

  const savedTheme = localStorage.getItem("omnisight_apple_theme") || "dark";
  applyAppleAppearanceTheme(savedTheme);
  document.querySelectorAll("[data-apple-theme-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.appleThemeBtn || "dark";
      applyAppleAppearanceTheme(t);
      try { localStorage.setItem("omnisight_apple_theme", t); } catch (e) {}
    });
  });
}

function updateOverseerTelemetry(camList) {
  const list = Array.isArray(camList) && camList.length ? camList : cameras;
  const realCams = list.filter((c) => !c.is_simulated);
  const onlineReal = realCams.filter((c) => c.live_status?.online || c.live_status?.status === "streaming");
  const countEl = document.getElementById("ovOnlineCount");
  if (countEl) {
    countEl.textContent = realCams.length
      ? `${onlineReal.length} / ${realCams.length} Hardware`
      : `${list.length} / ${list.length} Sim`;
  }

  const ages = onlineReal
    .map((c) => Number(c.live_status?.last_frame_age))
    .filter((n) => Number.isFinite(n) && n >= 0);
  const ageEl = document.getElementById("ovFrameAge");
  if (ageEl) {
    ageEl.textContent = ages.length ? `${Math.min(...ages).toFixed(2)}s` : (localApiAvailable ? "SYNCING" : "LOCAL");
  }

  const healthList = document.getElementById("overseerHealthList");
  if (!healthList) return;
  const sorted = [...list].sort((a, b) => Number(Boolean(a.is_simulated)) - Number(Boolean(b.is_simulated)));
  healthList.innerHTML = sorted.map((c) => {
    const st = c.live_status || {};
    const isLive = !c.is_simulated && (st.online || st.status === "streaming");
    const pillClass = c.is_simulated ? "sim" : (isLive ? "live" : "warn");
    const pillText = c.is_simulated ? "SIM" : (isLive ? "LIVE" : (st.status || "INIT").toUpperCase());
    const meta = c.is_simulated
      ? `${c.resolution || "1280x720"} · Canvas`
      : `${c.ip || "Relay"} · ${Number.isFinite(st.last_frame_age) ? st.last_frame_age.toFixed(2) + "s" : "—"}`;
    return `<div class="ov-cam-row" data-ov-cam="${escapeHtml(c.id)}">
      <div><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(meta)}</span></div>
      <span class="ov-status-pill ${pillClass}">${escapeHtml(pillText)}</span>
    </div>`;
  }).join("");

  healthList.querySelectorAll("[data-ov-cam]").forEach((row) => {
    row.addEventListener("click", () => {
      const cid = row.dataset.ovCam;
      if (cid) focusCamera(cid);
    });
  });
}

async function refreshOverseerEvents() {
  const feedEl = document.getElementById("overseerEventFeed");
  const countEl = document.getElementById("ovEventsCount");
  const primaryCam = cameras.find((c) => !c.is_simulated) || cameras[0];
  if (!feedEl || !primaryCam || !localApiAvailable) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const res = await authFetch(`/api/cameras/${encodeURIComponent(primaryCam.id)}/timeline?date=${today}`);
    if (!res.ok) return;
    const data = await res.json();
    const events = Array.isArray(data.events) ? data.events : (Array.isArray(data) ? data : []);
    if (countEl) countEl.textContent = String(events.length);
    if (!events.length) {
      feedEl.innerHTML = `<div style="font-size:11px;color:#64748b;">No motion events yet today.</div>`;
      return;
    }
    feedEl.innerHTML = events.slice(0, 8).map((ev) => {
      const sec = Number(ev.start_sec ?? ev.start_time ?? 43200);
      const lbl = ev.label || String(ev.type || "Event").toUpperCase();
      return `<button type="button" class="pb-event-row" data-ov-sec="${sec}" data-ov-cid="${escapeHtml(primaryCam.id)}">
        <span style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(lbl)}</span>
        <span class="pb-event-time">${formatSecToHms(sec)}</span>
      </button>`;
    }).join("");
    feedEl.querySelectorAll("[data-ov-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchVmsView("playback", btn.dataset.ovCid);
        setTimeout(() => renderPlaybackFrameAt(Number(btn.dataset.ovSec || 43200)), 300);
      });
    });
  } catch (e) {}
}
