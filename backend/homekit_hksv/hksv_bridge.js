#!/usr/bin/env node
/**
 * OmniSight-NVR — Full Apple HomeKit Pro & HomeKit Secure Video (HKSV) Bridge
 *
 * Includes ALL native Apple HomeKit Camera features:
 *  1. Zero-latency Live H.264 Baseline SRTP video (-vcodec copy through Pi 3 RTSP relay)
 *  2. HomeKit Secure Video (HKSV): fMP4 pre-buffer ring (4s) + live motion recording
 *     for Apple iCloud+ Timeline, Person/Animal/Vehicle/Package AI, Activity Zones & Face Recognition
 *  3. Real Hardware Motion Sensor & Occupancy Sensor (Hikvision ISAPI alertStream PIR + VMD)
 *     + manual HTTP trigger (/trigger-motion) for instant testing
 *  4. Two-Way Audio Intercom (Microphone + Speaker + SRTP return audio to Hikvision ISAPI)
 *  5. Full CameraOperatingMode: Night Vision (live Hikvision IR-Cut ISAPI), Privacy Active,
 *     Event/Periodic Snapshots, Recording Audio Active, Camera Status Indicator Light
 *  6. Instant Snapshots via Raspberry Pi go2rtc relay / Hikvision ISAPI
 */

"use strict";

const { spawn } = require("child_process");
const crypto = require("crypto");
const dgram = require("dgram");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { URL } = require("url");

const hap = require("hap-nodejs");
const {
  Accessory,
  AudioBitrate,
  AudioRecordingCodecType,
  AudioRecordingSamplerate,
  AudioStreamingCodecType,
  AudioStreamingSamplerate,
  CameraController,
  Categories,
  Characteristic,
  H264Level,
  H264Profile,
  HAPStorage,
  MediaContainerType,
  SRTPCryptoSuites,
  Service,
  StreamRequestTypes,
  VideoCodecType,
  uuid,
} = hap;

// ── Configuration ──────────────────────────────────────────────────────────
const DATA_DIR = process.env.OMNISIGHT_DATA_DIR || path.resolve(__dirname, "../../data");
const PERSIST_DIR = path.join(DATA_DIR, "homekit_hksv_persist");
const STATE_FILE = path.join(DATA_DIR, "homekit_hksv_state.json");
const API_PORT = Number(process.env.OMNISIGHT_HKSV_API_PORT || 1985);
const HAP_PORT = Number(process.env.OMNISIGHT_HKSV_HAP_PORT || 51827);
const FFMPEG_BIN = process.env.OMNISIGHT_FFMPEG_BIN ||
  (fs.existsSync("/home/nimuthu/.local/bin/ffmpeg") ? "/home/nimuthu/.local/bin/ffmpeg" : "ffmpeg");
const PI_HOST = process.env.OMNISIGHT_PI_HOST || "192.168.1.7";

fs.mkdirSync(PERSIST_DIR, { recursive: true });
HAPStorage.setCustomStoragePath(PERSIST_DIR);

function loadCameraConfig() {
  const camFile = path.join(DATA_DIR, "cameras.json");
  let cam = null;
  try {
    const data = JSON.parse(fs.readFileSync(camFile, "utf8"));
    const cams = Array.isArray(data.cameras) ? data.cameras : [];
    cam = cams.find((c) => !c.is_simulated && (c.stream_url || c.ip)) || cams[0];
  } catch (e) {}

  const id = (cam && cam.id) || "cam-hikvision-13";
  const streamKey = id.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase();
  const ip = (cam && cam.ip) || "192.168.1.13";
  const username = (cam && cam.username) || "admin";
  const password = (cam && cam.password) || "";
  const directRtsp = (cam && cam.stream_url) || `rtsp://${username}:${encodeURIComponent(password)}@${ip}:554/Streaming/Channels/101`;
  // Route through Raspberry Pi 3 zero-latency RTSP relay when available
  const piRtsp = `rtsp://${PI_HOST}:8554/${streamKey}`;
  const piSnap = `http://${PI_HOST}:1984/api/frame.jpeg?src=${encodeURIComponent(streamKey)}`;
  const name = ((cam && cam.name) || "Hikvision Camera").replace(/\(Live\)/i, "").trim() + " Pro";

  return {
    id,
    streamKey,
    name,
    ip,
    username,
    password,
    // Pull directly from camera RTSP on LAN to eliminate extra Wi-Fi relay hops & minimize lag!
    rtspUrl: process.env.OMNISIGHT_HKSV_RTSP_URL || directRtsp,
    piRtspUrl: piRtsp,
    snapshotUrl: process.env.OMNISIGHT_HKSV_SNAP_URL || piSnap,
    pin: process.env.OMNISIGHT_HKSV_PIN || "482-91-635",
    mac: process.env.OMNISIGHT_HKSV_MAC || "A6:4C:91:20:7E:13",
    setupId: process.env.OMNISIGHT_HKSV_SETUP_ID || "HKSV",
  };
}

const CAM = loadCameraConfig();

// ── Minimal HTTP Digest Client for Hikvision ISAPI (IR-Cut, AlertStream, Two-Way Audio) ──
function parseDigestHeader(header) {
  const out = {};
  const re = /([a-zA-Z0-9_-]+)=(?:"([^"]+)"|([^,\s]+))/g;
  let m;
  while ((m = re.exec(header || "")) !== null) {
    out[m[1]] = m[2] !== undefined ? m[2] : m[3];
  }
  return out;
}

function md5(str) {
  return crypto.createHash("md5").update(str).digest("hex");
}

