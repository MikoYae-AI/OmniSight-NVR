"""
Tests for OmniSight 3.0 Account-Gated Per-User Tunnel Routing.

Verifies:
  1. Unauthenticated visitors hit the Account Gate and do not auto-connect or silently auto-login.
  2. Owner accounts (nimuthu, mikoyae-ai, admin, owner email) automatically route to the
     Raspberry Pi relay IP (192.168.1.7) on LAN or the Pi's active Cloudflare tunnel on HTTPS.
  3. Non-owner accounts NEVER receive the owner's Pi IP or Pi tunnel; they are sent to the
     Tunnel Selector until they choose their own tunnel (or standalone mode).
  4. Both index.html and static/index.html ship the Account Gate + Tunnel Selector markup
     and stay bit-for-bit synchronized.
"""

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP_JS = os.path.join(REPO_ROOT, "static", "js", "app.js")
HTML_COPIES = [
    os.path.join(REPO_ROOT, "index.html"),
    os.path.join(REPO_ROOT, "static", "index.html"),
]
NODE = shutil.which("node")


def read(path):
    with open(path, "r", encoding="utf-8") as fh:
        return fh.read()


def extract_function(source, name):
    for prefix in (f"async function {name}(", f"function {name}("):
        idx = source.find(prefix)
        if idx != -1:
            start = idx
            break
    else:
        raise AssertionError(f"function {name} not found in app.js")

    depth = 0
    opened = False
    for offset in range(start, len(source)):
        ch = source[offset]
        if ch == "{":
            depth += 1
            opened = True
        elif ch == "}":
            depth -= 1
            if opened and depth == 0:
                return source[start : offset + 1]
    raise AssertionError(f"unbalanced braces while extracting {name}")


