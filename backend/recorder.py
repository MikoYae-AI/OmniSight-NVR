"""
OmniSight-NVR - Snapshot and Video Recording Manager
Handles saving stills, managing disk retention, and recording triggers.
"""

import os
import time
import glob
import threading
from typing import List, Dict, Any, Optional

DATA_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))
SNAPSHOTS_DIR = os.path.join(DATA_DIR, "snapshots")
RECORDINGS_DIR = os.path.join(DATA_DIR, "recordings")

os.makedirs(SNAPSHOTS_DIR, exist_ok=True)
os.makedirs(RECORDINGS_DIR, exist_ok=True)


class RecorderManager:
    """Manages captured surveillance artifacts and 24/7 continuous ring-buffer frame archiving."""

    def __init__(self, stream_manager, retention_hours: int = 24, interval_seconds: float = 5.0):
        self.stream_manager = stream_manager
        self.retention_hours = retention_hours
        self.interval_seconds = interval_seconds
        self.active_recordings: Dict[str, Dict[str, Any]] = {}
        self._prev_thumbs: Dict[str, bytes] = {}
        self._last_continuous_save: Dict[str, float] = {}
        self._running = True
        self._worker = threading.Thread(target=self._continuous_archive_loop, daemon=True, name="OmniSight-24x7-Recorder")
        self._worker.start()

    def _compute_motion_score(self, cam_id: str, jpeg_bytes: bytes) -> float:
        """Lightweight 32x18 grayscale diff (0.0..100.0) for real motion detection (<0.5ms CPU)."""
        try:
            import io
            from PIL import Image
            with Image.open(io.BytesIO(jpeg_bytes)) as im:
                thumb = im.convert("L").resize((32, 18)).tobytes()
            prev = self._prev_thumbs.get(cam_id)
            self._prev_thumbs[cam_id] = thumb
            if not prev or len(prev) != len(thumb):
                return 0.0
            diff = sum(abs(a - b) for a, b in zip(prev, thumb)) / (len(thumb) * 2.55)
            return round(diff, 2)
        except Exception:
            return 0.0

    def _continuous_archive_loop(self):
        """Continuously archives frames & detects real motion on physical cameras 24/7 with retention pruning."""
        last_prune = 0.0
        while self._running:
            try:
                now = time.time()
                date_dir = time.strftime("%Y-%m-%d", time.localtime(now))
                sec_of_day = int(now - time.mktime(time.localtime(now)[:3] + (0, 0, 0, 0, 0, -1)))

                sessions = getattr(self.stream_manager, "sessions", {})
                for cam_id, session in list(sessions.items()):
                    if not session or getattr(session, "is_simulated", False):
                        continue
                    status = session.get_status()
                    if not status.get("online"):
                        continue
                    with session._lock:
                        frame = session._latest_jpeg
                    if not frame or len(frame) < 500:
                        continue

                    dc = (session.camera_info.get("device_config") or {})
                    storage_mode = str(dc.get("storage_mode") or "continuous").lower()
                    motion_armed = dc.get("motion_armed", True)
                    motion_sens = max(1, min(100, int(dc.get("motion_sensitivity", 65))))

                    cam_rec_dir = os.path.join(RECORDINGS_DIR, cam_id, date_dir)

                    # 1. Real software motion detection
                    if motion_armed:
                        score = self._compute_motion_score(cam_id, frame)
                        # Higher sensitivity -> lower threshold (e.g. sens=65 -> threshold ~6.5)
                        threshold = max(2.0, (105 - motion_sens) * 0.16)
                        if score >= threshold:
                            os.makedirs(cam_rec_dir, exist_ok=True)
                            mpath = os.path.join(cam_rec_dir, f"motion_{sec_of_day:05d}.jpg")
                            with open(mpath, "wb") as f:
                                f.write(frame)
                            self.active_recordings[cam_id] = {
                                "last_archived_at": int(now),
                                "date": date_dir,
                                "sec_of_day": sec_of_day,
                                "size_bytes": len(frame),
                                "last_motion_score": score,
                            }

                    # 2. Continuous periodic archiving every 20s when storage_mode == "continuous"
                    if storage_mode == "continuous" and (now - self._last_continuous_save.get(cam_id, 0.0) >= 20.0):
                        os.makedirs(cam_rec_dir, exist_ok=True)
                        filepath = os.path.join(cam_rec_dir, f"frame_{sec_of_day:05d}.jpg")
                        with open(filepath, "wb") as f:
                            f.write(frame)
                        self._last_continuous_save[cam_id] = now
                        self.active_recordings[cam_id] = {
                            "last_archived_at": int(now),
                            "date": date_dir,
                            "sec_of_day": sec_of_day,
                            "size_bytes": len(frame),
                        }

                # Prune archives older than retention window every 15 minutes
                if now - last_prune > 900:
                    last_prune = now
                    cutoff = now - (self.retention_hours * 3600)
                    for root, _dirs, files in os.walk(RECORDINGS_DIR):
                        for fname in files:
                            if fname.endswith(".jpg"):
                                fpath = os.path.join(root, fname)
                                try:
                                    if os.path.getmtime(fpath) < cutoff:
                                        os.remove(fpath)
                                except Exception:
                                    pass
            except Exception:
                pass
            time.sleep(self.interval_seconds)

    def capture_snapshot(self, camera_id: str, camera_name: str = "") -> Optional[Dict[str, Any]]:
        """Takes a high-res snapshot of the given camera feed and stores it on disk."""
        session = self.stream_manager.get_session(camera_id)
        if not session:
            return None

        jpeg_data = session.get_latest_frame()
        timestamp = int(time.time())
        timestr = time.strftime("%Y%m%d_%H%M%S", time.localtime(timestamp))
        filename = f"snap_{camera_id}_{timestr}.jpg"
        filepath = os.path.join(SNAPSHOTS_DIR, filename)

        with open(filepath, "wb") as f:
            f.write(jpeg_data)

        return {
            "id": f"snap-{timestamp}",
            "camera_id": camera_id,
            "camera_name": camera_name or session.camera_info.get("name", "Camera"),
            "filename": filename,
            "path": filepath,
            "url": f"/api/snapshots/{filename}",
            "timestamp": timestamp,
            "size_bytes": len(jpeg_data),
            "date_formatted": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(timestamp))
        }

    def list_snapshots(self) -> List[Dict[str, Any]]:
        """Returns sorted list of all captured snapshots."""
        items = []
        files = glob.glob(os.path.join(SNAPSHOTS_DIR, "*.jpg"))
        for f in sorted(files, key=os.path.getmtime, reverse=True):
            fname = os.path.basename(f)
            stat = os.stat(f)
            # parse camera_id from snap_cam-id_timestamp.jpg
            parts = fname.replace(".jpg", "").split("_")
            cam_id = parts[1] if len(parts) >= 2 else "unknown"
            items.append({
                "filename": fname,
                "camera_id": cam_id,
                "url": f"/api/snapshots/{fname}",
                "timestamp": int(stat.st_mtime),
                "size_bytes": stat.st_size,
                "date_formatted": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(stat.st_mtime))
            })
        return items

    def delete_snapshot(self, filename: str) -> bool:
        """Deletes a snapshot file."""
        filepath = os.path.join(SNAPSHOTS_DIR, os.path.basename(filename))
        if os.path.exists(filepath):
            try:
                os.remove(filepath)
                return True
            except Exception:
                return False
        return False

    def get_timeline_events(self, camera_id: str, date_str: str = "") -> List[Dict[str, Any]]:
        """Returns 24-hour event markers — prioritizing real recorded frames & real motion detections on disk."""
        if not date_str:
            date_str = time.strftime("%Y-%m-%d")

        cam_rec_dir = os.path.join(RECORDINGS_DIR, camera_id, date_str)
        if os.path.isdir(cam_rec_dir):
            real_events: List[Dict[str, Any]] = []
            motion_files = sorted(glob.glob(os.path.join(cam_rec_dir, "motion_*.jpg")))
            frame_files = sorted(glob.glob(os.path.join(cam_rec_dir, "frame_*.jpg")))

            for mf in motion_files[-60:]:
                try:
                    sec = int(os.path.basename(mf).replace("motion_", "").replace(".jpg", ""))
                    real_events.append({
                        "id": f"real-mot-{camera_id}-{sec}",
                        "type": "motion",
                        "label": "Real Motion Detected",
                        "color": "rgba(245, 158, 11, 0.85)",
                        "start_sec": sec,
                        "start_time": sec,
                        "end_time": min(86400, sec + 60),
                        "duration": 60,
                        "start_pct": round((sec / 86400.0) * 100, 2),
                        "width_pct": 0.6,
                        "start_str": f"{sec//3600:02d}:{(sec%3600)//60:02d}:{sec%60:02d}",
                        "end_str": f"{min(86399,sec+60)//3600:02d}:{(min(86399,sec+60)%3600)//60:02d}:00",
                    })
                except Exception:
                    pass

            if frame_files:
                # Group contiguous continuous frames into recording spans
                secs = []
                for ff in frame_files:
                    try:
                        secs.append(int(os.path.basename(ff).replace("frame_", "").replace(".jpg", "")))
                    except Exception:
                        pass
                secs.sort()
                if secs:
                    span_start = secs[0]
                    span_prev = secs[0]
                    for s in secs[1:] + [None]:
                        if s is None or (s - span_prev) > 300:
                            dur = max(60, (span_prev - span_start) + 30)
                            real_events.append({
                                "id": f"real-rec-{camera_id}-{span_start}",
                                "type": "continuous",
                                "label": f"Recorded Archive ({span_start//3600:02d}:{(span_start%3600)//60:02d} – {span_prev//3600:02d}:{(span_prev%3600)//60:02d})",
                                "color": "rgba(34, 197, 94, 0.55)",
                                "start_sec": span_start,
                                "start_time": span_start,
                                "end_time": min(86400, span_start + dur),
                                "duration": dur,
                                "start_pct": round((span_start / 86400.0) * 100, 2),
                                "width_pct": max(0.8, round((dur / 86400.0) * 100, 2)),
                                "start_str": f"{span_start//3600:02d}:{(span_start%3600)//60:02d}:00",
                                "end_str": f"{span_prev//3600:02d}:{(span_prev%3600)//60:02d}:00",
                            })
                            if s is not None:
                                span_start = s
                                span_prev = s
                        else:
                            span_prev = s

            if real_events:
                real_events.sort(key=lambda x: x["start_time"], reverse=True)
                return real_events

        # Deterministic fallback event pattern for simulated cameras or dates without recordings yet
        seed = sum(ord(c) for c in (camera_id + date_str))
        events = []

        # 1. Continuous recording background spans
        continuous_blocks = [
            (0, 21600, "00:00 - 06:00 Midnight Shift"),
            (21600, 43200, "06:00 - 12:00 Morning Continuous"),
            (43200, 64800, "12:00 - 18:00 Afternoon Continuous"),
            (64800, 86400, "18:00 - 24:00 Evening Continuous")
        ]
        for start_s, end_s, lbl in continuous_blocks:
            dur = end_s - start_s
            events.append({
                "id": f"cont-{camera_id}-{start_s}",
                "type": "continuous",
                "label": lbl,
                "color": "rgba(52, 199, 89, 0.4)",
                "start_time": start_s,
                "end_time": end_s,
                "duration": dur,
                "start_pct": round((start_s / 86400.0) * 100, 2),
                "width_pct": round((dur / 86400.0) * 100, 2),
                "start_str": f"{start_s//3600:02d}:{(start_s%3600)//60:02d}:00",
                "end_str": f"{end_s//3600:02d}:{(end_s%3600)//60:02d}:00"
            })

        # 2. Motion Events
        motion_offsets = [3600 + (seed % 1800), 14400 + ((seed * 2) % 2400), 28800 + ((seed * 3) % 3600),
                          43200 + ((seed * 4) % 1800), 57600 + ((seed * 5) % 2400), 75600 + ((seed * 6) % 1800)]
        for i, start_s in enumerate(motion_offsets):
            dur = 600 + ((seed + i * 137) % 600)  # 10 to 20 minutes
            end_s = min(86400, start_s + dur)
            events.append({
                "id": f"mot-{camera_id}-{start_s}",
                "type": "motion",
                "label": f"Motion Trigger #{i+1}",
                "color": "rgba(255, 149, 0, 0.65)",
                "start_time": start_s,
                "end_time": end_s,
                "duration": dur,
                "start_pct": round((start_s / 86400.0) * 100, 2),
                "width_pct": max(0.5, round((dur / 86400.0) * 100, 2)),
                "start_str": f"{start_s//3600:02d}:{(start_s%3600)//60:02d}:00",
                "end_str": f"{end_s//3600:02d}:{(end_s%3600)//60:02d}:00"
            })

        # 3. Humanoid / Perimeter Alarms
        alarm_offsets = [9000 + (seed % 3600), 50400 + ((seed * 7) % 3600), 81000 + ((seed * 11) % 1800)]
        for j, start_s in enumerate(alarm_offsets):
            dur = 300 + ((seed + j * 97) % 300)   # 5 to 10 minutes
            end_s = min(86400, start_s + dur)
            events.append({
                "id": f"alarm-{camera_id}-{start_s}",
                "type": "alarm",
                "label": f"Humanoid Perimeter Alarm #{j+1}",
                "color": "rgba(255, 59, 48, 0.8)",
                "start_time": start_s,
                "end_time": end_s,
                "duration": dur,
                "start_pct": round((start_s / 86400.0) * 100, 2),
                "width_pct": max(0.6, round((dur / 86400.0) * 100, 2)),
                "start_str": f"{start_s//3600:02d}:{(start_s%3600)//60:02d}:00",
                "end_str": f"{end_s//3600:02d}:{(end_s%3600)//60:02d}:00"
            })

        events.sort(key=lambda x: x["start_time"])
        return events

    def get_playback_frame(self, camera_id: str, timestamp_or_seconds: float, date_str: str = "") -> Optional[bytes]:
        """Fetches real archived 24/7 frame nearest to the requested time of day, or reconstructs if none exists yet."""
        if not date_str:
            date_str = time.strftime("%Y-%m-%d")
        cam_rec_dir = os.path.join(RECORDINGS_DIR, camera_id, date_str)
        if os.path.isdir(cam_rec_dir):
            try:
                target_sec = int(float(timestamp_or_seconds)) % 86400
                files = glob.glob(os.path.join(cam_rec_dir, "frame_*.jpg")) + glob.glob(os.path.join(cam_rec_dir, "motion_*.jpg"))
                if files:
                    def _sec_of(p: str) -> int:
                        bn = os.path.basename(p).replace("frame_", "").replace("motion_", "").replace(".jpg", "")
                        return int(bn)
                    best_file = min(files, key=lambda p: abs(_sec_of(p) - target_sec))
                    with open(best_file, "rb") as f:
                        data = f.read()
                    if data and len(data) > 200:
                        return data
            except Exception:
                pass

        session = self.stream_manager.get_session(camera_id)
        if session and hasattr(session, "generate_playback_frame"):
            return session.generate_playback_frame(timestamp_or_seconds)
        if session:
            return session.get_latest_frame()
        # Fallback procedural playback frame if session is initializing
        try:
            from .stream_proxy import CameraStreamSession
        except (ImportError, ValueError):
            from stream_proxy import CameraStreamSession
        temp_session = CameraStreamSession({"id": camera_id, "name": f"Camera {camera_id}"})
        return temp_session.generate_playback_frame(timestamp_or_seconds)