function buildDigestAuth(method, uri, username, password, challenge) {
  const realm = challenge.realm || "";
  const nonce = challenge.nonce || "";
  const qop = challenge.qop ? challenge.qop.split(",")[0].trim() : "";
  const cnonce = crypto.randomBytes(8).toString("hex");
  const nc = "00000001";
  const ha1 = md5(`${username}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const response = qop
    ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`);
  let hdr = `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`;
  if (qop) hdr += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
  if (challenge.opaque) hdr += `, opaque="${challenge.opaque}"`;
  return hdr;
}

function hikvisionIsapiRequest(method, urlPath, body = null, contentType = "application/xml") {
  return new Promise((resolve) => {
    const req1 = http.request(
      { host: CAM.ip, port: 80, path: urlPath, method, timeout: 4000 },
      (res1) => {
        res1.resume();
        if (res1.statusCode === 401 && res1.headers["www-authenticate"]) {
          const challenge = parseDigestHeader(res1.headers["www-authenticate"]);
          const auth = buildDigestAuth(method, urlPath, CAM.username, CAM.password, challenge);
          const headers = { Authorization: auth };
          const buf = body ? Buffer.from(body, "utf8") : null;
          if (buf) {
            headers["Content-Type"] = contentType;
            headers["Content-Length"] = buf.length;
          }
          const req2 = http.request(
            { host: CAM.ip, port: 80, path: urlPath, method, headers, timeout: 4000 },
            (res2) => {
              const chunks = [];
              res2.on("data", (c) => chunks.push(c));
              res2.on("end", () => resolve({ status: res2.statusCode, body: Buffer.concat(chunks) }));
            }
          );
          req2.on("error", () => resolve({ status: 0, body: Buffer.alloc(0) }));
          if (buf) req2.write(buf);
          req2.end();
        } else {
          resolve({ status: res1.statusCode, body: Buffer.alloc(0) });
        }
      }
    );
    req1.on("error", () => resolve({ status: 0, body: Buffer.alloc(0) }));
    req1.end();
  });
}