class TestAccountTunnelRouting(unittest.TestCase):
    def test_html_contains_account_gate_and_tunnel_selector(self):
        digests = set()
        for path in HTML_COPIES:
            content = read(path)
            digests.add(hashlib.sha256(content.encode("utf-8")).hexdigest())
            self.assertIn('id="accountGateOverlay"', content)
            self.assertIn('id="accountSignInForm"', content)
            self.assertIn('id="accountSignUpForm"', content)
            self.assertIn('id="tunnelSelectorOverlay"', content)
            self.assertIn('id="tunnelModeGrid"', content)
            self.assertIn('id="activeTunnelRoutePill"', content)
            self.assertIn('id="btnSwitchTunnelNav"', content)
            self.assertNotIn("hp250.tailccebcc.ts.net", content)
        self.assertEqual(len(digests), 1, "index.html and static/index.html must stay identical")

    def test_detect_backend_has_no_silent_admin123_autologin(self):
        source = read(APP_JS)
        fn = extract_function(source, "detectBackend")
        self.assertNotIn("admin123", fn)

    def test_app_js_and_active_tunnel_json_are_syntactically_valid(self):
        tunnel_path = os.path.join(REPO_ROOT, "data", "active_tunnel.json")
        with open(tunnel_path, "r", encoding="utf-8") as fh:
            meta = json.load(fh)
        self.assertIn("cloud_url", meta)
        if NODE:
            res = subprocess.run([NODE, "--check", APP_JS], capture_output=True, text=True, timeout=15)
            self.assertEqual(res.returncode, 0, f"app.js syntax error:\n{res.stderr}")

    @unittest.skipUnless(NODE, "node is required to execute JS routing helpers")
    def test_owner_vs_non_owner_tunnel_routing_rules(self):
        source = read(APP_JS)
        # Extract constants + pure routing functions
        start = source.index("const OWNER_IDENTIFIERS")
        end = source.index("function isActiveAccountOwner()")
        routing_slice = source[start:end]

        script = f"""
        {routing_slice}

        const out = {{
          ownerCheckNimuthu: isOwnerIdentifier("Nimuthu "),
          ownerCheckNimuthuGanegoda: isOwnerIdentifier("NimuthuGanegoda"),
          ownerCheckEmail: isOwnerIdentifier("nimuthumethsenganegoda@gmail.com"),
          ownerCheckMiko: isOwnerIdentifier("MikoYae-AI"),
          ownerCheckAdmin: isOwnerIdentifier("admin"),
          nonOwnerCheck: isOwnerIdentifier("alex_home"),
          emptyCheck: isOwnerIdentifier(""),

          unauthPlan: resolveAccountTunnelPlan(null, {{ pageProtocol: "https:" }}),

          ownerHttpsPlan: resolveAccountTunnelPlan(
            {{ username: "nimuthu", role: "owner" }},
            {{
              pageProtocol: "https:",
              isGithubPages: true,
              discoveredPiTunnel: "https://pi-relay.trycloudflare.com"
            }}
          ),

          ownerLanPlan: resolveAccountTunnelPlan(
            {{ username: "nimuthu", role: "owner" }},
            {{
              pageProtocol: "http:",
              isGithubPages: false,
              localOrigin: false,
              discoveredPiTunnel: "https://pi-relay.trycloudflare.com"
            }}
          ),

          userFirstLoginPlan: resolveAccountTunnelPlan(
            {{ username: "alex_home", role: "user" }},
            {{
              pageProtocol: "https:",
              isGithubPages: true,
              discoveredPiTunnel: "https://pi-relay.trycloudflare.com"
            }}
          ),

          userCustomTunnelPlan: resolveAccountTunnelPlan(
            {{ username: "alex_home", role: "user" }},
            {{
              pageProtocol: "https:",
              isGithubPages: true,
              discoveredPiTunnel: "https://pi-relay.trycloudflare.com",
              userTunnelMode: "cloudflare",
              userSavedTunnel: "https://alex-nvr.trycloudflare.com/"
            }}
          ),

          userStandalonePlan: resolveAccountTunnelPlan(
            {{ username: "alex_home", role: "user" }},
            {{
              pageProtocol: "https:",
              discoveredPiTunnel: "https://pi-relay.trycloudflare.com",
              userTunnelMode: "standalone"
            }}
          )
        }};
        console.log(JSON.stringify(out));
        """

        with tempfile.TemporaryDirectory() as tmp:
            js_file = os.path.join(tmp, "check_routing.js")
            with open(js_file, "w", encoding="utf-8") as fh:
                fh.write(script)
            res = subprocess.run([NODE, js_file], capture_output=True, text=True, timeout=15)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout.strip().splitlines()[-1])

        self.assertTrue(data["ownerCheckNimuthu"])
        self.assertTrue(data["ownerCheckNimuthuGanegoda"])
        self.assertTrue(data["ownerCheckEmail"])
        self.assertTrue(data["ownerCheckMiko"])
        self.assertTrue(data["ownerCheckAdmin"])
        self.assertFalse(data["nonOwnerCheck"])
        self.assertFalse(data["emptyCheck"])

        # Unauthenticated
        self.assertTrue(data["unauthPlan"]["requiresAccountGate"])
        self.assertEqual(data["unauthPlan"]["candidates"], [])

        # Owner HTTPS -> auto Pi Cloudflare tunnel
        self.assertTrue(data["ownerHttpsPlan"]["autoPi"])
        self.assertFalse(data["ownerHttpsPlan"]["requiresSelector"])
        self.assertEqual(data["ownerHttpsPlan"]["relayIp"], "192.168.1.7")
        self.assertEqual(data["ownerHttpsPlan"]["candidates"], ["https://pi-relay.trycloudflare.com"])

        # Owner LAN HTTP -> auto Pi IP 192.168.1.7:8080
        self.assertTrue(data["ownerLanPlan"]["autoPi"])
        self.assertFalse(data["ownerLanPlan"]["requiresSelector"])
        self.assertEqual(data["ownerLanPlan"]["candidates"][0], "http://192.168.1.7:8080")

        # Non-owner first login -> requires Tunnel Selector, never leaks Pi tunnel or 192.168.1.7
        self.assertFalse(data["userFirstLoginPlan"]["autoPi"])
        self.assertTrue(data["userFirstLoginPlan"]["requiresSelector"])
        self.assertEqual(data["userFirstLoginPlan"]["candidates"], [])

        # Non-owner with custom tunnel -> uses ONLY their selected tunnel
        self.assertFalse(data["userCustomTunnelPlan"]["autoPi"])
        self.assertFalse(data["userCustomTunnelPlan"]["requiresSelector"])
        self.assertEqual(data["userCustomTunnelPlan"]["candidates"], ["https://alex-nvr.trycloudflare.com"])
        self.assertNotIn("https://pi-relay.trycloudflare.com", data["userCustomTunnelPlan"]["candidates"])
        self.assertNotIn("http://192.168.1.7:8080", data["userCustomTunnelPlan"]["candidates"])

        # Non-owner standalone
        self.assertFalse(data["userStandalonePlan"]["autoPi"])
        self.assertFalse(data["userStandalonePlan"]["requiresSelector"])
        self.assertEqual(data["userStandalonePlan"]["mode"], "standalone")
        self.assertEqual(data["userStandalonePlan"]["candidates"], [])


if __name__ == "__main__":
    unittest.main()
