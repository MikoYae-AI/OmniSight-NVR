"""Unit tests for OmniSight-NVR native Apple HomeKit (HAP) Bridge."""

import os
import tempfile
import unittest

from backend.homekit_bridge import (
    HomeKitBridgeManager,
    format_homekit_pin,
    generate_setup_uri,
    sanitize_homekit_pin,
)


class _DummyConfigManager:
    def __init__(self, cameras):
        self._cameras = cameras

    def get_all_cameras(self):
        return list(self._cameras)

    def get_camera(self, cam_id):
        for c in self._cameras:
            if c["id"] == cam_id:
                return c
        return None


class TestHomeKitBridge(unittest.TestCase):
    def test_pin_sanitization_and_formatting(self):
        self.assertEqual(sanitize_homekit_pin("195-50-224"), "19550224")
        self.assertEqual(format_homekit_pin("38291405"), "382-91-405")
        # Forbidden Apple HAP PINs fall back safely
        self.assertEqual(sanitize_homekit_pin("123-45-678"), "19550224")
        self.assertEqual(sanitize_homekit_pin("000-00-000"), "19550224")

    def test_apple_xhm_setup_uri_format(self):
        uri = generate_setup_uri("19550224", "OMN1")
        self.assertTrue(uri.startswith("X-HM://"))
        body = uri[len("X-HM://"):]
        self.assertEqual(len(body), 13)  # 9 base36 payload chars + 4 Setup ID chars
        self.assertTrue(body.endswith("OMN1"))

    def test_yaml_generation_and_pairing_preservation(self):
        cams = [
            {
                "id": "cam-hikvision-13",
                "name": "Hikvision DS-2CD2420F-IW (Live)",
                "ip": "192.168.1.13",
                "port": 554,
                "stream_url": "rtsp://admin:pass@192.168.1.13:554/Streaming/Channels/101",
                "is_simulated": False,
            },
            {
                "id": "cam-sim-01",
                "name": "Sim Cam",
                "stream_url": "sim://demo",
                "is_simulated": True,
            },
        ]
        with tempfile.TemporaryDirectory() as tmp:
            mgr = HomeKitBridgeManager(tmp, _DummyConfigManager(cams))
            exported = mgr.write_go2rtc_config(preserve_pairings=True)
            self.assertEqual(len(exported), 1)
            self.assertEqual(exported[0]["camera_id"], "cam-hikvision-13")

            yaml_file = os.path.join(tmp, "go2rtc_homekit.yaml")
            with open(yaml_file, "r", encoding="utf-8") as f:
                yaml_text = f.read()
            self.assertIn("cam_hikvision_13:", yaml_text)
            self.assertIn('pin: "19550224"', yaml_text)
            self.assertNotIn("cam_sim_01:", yaml_text)

            # Simulate go2rtc saving a pairing line back to YAML
            with open(yaml_file, "a", encoding="utf-8") as f:
                f.write('    pairings:\n      - "client_id=test-iphone-uuid&public=deadbeef&permissions=1"\n')

            exported_again = mgr.write_go2rtc_config(preserve_pairings=True)
            self.assertTrue(exported_again[0]["paired"])
            with open(yaml_file, "r", encoding="utf-8") as f:
                yaml_after = f.read()
            self.assertIn("test-iphone-uuid", yaml_after)

            # Status reports QR SVG and paired flag cleanly
            st = mgr.get_status()
            self.assertEqual(len(st["cameras"]), 2)
            hik = next(c for c in st["cameras"] if c["camera_id"] == "cam-hikvision-13")
            self.assertTrue(hik["paired"])
            self.assertTrue(hik["setup_uri"].startswith("X-HM://"))


if __name__ == "__main__":
    unittest.main()