async function setHikvisionNightVision(enabled) {
  const mode = enabled ? "auto" : "day";
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<IrcutFilter xmlns="http://www.hikvision.com/ver20/XMLSchema" version="2.0">` +
    `<IrcutFilterType>${mode}</IrcutFilterType>` +
    `<nightToDayFilterLevel>4</nightToDayFilterLevel>` +
    `<nightToDayFilterTime>5</nightToDayFilterTime>` +
    `</IrcutFilter>`;
  const res = await hikvisionIsapiRequest("PUT", "/ISAPI/Image/channels/1/ircutFilter", xml);
  console.log(`[HKSV] NightVision -> ${mode} (Hikvision ISAPI HTTP ${res.status})`);
}

// ── Snapshot Fetcher (Instant from Pi go2rtc -> fallback Hikvision ISAPI) ──
function httpGetBuffer(urlStr, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
    });
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
    req.on("error", reject);
  });
}

let cachedSnapshot = null;
let cachedSnapshotAt = 0;

async function refreshSnapshotNow() {
  try {
    const buf = await httpGetBuffer(CAM.snapshotUrl, 4000);
    if (buf.length > 512) {
      cachedSnapshot = buf;
      cachedSnapshotAt = Date.now();
      return buf;
    }
  } catch (e) {}
  const res = await hikvisionIsapiRequest("GET", "/ISAPI/Streaming/channels/101/picture");
  if (res.status === 200 && res.body.length > 512) {
    cachedSnapshot = res.body;
    cachedSnapshotAt = Date.now();
    return res.body;
  }
  return cachedSnapshot;
}

// Keep a warm snapshot ready in memory so Apple Home tile requests resolve in <15ms
setInterval(() => { refreshSnapshotNow().catch(() => {}); }, 5000);
refreshSnapshotNow().catch(() => {});

async function fetchLiveSnapshot() {
  if (cachedSnapshot && Date.now() - cachedSnapshotAt < 8000) {
    return cachedSnapshot;
  }
  const fresh = await refreshSnapshotNow();
  if (fresh) return fresh;
  throw new Error("Snapshot unavailable");
}

const AUDIO_SAMPLE_RATE_HZ = {
  [AudioRecordingSamplerate.KHZ_8]: 8000,
  [AudioRecordingSamplerate.KHZ_16]: 16000,
  [AudioRecordingSamplerate.KHZ_24]: 24000,
  [AudioRecordingSamplerate.KHZ_32]: 32000,
  [AudioRecordingSamplerate.KHZ_44_1]: 44100,
  [AudioRecordingSamplerate.KHZ_48]: 48000,
};

// Zero-latency float32 live audio DSP (0ms lookahead — no FFT buffer delay, zero clipping)
const LIVE_AUDIO_DSP =
  "aformat=sample_fmts=fltp,highpass=f=120,lowpass=f=7000,volume=1.35,alimiter=limit=0.90:attack=2:release=40";
// Recorded clip DSP (can afford gentle FFT denoiser since HKSV clips are buffered)
const STUDIO_AUDIO_DSP =
  "aformat=sample_fmts=fltp,volume=0.85,highpass=f=110,lowpass=f=7000,afftdn=nf=-46:nr=8:nt=w,acompressor=threshold=-24dB:ratio=2.5:attack=10:release=140:makeup=5dB,alimiter=limit=0.90:attack=5:release=50";

// ── Fragmented MP4 (fMP4) Prebuffer & Recording Engine for iCloud+ HKSV ────
class Fmp4Prebuffer {
  constructor(rtspUrl) {
    this.rtspUrl = rtspUrl;
    this.proc = null;
    this.running = false;
    this.includeAudio = true;
    this.audioSampleRate = 32000;
    this.audioBitrateKbps = 32;
    this.fragmentDurationMs = 4000;
    this.ftyp = null;
    this.moov = null;
    this.fragments = []; // [{ data: Buffer, ts: number }]
    this.maxFragments = 6; // ~6-12s rolling prebuffer
    this.listeners = new Set();
    this._buf = Buffer.alloc(0);
    this._pendingMoof = null;
    this._restartTimer = null;
  }

  getInitSegment() {
    if (this.ftyp && this.moov) return Buffer.concat([this.ftyp, this.moov]);
    return null;
  }

  configure(opts = {}) {
    const nextAudio = opts.includeAudio !== undefined ? Boolean(opts.includeAudio) : this.includeAudio;
    const nextSr = opts.audioSampleRate || this.audioSampleRate;
    const nextBr = opts.audioBitrateKbps || this.audioBitrateKbps;
    const nextFrag = opts.fragmentDurationMs || this.fragmentDurationMs;
    const changed =
      nextAudio !== this.includeAudio ||
      nextSr !== this.audioSampleRate ||
      nextBr !== this.audioBitrateKbps ||
      nextFrag !== this.fragmentDurationMs;

    this.includeAudio = nextAudio;
    this.audioSampleRate = nextSr;
    this.audioBitrateKbps = nextBr;
    this.fragmentDurationMs = nextFrag;
    if (changed && this.running) {
      this.stop();
      this.start();
    }
  }

  start(opts) {
    if (opts) this.configure(opts);
    if (this.running) return;
    this.running = true;
    this._spawn();
  }

  stop() {
    this.running = false;
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
    if (this.proc) {
      try { this.proc.kill("SIGKILL"); } catch (e) {}
      this.proc = null;
    }
    this.ftyp = null;
    this.moov = null;
    this.fragments = [];
  }

  _spawn() {
    if (!this.running) return;
    this._buf = Buffer.alloc(0);
    this._pendingMoof = null;
    const fragUs = Math.max(1000000, Math.min(4000000, Math.floor(this.fragmentDurationMs * 1000)));
    const args = [
      "-hide_banner", "-loglevel", "error",
      "-fflags", "+genpts+nobuffer",
      "-rtsp_transport", "tcp",
      "-i", this.rtspUrl,
      "-map", "0:v:0",
      "-c:v", "copy",
    ];
    if (this.includeAudio) {
      args.push(
        "-map", "0:a:0?",
        "-af", `${STUDIO_AUDIO_DSP},aresample=${this.audioSampleRate}`,
        "-c:a", "aac",
        "-profile:a", "aac_low",
        "-ac", "1",
        "-ar", String(this.audioSampleRate),
        "-b:a", `${Math.max(32, Math.min(96, this.audioBitrateKbps))}k`
      );
    } else {
      args.push("-an");
    }
    args.push(
      "-f", "mp4",
      "-movflags", "frag_keyframe+empty_moov+default_base_moof+omit_tfhd_offset",
      "-frag_duration", String(fragUs),
      "-reset_timestamps", "1",
      "pipe:1"
    );

    const p = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });
    this.proc = p;

    p.stdout.on("data", (chunk) => this._onData(chunk));
    p.on("close", () => {
      if (this.proc === p) this.proc = null;
      if (this.running) {
        this._restartTimer = setTimeout(() => this._spawn(), 3000);
      }
    });
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    while (this._buf.length >= 8) {
      const size = this._buf.readUInt32BE(0);
      if (size < 8 || size > 16 * 1024 * 1024) {
        this._buf = Buffer.alloc(0);
        break;
      }
      if (this._buf.length < size) break;
      const box = this._buf.subarray(0, size);
      const type = box.toString("ascii", 4, 8);
      this._buf = this._buf.subarray(size);

      if (type === "ftyp") {
        this.ftyp = Buffer.from(box);
      } else if (type === "moov") {
        this.moov = Buffer.from(box);
      } else if (type === "moof") {
        this._pendingMoof = Buffer.from(box);
      } else if (type === "mdat" && this._pendingMoof) {
        const frag = Buffer.concat([this._pendingMoof, Buffer.from(box)]);
        this._pendingMoof = null;
        this.fragments.push({ data: frag, ts: Date.now() });
        while (this.fragments.length > this.maxFragments) {
          this.fragments.shift();
        }
        for (const fn of this.listeners) {
          try { fn(frag); } catch (e) {}
        }
      }
    }
  }
}

// ── Live Streaming & Two-Way Audio Delegate ────────────────────────────────
function allocateUdpPort() {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket("udp4");
    sock.bind(0, () => {
      const { port } = sock.address();
      sock.close(() => resolve(port));
    });
    sock.on("error", reject);
  });
}

function detectLanIp() {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const addr of list || []) {
      if (addr.family === "IPv4" && !addr.internal && addr.address.startsWith("192.168.")) {
        return addr.address;
      }
    }
  }
  return "127.0.0.1";
}

class OmniSightStreamingDelegate {
  constructor() {
    this.pendingSessions = new Map();
    this.ongoingSessions = new Map();
    this.cameraActive = true;
  }

  async handleSnapshotRequest(request, callback) {
    if (!this.cameraActive) {
      return callback(new Error("Camera privacy mode active"));
    }
    try {
      const jpg = await fetchLiveSnapshot();
      callback(undefined, jpg);
    } catch (err) {
      callback(err);
    }
  }

  async prepareStream(request, callback) {
    try {
      const videoReturnPort = await allocateUdpPort();
      const audioReturnPort = await allocateUdpPort();
      const videoSSRC = CameraController.generateSynchronisationSource();
      const audioSSRC = CameraController.generateSynchronisationSource();

      this.pendingSessions.set(request.sessionID, {
        address: request.targetAddress,
        videoPort: request.video.port,
        videoReturnPort,
        videoCryptoSuite: request.video.srtpCryptoSuite,
        videoSRTP: Buffer.concat([request.video.srtp_key, request.video.srtp_salt]),
        videoSSRC,
        audioPort: request.audio.port,
        audioReturnPort,
        audioCryptoSuite: request.audio.srtpCryptoSuite,
        audioSRTP: Buffer.concat([request.audio.srtp_key, request.audio.srtp_salt]),
        audioSSRC,
      });

      callback(undefined, {
        address: detectLanIp(),
        video: {
          port: videoReturnPort,
          ssrc: videoSSRC,
          srtp_key: request.video.srtp_key,
          srtp_salt: request.video.srtp_salt,
        },
        audio: {
          port: audioReturnPort,
          ssrc: audioSSRC,
          srtp_key: request.audio.srtp_key,
          srtp_salt: request.audio.srtp_salt,
        },
      });
    } catch (err) {
      callback(err);
    }
  }

  handleStreamRequest(request, callback) {
    const sid = request.sessionID;
    if (request.type === StreamRequestTypes.START) {
      const info = this.pendingSessions.get(sid);
      this.pendingSessions.delete(sid);
      if (!info) return callback(new Error("Missing prepared session"));
      if (!this.cameraActive) return callback(new Error("Camera privacy mode active"));

      const videoKey = info.videoSRTP.toString("base64");
      const audioKey = info.audioSRTP.toString("base64");
      const vPt = request.video.pt || 99;
      const aPt = request.audio.pt || 110;
      const aSr = (request.audio.sample_rate || 16) * 1000;
      const aBr = Math.max(16, Math.min(24, request.audio.max_bit_rate || 24));
      const aPktTime = request.audio.packet_time || 20;

      // Lossless TCP RTSP (prevents 2.4 GHz Wi-Fi H.264 macroblock corruption) +
      // zero-lag muxdelay=0/muxpreload=0 + flush_packets=1 on BOTH outputs + 350ms probe so audio ALWAYS attaches.
      const args = [
        "-hide_banner", "-loglevel", "warning",
        "-fflags", "+nobuffer+discardcorrupt+flush_packets",
        "-flags", "low_delay",
        "-avioflags", "direct",
        "-max_delay", "0",
        "-probesize", "262144", "-analyzeduration", "350000",
        "-rtsp_transport", "tcp",
        "-i", CAM.rtspUrl,
        "-map", "0:v:0",
        "-vcodec", "copy",
        "-muxdelay", "0", "-muxpreload", "0",
        "-flush_packets", "1",
        "-payload_type", String(vPt),
        "-ssrc", String(info.videoSSRC),
        "-f", "rtp",
        "-srtp_out_suite", "AES_CM_128_HMAC_SHA1_80",
        "-srtp_out_params", videoKey,
        `srtp://${info.address}:${info.videoPort}?rtcpport=${info.videoPort}&pkt_size=1316`,
        "-map", "0:a:0?",
        "-acodec", "libopus",
        "-application", "lowdelay",
        "-vbr", "constrained",
        "-compression_level", "0",
        "-packet_loss", "10",
        "-frame_duration", String(aPktTime),
        "-ac", "1",
        "-ar", String(aSr),
        "-b:a", `${aBr}k`,
        "-muxdelay", "0", "-muxpreload", "0",
        "-flush_packets", "1",
        "-payload_type", String(aPt),
        "-ssrc", String(info.audioSSRC),
        "-f", "rtp",
        "-srtp_out_suite", "AES_CM_128_HMAC_SHA1_80",
        "-srtp_out_params", audioKey,
        `srtp://${info.address}:${info.audioPort}?rtcpport=${info.audioPort}&pkt_size=1200`,
      ];

      const proc = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
      proc.stderr.on("data", (d) => {
        const msg = d.toString().trim();
        if (msg && !msg.includes("Non-monotonous DTS")) {
          console.log(`[HKSV-Stream] ${msg.slice(0, 200)}`);
        }
      });

      // Always-alive Node UDP listener on audioReturnPort (never times out while waiting for Talk!)
      // Spawns FFmpeg SRTP->MP2 decoder + Hikvision speaker socket on-demand the instant iPhone sends mic audio.
      let talkbackProc = null;
      let localDecoderPort = 0;
      let talkbackOpening = false;
      let hikSock = null;
      let pendingAudioChunks = [];
      let idleCloseTimer = null;
      let loggedFirstPacket = false;

      const udpListener = dgram.createSocket("udp4");
      const udpForwarder = dgram.createSocket("udp4");

      function closeSpeakerSession() {
        if (idleCloseTimer) { clearTimeout(idleCloseTimer); idleCloseTimer = null; }
        if (hikSock) {
          try { hikSock.destroy(); } catch (e) {}
          hikSock = null;
        }
        talkbackOpening = false;
        pendingAudioChunks = [];
        if (talkbackProc) {
          try { talkbackProc.kill("SIGKILL"); } catch (e) {}
          talkbackProc = null;
        }
        localDecoderPort = 0;
        hikvisionIsapiRequest("PUT", "/ISAPI/System/TwoWayAudio/channels/1/close").catch(() => {});
      }

      function openHikvisionSpeakerSocket() {
        if (talkbackOpening) return;
        talkbackOpening = true;
        hikvisionIsapiRequest("PUT", "/ISAPI/System/TwoWayAudio/channels/1/open")
          .then((openRes) => {
            const openXml = openRes.body ? openRes.body.toString("utf8") : "";
            const sidMatch = openXml.match(/<sessionId>([^<]+)<\/sessionId>/i);
            const hikSid = sidMatch ? sidMatch[1].trim() : "";
            const audioPath = hikSid
              ? `/ISAPI/System/TwoWayAudio/channels/1/audioData?sessionId=${encodeURIComponent(hikSid)}`
              : "/ISAPI/System/TwoWayAudio/channels/1/audioData";
            console.log(`[HKSV-Talkback] Hikvision /open HTTP ${openRes.status} (sessionId=${hikSid || "none"})`);
            return new Promise((resolve) => {
              const p = http.request({ host: CAM.ip, port: 80, path: audioPath, method: "PUT", timeout: 3000 }, (r) => {
                r.resume();
                resolve({ audioPath, wwwAuth: r.headers["www-authenticate"] || "" });
              });
              p.on("error", () => resolve({ audioPath, wwwAuth: "" }));
              p.end();
            });
          })
          .then(({ audioPath, wwwAuth }) => {
            const authHeader = wwwAuth
              ? buildDigestAuth("PUT", audioPath, CAM.username, CAM.password, parseDigestHeader(wwwAuth))
              : "Basic " + Buffer.from(`${CAM.username}:${CAM.password}`).toString("base64");
            const sock = net.createConnection({ host: CAM.ip, port: 80 }, () => {
              const reqHeaders =
                `PUT ${audioPath} HTTP/1.1\r\n` +
                `Host: ${CAM.ip}\r\n` +
                `Authorization: ${authHeader}\r\n` +
                `Content-Type: application/octet-stream\r\n` +
                `Content-Length: 2147483647\r\n` +
                `Connection: close\r\n\r\n`;
              sock.write(reqHeaders);
              hikSock = sock;
              console.log("[HKSV-Talkback] Speaker audioData stream OPEN -> Hikvision (streaming 2147483647)!");
              while (pendingAudioChunks.length) {
                try { sock.write(pendingAudioChunks.shift()); } catch (e) { break; }
              }
            });
            sock.on("error", (err) => {
              console.log(`[HKSV-Talkback] Socket error: ${err.message}`);
              hikSock = null;
            });
            sock.on("close", () => { hikSock = null; });
          })
          .catch(() => { talkbackOpening = false; });
      }

      async function ensureTalkbackDecoder() {
        if (talkbackProc && localDecoderPort) return localDecoderPort;
        const decPort = await allocateUdpPort();
        localDecoderPort = decPort;
        const returnSdp = [
          "v=0",
          "o=- 0 0 IN IP4 127.0.0.1",
          "s=HomeKit Talkback",
          "c=IN IP4 127.0.0.1",
          "t=0 0",
          `m=audio ${decPort} RTP/AVP ${aPt}`,
          `a=rtpmap:${aPt} opus/48000/2`,
          `a=fmtp:${aPt} minptime=10;useinbandfec=1`,
          `a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:${audioKey}`,
        ].join("\r\n");

        const tp = spawn(
          FFMPEG_BIN,
          [
            "-hide_banner", "-loglevel", "warning",
            "-fflags", "+nobuffer+flush_packets",
            "-flags", "low_delay",
            "-protocol_whitelist", "pipe,udp,rtp,crypto,srtp",
            "-f", "sdp", "-i", "pipe:0",
            "-acodec", "mp2", "-ar", "16000", "-ac", "1", "-b:a", "64k",
            "-f", "mp2", "pipe:1",
          ],
          { stdio: ["pipe", "pipe", "pipe"] }
        );
        talkbackProc = tp;
        tp.stderr.on("data", (d) => {
          const msg = d.toString().trim();
          if (msg && !msg.includes("Non-monotonous")) {
            console.log(`[HKSV-Talkback-FFmpeg] ${msg.slice(0, 180)}`);
          }
        });
        tp.stdout.on("data", (mp2Chunk) => {
          if (hikSock && !hikSock.destroyed) {
            try { hikSock.write(mp2Chunk); } catch (e) {}
          } else {
            pendingAudioChunks.push(mp2Chunk);
            if (pendingAudioChunks.length > 30) pendingAudioChunks.shift();
            openHikvisionSpeakerSocket();
          }
        });
        tp.on("close", () => {
          if (talkbackProc === tp) {
            talkbackProc = null;
            localDecoderPort = 0;
          }
        });
        try {
          tp.stdin.write(returnSdp);
          tp.stdin.end();
        } catch (e) {}
        return decPort;
      }

      udpListener.on("message", (msg, rinfo) => {
        // Ignore tiny RTCP receiver reports (payload types 200-204); forward real SRTP audio packets
        const pt = msg.length > 1 ? msg[1] & 0x7f : 0;
        const fullPt = msg.length > 1 ? msg[1] : 0;
        if (fullPt >= 200 && fullPt <= 204) return;
        if (!loggedFirstPacket) {
          loggedFirstPacket = true;
          console.log(`[HKSV-Talkback] Received iPhone mic SRTP packet (${msg.length}B, PT=${pt}) from ${rinfo.address}:${rinfo.port}`);
        }
        if (idleCloseTimer) clearTimeout(idleCloseTimer);
        idleCloseTimer = setTimeout(() => {
          loggedFirstPacket = false;
          closeSpeakerSession();
        }, 4000);

        ensureTalkbackDecoder().then((decPort) => {
          if (decPort) {
            try { udpForwarder.send(msg, decPort, "127.0.0.1"); } catch (e) {}
          }
        }).catch(() => {});
      });
      udpListener.on("error", (err) => console.log(`[HKSV-Talkback] UDP error: ${err.message}`));
      udpListener.bind(info.audioReturnPort, "0.0.0.0");

      this.ongoingSessions.set(sid, {
        proc,
        cleanup: () => {
          closeSpeakerSession();
          try { udpListener.close(); } catch (e) {}
          try { udpForwarder.close(); } catch (e) {}
        },
      });
      console.log(`[HKSV] Ultra-low-lag UDP SRTP stream started -> ${info.address}:${info.videoPort} (talkback UDP :${info.audioReturnPort})`);
      callback();
    } else if (request.type === StreamRequestTypes.RECONFIGURE) {
      callback();
    } else if (request.type === StreamRequestTypes.STOP) {
      const s = this.ongoingSessions.get(sid);
      if (s) {
        try { s.proc.kill("SIGKILL"); } catch (e) {}
        try { if (s.cleanup) s.cleanup(); } catch (e) {}
        this.ongoingSessions.delete(sid);
      }
      this.pendingSessions.delete(sid);
      callback();
    }
  }
}

