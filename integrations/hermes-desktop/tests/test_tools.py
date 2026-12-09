"""Tool contract test: register(ctx) → host_dir_request → card → resume.

Needs the Hermes source tree on PYTHONPATH (it imports
``gateway.session_context`` for the bound session key).

    HERMES_HOME=/tmp/hd-test python tests/test_tools.py
"""

import importlib.util
import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

HOME = Path(tempfile.mkdtemp(prefix="hd-tool-"))
PROJECTS = Path(tempfile.mkdtemp(prefix="hd-projects-"))
os.environ["HERMES_HOME"] = str(HOME)
os.environ["HOST_DIRS_CLI"] = str(ROOT / "tests" / "fake_agent_manager")
os.environ["FAKE_AGM_STATE"] = str(HOME / "fake-agm.json")
(PROJECTS / "project").mkdir()

import gateway.session_context as session_context

session_context.bound_session_key = lambda: "sess-test"

from hostdirs import service, store


class Ctx:
    profile_name = "default"

    def __init__(self):
        self.tools = {}
        self.cards = []
        self.injected = []

    def register_tool(self, name, toolset, schema, handler, **kwargs):
        self.tools[name] = handler

    def post_card(self, card, **kwargs):
        self.cards.append(card)
        return {"ok": True, "status": "queued", "card_id": card["id"]}

    def inject_message(self, text, role="user", session_key=None):
        self.injected.append((text, session_key))
        return True


spec = importlib.util.spec_from_file_location("hd_plugin", f"{ROOT}/__init__.py")
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)

ctx = Ctx()
plugin.register(ctx)
assert set(ctx.tools) == {"host_dir_request", "host_dirs_list"}

result = json.loads(ctx.tools["host_dir_request"](
    {"path": str(PROJECTS / "project"), "mode": "rw", "reason": "need the repo"}))
print("TOOL:", json.dumps(result, ensure_ascii=False))
assert result["ok"] and result["status"] == "pending" and result["card"] is True
assert ctx.cards[0]["directive"] == {"name": "hostdirs", "attrs": {"id": result["request_id"]}}

request = store.get(result["request_id"])
assert request and request["status"] == "pending" and request["session_key"] == "sess-test"

listing = json.loads(ctx.tools["host_dirs_list"]({}))
assert listing["ok"] and listing["agent"] == "hermes-desktop"

service.decide(request, "approve", mode="rw")
deadline = time.time() + 5
while time.time() < deadline and not ctx.injected:
    time.sleep(0.2)
print("INJECTED:", ctx.injected)
assert ctx.injected and "approved" in ctx.injected[0][0]
assert ctx.injected[0][1] == "sess-test"

bad = json.loads(ctx.tools["host_dir_request"]({"path": str(PROJECTS / "missing")}))
assert bad["ok"] is False and bad["error"] == "INVALID_PATH"

print("\nTOOLS OK")
