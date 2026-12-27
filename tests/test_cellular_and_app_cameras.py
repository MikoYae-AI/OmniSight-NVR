"""
Unit tests for 4G/5G SIM-Card Camera Integration & App-Only Wi-Fi Camera Connector.
"""

import json
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from backend.server import OmniSightHandler, config_manager


class TestCellularAndAppCameras(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port = 8905
        cls.server = ThreadingHTTPServer(("127.0.0.1", cls.port), OmniSightHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        time.sleep(0.3)

        session = config_manager.authenticate_user("admin", "admin123")
        cls.token = session["token"]
        cls.created_ids = []

    @classmethod
    def tearDownClass(cls):
        for cid in cls.created_ids:
            config_manager.delete_camera(cid)
        cls.server.shutdown()
        cls.server.server_close()

    def _req(self, path, method="GET", payload=None, headers=None):
        hdrs = {"Authorization": f"Bearer {self.token}"}
        if headers:
            hdrs.update(headers)
        data = None
        if isinstance(payload, dict):
            data = json.dumps(payload).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
        elif isinstance(payload, bytes):
            data = payload
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, headers=hdrs, method=method)
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_01_app_camera_profiles_catalog(self):
        status, data = self._req("/api/app-camera-profiles")
        self.assertEqual(status, 200)
        for app_key in ("tapo", "ezviz", "imou", "v380", "yoosee", "tuya", "icsee", "wyze", "eufy"):
            self.assertIn(app_key, data)
            self.assertIn("rtsp_template", data[app_key])
            self.assertIn("unlock_steps", data[app_key])

    def test_02_register_4g_sim_camera_and_authenticated_jpeg_push(self):
        status, res = self._req("/api/cameras/register-cellular", method="POST", payload={
            "name": "Solar Gate 4G Test",
            "mode": "push",
            "carrier": "Dialog 4G",
            "resolution": "1280x720"
        })
        self.assertEqual(status, 201)
        cam_id = res["camera"]["id"]
        self.created_ids.append(cam_id)
        key = res["ingest_key"]
        self.assertTrue(key)
        self.assertIn(f"/api/cameras/{cam_id}/push?key={key}", res["http_push_url"])

        # Push with wrong key must fail with 401
        bad_req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/cameras/{cam_id}/push?key=wrongkey",
            data=b"\xff\xd8\xff\xe0" + b"\x00" * 120 + b"\xff\xd9",
            headers={"Content-Type": "image/jpeg"},
            method="POST"
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(bad_req, timeout=5.0)
        self.assertEqual(ctx.exception.code, 401)

        # Push raw binary JPEG with valid key succeeds (no user Bearer token needed for 4G camera!)
        good_req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/cameras/{cam_id}/push?key={key}",
            data=b"\xff\xd8\xff\xe0" + b"\x00" * 120 + b"\xff\xd9",
            headers={"Content-Type": "image/jpeg"},
            method="POST"
        )
        with urllib.request.urlopen(good_req, timeout=5.0) as resp:
            self.assertEqual(resp.status, 200)
            body = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(body["status"], "ok")
            self.assertGreater(body["bytes"], 100)

    def test_03_app_only_wifi_camera_connect_and_probe(self):
        status, probe = self._req("/api/cameras/app-connect", method="POST", payload={
            "app": "ezviz",
            "ip": "127.0.0.1",
            "username": "admin",
            "password": "ABCDEF",
            "probe_only": True
        })
        self.assertEqual(status, 200)
        self.assertEqual(probe["generated_rtsp_url"], "rtsp://admin:ABCDEF@127.0.0.1:554/h264_stream")

        status2, added = self._req("/api/cameras/app-connect", method="POST", payload={
            "app": "tapo",
            "name": "Tapo Test App Cam",
            "bridge_url": "rtsp://127.0.0.1:8554/tapo_test",
            "probe_only": False
        })
        self.assertEqual(status2, 201)
        self.created_ids.append(added["camera"]["id"])
        self.assertEqual(added["camera"]["app_ecosystem"], "tapo")
        self.assertEqual(added["camera"]["resolution"], "1280x720")


if __name__ == "__main__":
    unittest.main()