// ── HomeKit Secure Video (iCloud+ HKSV) Recording Delegate ─────────────────
class OmniSightRecordingDelegate {
  constructor(prebuffer, getRecordingAudioActive, isMotionActive) {
    this.prebuffer = prebuffer;
    this.getRecordingAudioActive = getRecordingAudioActive;
    this.isMotionActive = isMotionActive;
    this.active = false;
    this.config = undefined;
    this.closedStreams = new Set();
    this.clipsUploaded = 0;
  }

  _buildPrebufferOpts() {
    const audioCodec = this.config && this.config.audioCodec ? this.config.audioCodec : {};
    const container = this.config && this.config.mediaContainerConfiguration ? this.config.mediaContainerConfiguration : {};
    return {
      includeAudio: this.getRecordingAudioActive(),
      audioSampleRate: AUDIO_SAMPLE_RATE_HZ[audioCodec.samplerate] || 32000,
      audioBitrateKbps: audioCodec.bitrate || 32,
      fragmentDurationMs: container.fragmentLength || 4000,
    };
  }

  updateRecordingActive(active) {
    this.active = active;
    console.log(`[HKSV-iCloud+] Recording active = ${active}`);
    if (active && this.config) {
      this.prebuffer.start(this._buildPrebufferOpts());
    } else if (!active) {
      this.prebuffer.stop();
    }
  }

