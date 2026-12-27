# ✦ OmniSight-NVR

> **The Universal Multi-Vendor CCTV & IP Camera Surveillance Hub**  
> *Crafted with an Apple-grade Cupertino frosted-glass aesthetic. Unifying Hikvision DVRs, Dahua XVRs, Xiongmai Chinese CCTV boxes, analog BNC cameras, and ONVIF streams under one web dashboard.*

🌐 **Live GitHub Pages Web App:** [https://mikoyae-ai.github.io/OmniSight-NVR/](https://mikoyae-ai.github.io/OmniSight-NVR/)

---

## 👁️ The Problem OmniSight Solves

Whether you are running **analog CCTV cameras** wired via coaxial BNC cables into a DVR box or older **IP surveillance cameras**:
- **Hikvision CCTV DVRs / TurboHD** demand *iVMS-4200* or *Hik-Connect*.
- **Dahua XVR / DVRs** demand *SmartPSS* or *DMSS*.
- **Generic Chinese CCTV DVRs & Cameras** (Xiongmai / HiSilicon / Sofia chipsets) force you to use outdated Windows *CMS* software, sketchy cloud apps (*XMeye*, *V380*, *Yoosee*), or broken Internet Explorer ActiveX plugins.
- **Abandoned Camera Firmware**: Millions of older cameras refuse to load in Chrome or Firefox, demanding 32-bit Internet Explorer.

**OmniSight-NVR** completely eliminates Internet Explorer, Microsoft Edge, and vendor bloatware. It features an Apple-inspired frosted glass interface, community-driven **OpenIPC** firmware integration, and direct hardware control without plugins.

---

## ⚡ Key Highlights

- **🔐 Multi-Account Gate & Smart Tunnel Routing**: Owner sign-in automatically routes to your dedicated Raspberry Pi / local relay tunnel, while other accounts remain isolated and choose their own Cloudflare tunnel, custom LAN IP hub, or standalone browser mode.
- **⚡ True Live Chunked MJPEG Streaming**: HTTP/1.1 chunked multipart streaming with a browser-native `ReadableStream` decoder and stall watchdog keeps video moving smoothly in real time across both local LAN and Cloudflare Edge tunnels.
- **🍓 Best-Practice Dedicated Local Tunnel Machine**: Run a low-power local device (such as a Raspberry Pi 3) purely as a lightweight local tunnel relay (`scripts/tunnel_only.sh` + `deploy/omnisight-tunnel.service`) — zero FFmpeg/transcoding load on the Pi while keeping your LAN cameras reachable remotely.
- **📡 Upcoming 4G/5G Cellular Camera Support (In Progress)**: We are actively working to bring standalone 4G/5G SIM-based cellular cameras (behind carrier-grade NAT / CGNAT) into OmniSight-NVR alongside Wi-Fi and wired CCTV cameras.
- ** Apple Cupertino Aesthetic**: Designed with San Francisco typography, frosted glassmorphism (`backdrop-filter: blur(28px)`), refined segmented matrix controls, and Apple Home-inspired camera cards.
- ** OpenIPC Community Firmware Directory**: Direct firmware discovery and guides for **OpenIPC** (openipc.org) and **Thingino**. Replace closed-source Chinese camera firmware on HiSilicon, Xiongmai XM530, Ingenic T31, and SigmaStar chips with 100% open-source Linux, WebRTC video, and root SSH.
- **⚙️ Zero-IE / Zero-Edge Direct Camera Control**: Change hardware parameters (reboot, day/night IR-cut filter, time sync, OSD rename) directly via native HTTP ISAPI & CGI commands without ever launching Microsoft Edge or Internet Explorer.
- **CCTV DVR Multi-Channel Bulk Importer**: Have an 8-channel or 16-channel Hikvision or Chinese CCTV DVR box? Enter the DVR IP and provision all BNC coaxial camera channels into your web matrix simultaneously in seconds!
- **In-Browser LAN Subnet Scanner**: Runs directly on GitHub Pages using browser-native probes to discover active cameras on your home network without any backend!
- **Universal Protocol Ingestion**: RTSP streams, ONVIF Profile S, direct HTML5 snapshot polling, HTTP/MJPEG, and procedural CCTV test streams.
- **Ultra-Lean Zero-Dependency Core**: The backend runs purely on vanilla Python 3 standard library and Pillow.
- **Responsive Surveillance Matrix**: Dynamic grid layouts (1×1 focus, 2×2 quad, 3×3, 4×4).
- **Virtual PTZ Joypad**: Tactile pan, tilt, and zoom controls.
- **Instant Snapshot Capture**: High-speed still capture with built-in gallery and timestamped archive.

---

## 🏛️ System Architecture

```mermaid
flowchart TD
    subgraph AnalogCCTV["Analog CCTV Systems (Coaxial / BNC)"]
        BNC1["BNC Coax Cam 1-16"] --> HIK_DVR["Hikvision TurboHD DVR\n(RTSP 554 / ISAPI 8000)"]
        BNC2["BNC Coax Cam 1-16"] --> XM_DVR["Chinese AHD/TVI DVR\n(Xiongmai CMS 34567 / RTSP)"]
        BNC3["BNC Coax Cam 1-16"] --> DAH_DVR["Dahua XVR / DVR\n(TCP 37777 / RTSP)"]
    end

    subgraph IPCCTV["Network CCTV & IP Cameras"]
        IPC_HIK["Hikvision IP Cams"]
        IPC_XM["Generic Chinese IP Cams"]
        IPC_TAPO["Tapo & Reolink Cams"]
    end

    subgraph Backend["OmniSight-NVR Core (Python)"]
        DVR_IMP["CCTV DVR Bulk Importer\n(Automated BNC Channel Provisioning)"]
        DISC["Network Discovery Engine\n(ONVIF WS-Discovery + Port Scanner)"]
        PRESETS["Vendor Presets Database\n(CCTV & DVR Signatures)"]
        STREAM["Stream Multiplexer & Transcoder\n(Multipart MJPEG / FFmpeg)"]
        CONFIG["Config & State Manager\n(cameras.json)"]
        REC["Snapshot & Media Vault"]
    end

    subgraph Frontend["Web Interface (HTML5 / JetBrains Mono / Cyber HUD)"]
        DASH["Live Surveillance Matrix\n(1x1, 2x2, 3x3, 4x4)"]
        PTZ["Virtual PTZ Controller"]
        DVR_MODAL["1-Click DVR Importer"]
        GALLERY["Snapshot Gallery"]
    end

    HIK_DVR --> STREAM
    XM_DVR --> STREAM
    DAH_DVR --> STREAM
    IPC_HIK --> STREAM
    IPC_XM --> STREAM
    IPC_TAPO --> STREAM

    DVR_IMP --> CONFIG
    STREAM --> DASH
    PTZ --> STREAM
    CONFIG --> DASH
    REC --> GALLERY
```

---

## 🚀 Quickstart

### Option 1: Direct Run (Zero Installation)

Requirements: Python 3.8+ with `Pillow` (already installed on most Linux distros).

```bash
# Clone the repository
git clone https://github.com/MikoYae-AI/OmniSight-NVR.git
cd OmniSight-NVR

# Launch the surveillance hub
./start.sh 8080
```

Open your browser at **`http://localhost:8080`**.

### Option 2: Docker / Docker Compose

```bash
cd docker
docker compose up -d
```

*(Note: Docker uses `network_mode: host` to enable local ONVIF UDP multicast discovery and low-latency RTSP streaming).*

### Option 3: Self-host on any machine (cross-platform)

The hub is pure Python standard library + Pillow + optional FFmpeg — it runs the same on
Linux, macOS, Windows, and Docker. Put it on whatever box sits on the same network as the
cameras (server, old laptop, mini PC, Raspberry Pi — nothing here is Pi-specific):

**Linux (Debian/Ubuntu/DietPi & friends)**
```bash
sudo apt install -y python3 python3-pil ffmpeg
git clone https://github.com/MikoYae-AI/OmniSight-NVR.git && cd OmniSight-NVR
./start.sh 8080
# run 24/7 as a service:
sudo cp deploy/omnisight.service /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemctl enable --now omnisight
```

**macOS**
```bash
brew install ffmpeg          # Pillow ships with most Python 3 installs, else: pip3 install Pillow
./start.sh 8080
```

**Windows**
```powershell
# Install Python 3.8+ from python.org, then:
pip install Pillow
python backend\server.py 8080
```
(`google-auth` is only needed if you enable Google login. On Debian bookworm install pip
packages inside a venv.)

**Tuning on low-power hosts (mini PCs, Raspberry Pi, etc.):**

- **Every camera in `data/cameras.json` starts a worker at boot** — including simulated
  ones, which render procedural frames with Pillow at their configured `fps`. Delete the
  demo/simulated cameras you don't need, or they will burn CPU on their own.
- **RTSP ingest = software H.264 decode + MJPEG re-encode.** On weak CPUs prefer the
  plugin-free HTTP MJPEG path for Hikvision (`/ISAPI/Streaming/channels/101/httpPreview`)
  — it needs no decoding at all — or use the **sub-stream** for RTSP
  (`/Streaming/Channels/102`) and keep `fps` around 10.
- Keep the host on the same subnet as the cameras and prefer wired networking.
- Snapshots/recordings write to `data/` — point it at durable storage if you record 24/7
  (matters especially on SD-card devices).

### 🔗 Hub Connector — link the hosted website to your hub (cross-platform)

The hosted dashboard ([GitHub Pages](https://mikoyae-ai.github.io/OmniSight-NVR/)) can
attach itself to any hub you run, on any OS — the **🔗 Hub** button opens the connector:
paste a hub URL and it becomes the website's backend.

| Connector path | URL to paste | Notes |
|---|---|---|
| Hub's own tunnel (recommended) | `https://xxxx.trycloudflare.com` | From the hub's **📶 4G Cloud** panel; needs `cloudflared` installed on the hub machine (free, no account) |
| Tailscale | `http://100.x.y.z:8080` | Open it directly in a browser tab instead of pasting (see below) |
| LAN | `http://192.168.x.x:8080` | Open it directly in a browser tab (see below) |

Two rules worth knowing:

1. **HTTPS pages can only call HTTPS hubs.** The GitHub Pages site is HTTPS, so the
   connector accepts `https://` tunnel URLs there. Plain `http://` LAN/Tailscale URLs
   still work perfectly — just open them directly in a tab: the hub serves the exact same
   dashboard with the backend underneath.
2. The connector URL is stored in `localStorage` (`omnisight_hub_url`) per browser; the
   **✂ Disconnect** button clears it. Quick-tunnel URLs change when the tunnel restarts —
   for a permanent connector use a named Cloudflare tunnel or Tailscale (both covered in
   *Remote Access* below).
3. **One-Click Deep Linking (`?hub=`)**: The hosted web app accepts a direct hub query parameter
   (e.g. `https://mikoyae-ai.github.io/OmniSight-NVR/?hub=https://xxxx.trycloudflare.com`),
   automatically binding to your backend and loading your cameras on launch without manual pasting.

#### Browser Local Network permission

On startup, the dashboard checks its same-origin `/api/status` when applicable, an explicitly
saved Hub URL, or `http://localhost:8080` when already running on a local origin or after
Local Network permission has been granted. Public HTTPS deployments do not fire unsolicited
loopback or plain-HTTP LAN camera requests on page load, avoiding unexpected or flickering
native permission prompts before you interact with the app. When connected to the Python NVR
hub, the server also returns `Access-Control-Allow-Private-Network: true` on preflight and
API responses for Private/Local Network Access compatibility.

A LAN scan from the standalone dashboard sends read-only HTTP probes only after **Run
Network Scan** is clicked. The app feature-detects the current
`local-network` permission name and the older `local-network-access` alias without
assuming a specific browser. When permission is not yet granted, the scanner dispatches a
**single initial probe** (`<subnet>.1`) first and waits for it to settle before scanning the
remaining hosts in small batches—so the browser raises one steady Local Network prompt
rather than 35 competing requests at once. If the prompt is still awaiting a response or was
dismissed (`prompt`), or if access is denied (`denied`), the scanner pauses or stops
immediately instead of re-triggering the prompt on every address.

Some browsers do not expose the same permission API or may block direct browser-to-camera
HTTP requests differently. If a direct scan or feed does not work, connect to a Local Hub:
discovery and stream ingestion then run on the server, avoiding browser-specific LAN/CORS
behavior. If access was blocked, allow local-network access for the site in browser settings
and retry. Public hosted pages need a secure context (HTTPS) in browsers that enforce this
permission.

#### Mixed content: why the browser blocks your cameras, and what actually works

The hosted dashboard is HTTPS; cameras, DVRs and the hub all answer on plain `http://`.
Every modern browser refuses to let an encrypted page pull frames from an unencrypted
device. This is **mixed content**, and it is the single most common reason a camera tile
shows `⚠️ Browser Blocked Direct HTTP`.

A frequent dead end: the advice to *click the padlock → Site settings → set **Insecure
content** to Allow*. That permission is **Chrome-only, per-site, and often hidden**. It
does not exist in Safari at all, and Firefox/Zen never had it.

| Browser | Is there an "Insecure content" site setting? | What to do instead |
|---|---|---|
| **Safari** (macOS) | ❌ No — Safari gives no user-facing override | Open the hub URL directly, or use an https tunnel. With **Settings → Advanced → Show features for web developers**, `Develop → Website Settings…` exposes an *Insecure Content* entry in *some* releases only |
| **Safari** (iOS/iPadOS) | ❌ No override exists | Hub URL or https tunnel — this is the only path |
| **Zen Browser** / **Firefox** | ❌ No site permission (the old shield menu is Tracking Protection now) | `about:config` → `security.mixed_content.upgrade_display_content` = `false` **and** `security.mixed_content.block_active_content` = `false`. Global, not per-site |
| **Chrome / Edge / Brave / Vivaldi / Arc** | ⚠️ Yes, but frequently absent from the padlock popover | Go straight to `chrome://settings/content/insecureContent` (`edge://`, `brave://`… in forks) and add the site under *Allowed to show insecure content*, or open `chrome://settings/content/siteDetails?site=<your-page-origin>` |

Two details that trip people up even when the toggle is found:

- **Firefox 127+ / Zen silently rewrite http images and video to https and block them
  when the upgrade fails** (`security.mixed_content.upgrade_display_content`, on by
  default). So `block_active_content` alone is *not* enough for camera snapshots — that
  pref is the one that matters here.
- **Chrome 84+ does the same auto-upgrade for images**, and several Chromium forks ignore
  the per-site allow when the target is a bare IP address (`http://192.168.1.64`).

Because of that, the two fixes that work everywhere, with no browser settings at all:

1. **Open the hub directly** — `http://localhost:8080`, or `http://192.168.x.x:8080` from
   another device. The hub serves this exact dashboard, so page and cameras share one
   origin and nothing is mixed. Bookmark it.
2. **Give the hub an https address** and paste it into **🔗 Hub**: the hub's own
   Cloudflare quick tunnel (**📶 4G Cloud** panel → `https://xxxx.trycloudflare.com`),
   `tailscale funnel 8080 on`, or a reverse proxy (Caddy / nginx / Traefik) with a real
   certificate. Avoid self-signed certs — Safari rejects them outright, trading one block
   for another.

If you do force a browser override, remember it applies to **every** tab and weakens all
of them; reset the prefs when you are done. With a Local Hub connected, none of this
matters: discovery and frame ingest happen server-side, which is why connecting a hub
sidesteps mixed content *and* CORS in one move.

#### Signing in through the connector (remembered logins)

The connector also takes an optional **username + password**. On Connect, the website
signs in against the hub (`POST /api/auth/login`) and stores only the returned **session
token** — never the password — so the site remembers you across visits:

- **Remember me** checked → token kept in `localStorage` (survives browser restarts).
- Unchecked → token kept in `sessionStorage` (forgotten when the tab closes).

No extra database is needed for this: hub user accounts already live in
`data/cameras.json` (salted password hashes, default account `admin` — **change the
default password via 🔑 Password after first login**), and sessions last 24 h or until the
hub restarts, after which the site simply asks you to sign in again. (If you ever want a
real database, Python's built-in `sqlite3` is the natural zero-install upgrade path, but
at NVR scale the JSON store is fine.)

---

## 📋 Universal Camera Compatibility Matrix (40+ Brands & Standards)

OmniSight-NVR supports virtually every surveillance camera and video source on the market:

| Category | Brands / Standards Supported | Protocols & Detection | Signature Ports |
|---|---|---|---|
| **Mainstream Commercial** | **Hikvision**, **Dahua**, **Amcrest**, **Uniview (UNV)**, **Axis (VAPIX)**, **Hanwha (Wisenet)**, **Bosch**, **Sony (IPELA)**, **Panasonic**, **Vivotek** | RTSP TCP/UDP, ISAPI, CGI, ONVIF Profile S/G/T | 554, 80, 8000, 37777 |
| **Consumer Smart Security** | **TP-Link Tapo & Kasa**, **Reolink**, **Wyze**, **Eufy**, **Foscam**, **Tuya / Smart Life**, **Yoosee**, **V380 Pro**, **V360 Pro**, **SriHome**, **UniFi Protect**, **D-Link**, **Milesight**, **Mobotix** | RTSP, ONVIF, Two-Way Talkback, P2P/NAS LAN RTSP | 554, 2020, 8000, 8899, 7447 |
| **CCTV DVR / XVR / NVR** | **Hikvision TurboHD**, **Dahua XVR**, **Amcrest DVR**, **Uniview NVR**, **Xiongmai CMS DVR**, **ZOSI / Lorex** | Multi-channel BNC Coaxial Bulk Ingestion | 554, 34567, 37777 |
| **Chinese White-Label OEM** | **Xiongmai (XM / Sofia)**, **GatoCam**, **Anran**, **Jovision**, **TVT**, **Tiandy**, **Sunell**, **Longse**, **Cantonk**, **Wansview**, **SV3C**, **Dericam**, **Ctronics** | HiSilicon/Goke/XM530, Zero-IE Snapshot Polling, OpenIPC | 554, 34567, 8899 |
| **DIY & Embedded** | **ESP32-CAM**, **Raspberry Pi (libcamera / mjpg-streamer)**, **IP Webcam (Android)** | HTTP Multipart MJPEG, HLS, WebRTC | 80, 81, 8080, 4747 |
| **System Webcams & Nodes** | **Local USB Webcams (DirectShow / V4L2)**, **📱 Browser Camera Nodes** | USB UVC, Browser `getUserMedia` HTML5 Ingestion | `webcam://0`, `node://id` |
| **Generic Protocols** | **ONVIF Profile S**, **Custom RTSP (TCP & UDP)**, **RTMP Live Streams**, **HTTP HLS (.m3u8)** | FFmpeg Multiplexer with Auto-Transport Fallback | Custom |

### ⚡ Universal Connection Prober & Diagnostic
OmniSight includes an intelligent low-latency connection prober (`POST /api/cameras/probe`). It issues raw TCP RTSP `DESCRIBE` handshakes, tests snapshot URIs, extracts SDP video/audio codecs (H.264, H.265/HEVC, AAC), determines network latency, and automatically recommends the optimal connection mode for your camera.

### 📱 Browser Camera Node (Stream Phone or Laptop into Matrix)
Transform any smartphone, iPad, tablet, or laptop into a live wireless CCTV camera node. With one click on **"📱 Camera Node"**, your device captures video via HTML5 `getUserMedia` and streams it directly into the OmniSight surveillance matrix at 1080p/720p.

---

## 🧩 Hikvision: "Please install WebComponents.exe" (and similar IE plugins)

Hikvision's own web UI asks for **WebComponents.exe** — an Internet Explorer ActiveX
control — on the DS-2CD, ColorVu, AcuSense, TurboHD and most other Hikvision families.
You do **not** need it, and you do not need Internet Explorer. That plugin talks to the
camera over plain HTTP (ISAPI with Digest auth); OmniSight talks to the same interface.

Plugin-free Hikvision sources, all used automatically:

| Source | URL | Notes |
|---|---|---|
| **Live MJPEG** | `http://<ip>/ISAPI/Streaming/channels/101/httpPreview` | Continuous multipart video at full framerate — exactly what WebComponents.exe consumed |
| Still image | `http://<ip>/ISAPI/Streaming/channels/101/picture` | Used when MJPEG is unavailable |
| Older firmware | `http://<ip>/PSIA/Streaming/channels/101/picture` | PSIA API, pre-ISAPI models |
| Legacy path | `http://<ip>/Streaming/Channels/101/picture` | Early firmware before `/ISAPI` |
| RTSP | `rtsp://<ip>:554/Streaming/Channels/101` | Native stream, with `102` for sub-stream |

`101` = channel 1 main stream (`102` = sub-stream; channel 2 = `201`, and so on).

**If you want to check this yourself:** open `http://<camera-ip>/ISAPI/Streaming/channels/101/picture`
in Chrome, Firefox or Safari and sign in with the camera username/password. You get a
still image — no plugin prompt, no ActiveX, no IE. That same URL is what OmniSight polls.

Order of preference in OmniSight: RTSP via FFmpeg when available → ISAPI/PSIA MJPEG
(plugin-free, no FFmpeg needed) → ISAPI/PSIA snapshots → clear HUD message if the
credentials or network are wrong. Digest authentication is fully supported, which is
mandatory on Hikvision firmware.

The same applies to Dahua/Amcrest (**webplugin.exe**, replaced by `/cgi-bin/mjpg/video.cgi`
and `/cgi-bin/snapshot.cgi`) and other ActiveX-era plugins.

---

## 🧩 Cameras That "Require Internet Explorer" (ActiveX-only CCTV)

Many older DVR boxes and Chinese OEM cameras have no usable video path outside their
ActiveX control: the web UI shows a plugin download, and the RTSP port stays open with
no working stream path. OmniSight drives these cameras through the one interface they
*do* expose — a raw JPEG endpoint — and polls it at framerate in pure HTML5.

How it works (no Internet Explorer, no plugin, no ActiveX):

1. Pick the vendor **"Legacy Camera (Requires Internet Explorer / ActiveX)"** when adding
   the camera. Snapshot polling is enabled automatically and RTSP is not assumed.
2. OmniSight probes the camera's known still-image endpoints
   (`/webcapture.jpg?command=snap&channel=N`, `/snapshot.jpg`, `/cgi-bin/snapshot.cgi`,
   `/ISAPI/Streaming/channels/101/picture`, `/onvif-http/snapshot?Profile_1`, and more),
   including the ActiveX-style query strings that bare paths fail to answer.
3. The first endpoint that returns a real JPEG becomes the camera's source and is stored
   on the camera config (`snapshot_url`), so it survives restarts.
4. Basic **and** Digest authentication are supported, so password-protected cameras work.

Frames are fetched **by the NVR server**, not by your browser. That matters because a
browser on an HTTPS page (e.g. GitHub Pages) is blocked from calling `http://192.168.x.x`
by mixed-content and CORS rules — routing through the server sidesteps both.

If a legacy camera still shows an amber "auto-detecting snapshot endpoint" HUD, the endpoints
it tried did not return a JPEG. Check the camera's web UI in a browser, then paste the
working image path into **Edit Camera → Stream URL** (or set `snapshot_url`) and it will be
used verbatim.

---

## 🩺 Camera Troubleshooting (Why is a camera not working?)

Every camera card shows a real status dot driven by live telemetry, not by the static
config value:

| Dot | Status | Meaning | Typical cause |
|---|---|---|---|
| 🟢 | `streaming` | Frames are arriving from the camera | — |
| 🟡 | `connecting` / `reconnecting` | Ingest worker is retrying | Wrong IP/port/password, camera offline, network blocked, or no FFmpeg for RTSP |
| 🔴 | `error` | Ingestion cannot run at all | FFmpeg missing and the camera exposes no snapshot CGI |

How a camera is ingested (in priority order):

1. `webcam://` / USB → DirectShow / V4L2 capture.
2. `node://` → Browser Camera Node ingestion.
3. **ActiveX / "requires IE" cameras** → HTTP ingestion with automatic endpoint discovery
   (see the sections above). These are never assumed to have a usable RTSP path.
4. **Real network URL** (`rtsp://`, `rtsps://`, `rtmp://`, `*.m3u8`) → FFmpeg ingest with
   automatic TCP → UDP → HTTP transport fallback. This now applies even if the camera still
   has an old `is_simulated` flag set — a real source URL always wins.
5. If FFmpeg is missing, or RTSP keeps failing, and the vendor exposes a plugin-free HTTP
   source (Hikvision ISAPI `httpPreview`, Dahua `/cgi-bin/mjpg/video.cgi`, XM/ISAPI
   snapshots, …) → **continuous MJPEG first, then snapshot polling** takes over.
6. `sim://` (or no source URL at all) → procedural simulator.

Checks worth running when a camera misbehaves:

```bash
# Is FFmpeg available? RTSP/RTMP/HLS ingestion needs it.
curl -s http://localhost:8080/api/status | grep ffmpeg

# What is this camera actually doing right now?
curl -s -H "Authorization: Bearer <token>" http://localhost:8080/api/cameras/<id>/status
```

- **The host running OmniSight must be able to reach the camera.** Cameras on `192.168.x.x`
  are only reachable from the machine on that LAN — a hosted/cloud instance cannot see them.
- Run the built-in prober (`POST /api/cameras/probe`) to check ports, RTSP `DESCRIBE`,
  codecs, and whether the credentials actually authenticate.
- Credentials are trimmed automatically on save, so a stray space in a username
  (`"admin "`) can no longer break every authentication attempt.
- Editing a camera restarts its ingest worker immediately — no server restart required.

---

## 📡 REST API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/status` | System health, uptime, and ffmpeg status |
| `GET` | `/api/cameras` | List configured cameras with live status telemetry, active layout, and groups |
| `POST` | `/api/cameras` | Register a new camera (auto-constructs URLs from vendor presets) |
| `PUT` | `/api/cameras/{id}` | Update existing camera configuration |
| `DELETE` | `/api/cameras/{id}` | Delete a camera |
| `GET` | `/api/cameras/{id}/status` | **Real** live camera state (`streaming`, `connecting`, `reconnecting`, `error`) + last frame age |
| `GET` | `/api/cameras/{id}/stream` | Live multipart/x-mixed-replace MJPEG video feed |
| `GET` | `/api/cameras/{id}/snapshot` | Fetch single frame JPEG still |
| `POST` | `/api/cameras/{id}/ptz` | Pan/Tilt/Zoom action + Hardware dispatch (Hikvision ISAPI, Dahua CGI, Axis, Foscam) |
| `POST` | `/api/cameras/{id}/talk` | Live two-way intercom microphone audio chunk ingestion |
| `POST` | `/api/cameras/{id}/control` | Smart camera controls (Night vision, Siren, Intercom toggle, Auto-Tracking) |
| `GET` | `/api/cameras/{id}/timeline` | 24-Hour historical event markers (Motion, Smart AI, Vehicle, Doorbell) |
| `GET` | `/api/cameras/{id}/playback` | Video scrubbing & historical playback frame streaming |
| `POST` | `/api/cameras/probe` | **Universal Camera Prober**: Tests ports, RTSP DESCRIBE, snapshot URI, and codecs |
| `GET` | `/api/system/webcams` | Enumerate local host USB webcams (DirectShow / V4L2) |
| `POST` | `/api/cameras/{id}/ingest` | **Browser Camera Node**: Ingest live base64 JPEG frames from browser devices |
| `POST` | `/api/dvr/import` | CCTV DVR Multi-channel BNC bulk importer |
| `GET` | `/api/presets` | Get full database of 40+ camera brand presets, ports, and quirks |
| `POST` | `/api/presets/generate` | Calculate RTSP stream URL based on vendor syntax |
| `GET` | `/api/discovery/scan` | Broadcast ONVIF WS-Discovery probe & scan LAN subnet |
| `GET` | `/api/snapshots` | List captured snapshot images |
| `POST` | `/api/snapshots/capture` | Capture and save a snapshot to storage vault |
| `DELETE` | `/api/snapshots/{filename}` | Delete a snapshot file |
| `POST` | `/api/layout` | Persist grid layout (`1x1`, `2x2`, `3x3`, `4x4`) |

---

## 🌐 Remote Access & Multi-Network Setup (Connecting From Outside Home)

> **⭐ Best Practice — Use a Dedicated Local Machine as Your Local Tunnel Relay:**
> For the most reliable, lowest-latency, and lowest-wattage setup, **it is best to have a dedicated local machine on your home network act purely as a local tunnel** (for example, an old Raspberry Pi 3, Raspberry Pi Zero 2 W, or mini PC).
>
> Instead of running heavy FFmpeg video transcoding on a low-power/low-wattage Raspberry Pi, let your main NVR host handle video decoding while the local tunnel machine runs **only** [`scripts/tunnel_only.sh`](scripts/tunnel_only.sh) (`deploy/omnisight-tunnel.service`):
> - Forwards both a zero-CPU LAN TCP relay (`:8080`) and an outbound Cloudflare Tunnel directly to your NVR hub.
> - Consumes ~35 MB RAM and minimal wattage — safe even on constrained power supplies.
> - Auto-syncs the active tunnel URL to `data/active_tunnel.json` on reboot so your owner account reconnects automatically with zero router port forwarding.
>
> ```bash
> # On your dedicated local tunnel machine (e.g. Raspberry Pi):
> sudo cp deploy/omnisight-tunnel.service /etc/systemd/system/omnisight-tunnel.service
> # Set OMNISIGHT_RELAY_IP (your Pi's LAN IP) and OMNISIGHT_TARGET_HOST (your NVR host IP)
> sudo systemctl daemon-reload && sudo systemctl enable --now omnisight-tunnel
> ```

When you are away from home or connected to a different Wi-Fi network (cellular, work Wi-Fi, etc.), direct local IP addresses (like `192.168.1.x`) are unreachable. Here are the **3 best ways** to access your home OmniSight-NVR hub and cameras remotely:

---

### Option 1: Mesh VPN with Tailscale or WireGuard (⭐ Recommended)

A mesh VPN creates a secure, encrypted peer-to-peer virtual private network between your devices without opening ports on your home router.

1. **Install Tailscale** on the computer/Raspberry Pi running OmniSight-NVR at home, and on your remote phone/laptop.
2. **Enable Tailscale Subnet Router** (optional) on your home server so you can access your home IP camera subnets directly:
   ```bash
   sudo tailscale up --advertise-routes=192.168.1.0/24
   ```
3. Connect your remote device to Tailscale. You can now access your OmniSight dashboard using its Tailscale IP (e.g., `http://100.x.y.z:8080`) or local home IP (`192.168.1.x:8080`) as if you were connected to your home Wi-Fi!

---

### Option 2: Cloudflare Tunnel (Zero Trust)

Expose your local OmniSight-NVR dashboard securely to a custom web domain (e.g., `nvr.yourdomain.com`) over HTTPS with SSL and authentication:

1. Install `cloudflared` on your home server running OmniSight-NVR.
2. Authenticate and create a tunnel pointing to your local OmniSight server (`http://localhost:8080`):
   ```bash
   cloudflared tunnel create omnisight
   cloudflared tunnel run --url http://localhost:8080 omnisight
   ```
3. Add Cloudflare Access policies to restrict access to authorized email logins or 2FA.

---

### Option 3: Port Forwarding + Dynamic DNS (DDNS)

Direct router port forwarding allows direct connection to your home public IP:

1. **Configure DDNS**: Use a provider like No-IP or DuckDNS to map your home WAN IP to a hostname (e.g., `myhome.duckdns.org`).
2. **Port Forwarding**: In your home router settings, forward WAN port `8080` (or a custom high port like `8443`) to your local NVR server IP (`192.168.1.x:8080`).
3. **Security Precaution**: Ensure OmniSight-NVR session authentication is enabled and use strong passwords when exposing ports directly to the public internet.

---

## 📶 4G / 5G SIM-Card Cameras & App-Only Wi-Fi Cameras (Zero Web UI)

OmniSight VMS 5.0 includes a dedicated **4G/5G & App Cams** integrator studio (`#vmsViewCellular`) alongside **Live View**, **Playback**, and the **7-Section Camera Configuration Center** (*Local, System, Network, Voice/Audio, Image, Event, Storage*):

- **4G / 5G SIM-Card Cameras (`POST /api/cameras/register-cellular` + `POST /api/cameras/{id}/push?key=<stream_key>`):**
  - **CGNAT-Proof Outbound Cloud Push:** Generates a private stream-key authenticated HTTPS Push URL through your local tunnel relay so standalone 4G/5G solar & SIM cameras (behind mobile carrier NAT) can push live JPEG frames directly into OmniSight with zero port forwarding.
  - **4G VPN / Tailscale Mesh:** Connect 4G/5G routers and SIM cameras via their private VPN/Tailscale IP (`100.x.y.z`).
  - **SIM P2P UID / Bridge:** Register cloud-only 4G SIM cameras (Reolink Go, V380 4G, Tuya 4G, EZVIZ 4G) via Device UID + local `go2rtc` / `neolink` bridge streams.
  - *Note:* We are continuing to expand native adapters to make even more 4G/5G cellular camera chipsets work directly with this project!
- **App-Only Wi-Fi Cameras With No Web Address (`POST /api/cameras/app-connect`):**
  - Guided zero-web-UI connector and hidden-port prober for **12 mobile-app-only camera ecosystems**: **TP-Link Tapo/Kasa, EZVIZ, Imou Life, V380 Pro, V360 Pro, Yoosee, Tuya/Smart Life, ICSee/XMEye, Wyze, eufy Security, SriHome, and Reolink**—auto-discovering hidden RTSP/ONVIF ports (`554`, `2020`, `8554`, `8899`, `34567`, `37777`) and showing exact app unlock steps.

---

## 🛠️ Hardware Transcoding (Optional)

OmniSight includes a built-in simulation and HTTP MJPEG parser that runs with **zero dependencies**.

For ingesting raw RTSP H.264/H.265 feeds from physical hardware, install `ffmpeg`:
```bash
# Debian / Ubuntu / Mint
sudo apt install -y ffmpeg

# Arch Linux
sudo pacman -S ffmpeg
```
When `ffmpeg` is detected, OmniSight automatically taps into hardware-accelerated demuxing.

---

## 📜 License

MIT License © 2026 [MikoYae-AI](https://github.com/MikoYae-AI)