  updateRecordingConfiguration(configuration) {
    this.config = configuration;
    console.log(`[HKSV-iCloud+] Recording configuration updated (${configuration ? JSON.stringify({
      prebuffer: configuration.prebufferLength,
      frag: configuration.mediaContainerConfiguration && configuration.mediaContainerConfiguration.fragmentLength,
      audioSr: configuration.audioCodec && configuration.audioCodec.samplerate,
    }) : "cleared"})`);
    if (this.active && configuration) {
      this.prebuffer.start(this._buildPrebufferOpts());
    } else if (!configuration) {
      this.prebuffer.stop();
    }
  }

  async *handleRecordingStreamRequest(streamId) {
    this.closedStreams.delete(streamId);
    if (!this.prebuffer.running) {
      this.prebuffer.start(this._buildPrebufferOpts());
    }

    // Wait up to 4s for MP4 initialization segment (ftyp + moov)
    const startWait = Date.now();
    while (!this.prebuffer.getInitSegment() && Date.now() - startWait < 4000) {
      if (this.closedStreams.has(streamId)) return;
      await new Promise((r) => setTimeout(r, 120));
    }

    const init = this.prebuffer.getInitSegment();
    if (!init || this.closedStreams.has(streamId)) return;

    this.clipsUploaded += 1;
    console.log(`[HKSV-iCloud+] Streaming encrypted fMP4 clip #${this.clipsUploaded} (streamId=${streamId}) to Apple Home Hub`);

    // 1. Yield MEDIA_INITIALIZATION packet (ftyp + moov)
    yield { data: init, isLast: false };

    // 2. Yield prebuffered + live fragments until Home Hub closes or motion ends (+4s post-roll)
    const queue = this.prebuffer.fragments.map((f) => f.data);
    let wake = null;
    const onFrag = (frag) => {
      queue.push(frag);
      if (wake) { const w = wake; wake = null; w(); }
    };
    this.prebuffer.listeners.add(onFrag);

    let motionClearedAt = 0;
    try {
      while (!this.closedStreams.has(streamId)) {
        if (!this.isMotionActive()) {
          if (!motionClearedAt) motionClearedAt = Date.now();
        } else {
          motionClearedAt = 0;
        }
        const shouldEnd = motionClearedAt > 0 && (Date.now() - motionClearedAt) >= 4000;

        if (queue.length > 0) {
          const frag = queue.shift();
          const isLast = shouldEnd && queue.length === 0;
          yield { data: frag, isLast };
          if (isLast) return;
        } else {
          await new Promise((r) => {
            wake = r;
            setTimeout(() => { if (wake === r) { wake = null; r(); } }, 800);
          });
        }
      }
    } finally {
      this.prebuffer.listeners.delete(onFrag);
    }
  }

  acknowledgeStream(streamId) {
    this.closedStreams.add(streamId);
    console.log(`[HKSV-iCloud+] Apple Home Hub acknowledged clip upload (streamId=${streamId})`);
  }

  closeRecordingStream(streamId, reason) {
    this.closedStreams.add(streamId);
    console.log(`[HKSV-iCloud+] Recording stream ${streamId} closed (reason=${reason})`);
  }
}

// ── Build Full Apple HomeKit Pro Camera Accessory ──────────────────────────
const accessoryUuid = uuid.generate(`omnisight:hksv:${CAM.id}`);
const accessory = new Accessory(CAM.name, accessoryUuid);

accessory
  .getService(Service.AccessoryInformation)
  .setCharacteristic(Characteristic.Manufacturer, "OmniSight / Hikvision")
  .setCharacteristic(Characteristic.Model, "DS-2CD2420F-IW HKSV")
  .setCharacteristic(Characteristic.SerialNumber, CAM.id)
  .setCharacteristic(Characteristic.FirmwareRevision, "27.4.0");

const streamingDelegate = new OmniSightStreamingDelegate();
const prebuffer = new Fmp4Prebuffer(CAM.rtspUrl);
let recordingAudioActive = true;
let motionDetected = false;

const recordingDelegate = new OmniSightRecordingDelegate(
  prebuffer,
  () => recordingAudioActive,
  () => motionDetected
);

const cameraController = new CameraController({
  cameraStreamCount: 2,
  delegate: streamingDelegate,
  streamingOptions: {
    supportedCryptoSuites: [SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
    video: {
      codec: {
        profiles: [H264Profile.BASELINE, H264Profile.MAIN],
        levels: [H264Level.LEVEL3_1, H264Level.LEVEL3_2, H264Level.LEVEL4_0],
      },
      resolutions: [
        [1280, 720, 30],
        [1280, 720, 24],
        [1280, 720, 15],
        [640, 360, 30],
        [480, 270, 15],
        [320, 180, 15],
      ],
    },
    audio: {
      twoWayAudio: true,
      codecs: [
        {
          type: AudioStreamingCodecType.OPUS,
          audioChannels: 1,
          bitrate: AudioBitrate.VARIABLE,
          samplerate: [AudioStreamingSamplerate.KHZ_16, AudioStreamingSamplerate.KHZ_24],
        },
      ],
    },
  },
  recording: {
    options: {
      prebufferLength: 4000,
      mediaContainerConfiguration: {
        type: MediaContainerType.FRAGMENTED_MP4,
        fragmentLength: 4000,
      },
      video: {
        type: VideoCodecType.H264,
        parameters: {
          profiles: [H264Profile.BASELINE, H264Profile.MAIN],
          levels: [H264Level.LEVEL3_1, H264Level.LEVEL3_2, H264Level.LEVEL4_0],
        },
        resolutions: [
          [1920, 1080, 30],
          [1920, 1080, 15],
          [1280, 720, 30],
          [1280, 720, 24],
          [1280, 720, 15],
        ],
      },
      audio: {
        codecs: {
          type: AudioRecordingCodecType.AAC_LC,
          audioChannels: 1,
          bitrateMode: AudioBitrate.VARIABLE,
          samplerate: [
            AudioRecordingSamplerate.KHZ_16,
            AudioRecordingSamplerate.KHZ_24,
            AudioRecordingSamplerate.KHZ_32,
            AudioRecordingSamplerate.KHZ_48,
          ],
        },
      },
    },
    delegate: recordingDelegate,
  },
  sensors: {
    motion: true,
    occupancy: true,
  },
});

accessory.configureController(cameraController);

// Wire CameraOperatingMode & CameraRecordingManagement Characteristics
// (Night Vision, Privacy Active, Status Indicator Light, Recording Audio Active)
const opMode = cameraController.recordingManagement && cameraController.recordingManagement.operatingModeService;
const recSvc = cameraController.recordingManagement && cameraController.recordingManagement.recordingManagementService;
let nightVisionEnabled = true;
let statusLightEnabled = true;

if (opMode) {
  opMode
    .getCharacteristic(Characteristic.HomeKitCameraActive)
    .onSet((val) => {
      streamingDelegate.cameraActive = Boolean(val);
      console.log(`[HKSV] HomeKitCameraActive = ${streamingDelegate.cameraActive}`);
    });

  opMode
    .getCharacteristic(Characteristic.NightVision)
    .updateValue(nightVisionEnabled)
    .onSet((val) => {
      nightVisionEnabled = Boolean(val);
      setHikvisionNightVision(nightVisionEnabled).catch(() => {});
    });

  opMode
    .getCharacteristic(Characteristic.CameraOperatingModeIndicator)
    .updateValue(statusLightEnabled)
    .onSet((val) => {
      statusLightEnabled = Boolean(val);
      console.log(`[HKSV] Status Indicator Light = ${statusLightEnabled}`);
    });
}

if (recSvc) {
  recSvc
    .getCharacteristic(Characteristic.RecordingAudioActive)
    .updateValue(recordingAudioActive)
    .onSet((val) => {
      recordingAudioActive = Boolean(val);
      console.log(`[HKSV-iCloud+] RecordingAudioActive = ${recordingAudioActive}`);
      prebuffer.configure({ includeAudio: recordingAudioActive });
    });
}

// ── Real Hardware PIR + VMD Motion Detection (Hikvision ISAPI alertStream) ──
let lastMotionAt = 0;
let motionCount = 0;
let motionResetTimer = null;

function triggerHomeKitMotion(reason = "VMD") {
  lastMotionAt = Date.now();
  motionCount += 1;
  if (!motionDetected) {
    motionDetected = true;
    console.log(`[HKSV-Motion] DETECTED (${reason}) — alerting Apple Home!`);
    if (cameraController.motionService) {
      cameraController.motionService.updateCharacteristic(Characteristic.MotionDetected, true);
    }
    if (cameraController.occupancyService) {
      cameraController.occupancyService.updateCharacteristic(
        Characteristic.OccupancyDetected,
        Characteristic.OccupancyDetected.OCCUPANCY_DETECTED
      );
    }
  }
  if (motionResetTimer) clearTimeout(motionResetTimer);
  motionResetTimer = setTimeout(() => {
    motionDetected = false;
    if (cameraController.motionService) {
      cameraController.motionService.updateCharacteristic(Characteristic.MotionDetected, false);
    }
    if (cameraController.occupancyService) {
      cameraController.occupancyService.updateCharacteristic(
        Characteristic.OccupancyDetected,
        Characteristic.OccupancyDetected.OCCUPANCY_NOT_DETECTED
      );
    }
    console.log("[HKSV-Motion] Cleared");
  }, 15000);
}

function startHikvisionAlertStream() {
  const urlPath = "/ISAPI/Event/notification/alertStream";
  const probe = http.request(
    { host: CAM.ip, port: 80, path: urlPath, method: "GET", timeout: 5000 },
    (res1) => {
      res1.resume();
      if (res1.statusCode === 401 && res1.headers["www-authenticate"]) {
        const challenge = parseDigestHeader(res1.headers["www-authenticate"]);
        const auth = buildDigestAuth("GET", urlPath, CAM.username, CAM.password, challenge);
        const streamReq = http.request(
          { host: CAM.ip, port: 80, path: urlPath, method: "GET", headers: { Authorization: auth } },
          (res2) => {
            let xmlBuf = "";
            res2.on("data", (chunk) => {
              xmlBuf += chunk.toString("utf8");
              if (xmlBuf.length > 32768) xmlBuf = xmlBuf.slice(-8192);
              const endIdx = xmlBuf.indexOf("</EventNotificationAlert>");
              if (endIdx !== -1) {
                const block = xmlBuf.slice(0, endIdx);
                xmlBuf = xmlBuf.slice(endIdx + 25);
                const typeM = block.match(/<eventType>([^<]+)<\/eventType>/i);
                const stateM = block.match(/<eventState>([^<]+)<\/eventState>/i);
                const evType = typeM ? typeM[1].toLowerCase() : "";
                const evState = stateM ? stateM[1].toLowerCase() : "";
                if (
                  evState === "active" &&
                  ["vmd", "pir", "linedetection", "fielddetection", "motion"].some((k) => evType.includes(k))
                ) {
                  triggerHomeKitMotion(evType.toUpperCase());
                }
              }
            });
            res2.on("end", () => setTimeout(startHikvisionAlertStream, 5000));
            res2.on("error", () => setTimeout(startHikvisionAlertStream, 5000));
          }
        );
        streamReq.on("error", () => setTimeout(startHikvisionAlertStream, 8000));
        streamReq.end();
      } else {
        setTimeout(startHikvisionAlertStream, 10000);
      }
    }
  );
  probe.on("error", () => setTimeout(startHikvisionAlertStream, 8000));
  probe.end();
}

// ── Publish Accessory on LAN & Start Local Control API ─────────────────────
accessory.publish({
  username: CAM.mac,
  pincode: CAM.pin,
  port: HAP_PORT,
  category: Categories.IP_CAMERA,
  setupID: CAM.setupId,
});

const setupUri = accessory.setupURI();
console.log(`[HKSV] Published "${CAM.name}" on port ${HAP_PORT} | PIN: ${CAM.pin} | URI: ${setupUri}`);

startHikvisionAlertStream();

const statusState = () => {
  let paired = false;
  try {
    paired = Boolean(accessory._accessoryInfo && accessory._accessoryInfo.paired());
  } catch (e) {}
  return {
    running: true,
    name: CAM.name,
    camera_id: CAM.id,
    pin: CAM.pin.replace(/\D+/g, ""),
    pin_formatted: CAM.pin,
    mac: CAM.mac,
    setup_id: CAM.setupId,
    setup_uri: setupUri,
    hap_port: HAP_PORT,
    lan_ip: detectLanIp(),
    pi_rtsp_source: CAM.rtspUrl.replace(/\/\/[^@]+@/, "//***@"),
    paired,
    hksv_icloud_ready: true,
    recording_active: recordingDelegate.active,
    hksv_prebuffer_fragments: prebuffer.fragments.length,
    hksv_clips_uploaded: recordingDelegate.clipsUploaded,
    camera_active: streamingDelegate.cameraActive,
    night_vision: nightVisionEnabled,
    motion_detected: motionDetected,
    motion_count: motionCount,
    last_motion_at: lastMotionAt,
    features: [
      "iCloud+ HomeKit Secure Video (HKSV)",
      "Apple AI: Person / Animal / Vehicle / Package",
      "Activity Zones & Face Recognition",
      "10-Day Encrypted iCloud+ Timeline",
      "Live Zero-Latency H.264 SRTP",
      "Hardware PIR + VMD Motion Sensor",
      "Two-Way Audio Intercom",
      "Hardware Night Vision (IR-Cut)",
    ],
  };
};

try {
  fs.writeFileSync(STATE_FILE, JSON.stringify(statusState(), null, 2));
} catch (e) {}

const apiServer = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/status") {
    res.end(JSON.stringify(statusState()));
    return;
  }
  if (req.url === "/trigger-motion" && req.method === "POST") {
    triggerHomeKitMotion("MANUAL_TEST");
    res.end(JSON.stringify({ ok: true, ...statusState() }));
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: "Not found" }));
});

apiServer.listen(API_PORT, "127.0.0.1", () => {
  console.log(`[HKSV] Status API listening on 127.0.0.1:${API_PORT}`);
});

process.on("SIGTERM", () => {
  prebuffer.stop();
  try { accessory.unpublish(); } catch (e) {}
  process.exit(0);
});
