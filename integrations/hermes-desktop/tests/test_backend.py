"""Backend contract test: routes → fake agent-manager → JSON.

Run with the Python that runs Hermes (it needs fastapi, the plugin storage
helper and HERMES_HOME):

    HERMES_HOME=/tmp/hd-test python tests/test_backend.py
"""

import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

HOME = Path(tempfile.mkdtemp(prefix="hd-test-"))
PROJECTS = Path(tempfile.mkdtemp(prefix="hd-projects-"))
os.environ["HERMES_HOME"] = str(HOME)
os.environ["HOST_DIRS_CLI"] = str(ROOT / "tests" / "fake_agent_manager")
os.environ["FAKE_AGM_STATE"] = str(HOME / "fake-agm.json")
for name in ("project", "project2"):
    (PROJECTS / name).mkdir()

from fastapi import FastAPI
from fastapi.testclient import TestClient

from dashboard.plugin_api import router
from hostdirs import store

app = FastAPI()
app.include_router(router, prefix="/api/plugins/hermes-host-dirs")
client = TestClient(app)
BASE = "/api/plugins/hermes-host-dirs"


def show(label, response):
    data = response.json()
    print(f"\n== {label} ({response.status_code}) ==")
    print(json.dumps(data, ensure_ascii=False)[:600])
    return data


show("health", client.get(f"{BASE}/health"))
show("settings", client.post(f"{BASE}/settings", json={"cli_path": os.environ["HOST_DIRS_CLI"]}))

state = show("state", client.get(f"{BASE}/state"))
assert state["ok"] and state["agents"][0]["name"] == "hermes-desktop"
assert state["summary"]["state"] == "live"
assert state["summary"]["mountTarget"] == "/workspace/dyn"

added = show("add ro", client.post(f"{BASE}/mounts", json={
    "agent": "hermes-desktop", "host_path": str(PROJECTS / "project"), "mode": "ro"}))
assert added["ok"] and added["container_path"] == "/workspace/dyn/project"
assert added["mount"]["readOnly"] is True

dup = show("duplicate", client.post(f"{BASE}/mounts", json={
    "agent": "hermes-desktop", "host_path": str(PROJECTS / "project"), "mode": "rw"}))
assert dup["ok"] is False and dup["error"] == "MOUNT_EXISTS"

changed = show("writable", client.patch(f"{BASE}/mounts", json={
    "agent": "hermes-desktop", "name": "project", "read_only": False}))
assert changed["ok"] and changed["mount"]["readOnly"] is False and changed["changed"] is True

request = store.create(agent="hermes-desktop", profile="default",
                       host_path=str(PROJECTS / "project2"), mode="ro",
                       reason="test", session_key="sess")
approved = show("approve", client.post(f"{BASE}/requests/{request['id']}/decision",
                                        json={"action": "approve", "mode": "rw"}))
assert approved["ok"] and approved["request"]["status"] == "approved"
assert approved["request"]["container_path"] == "/workspace/dyn/project2"

second = store.create(agent="hermes-desktop", profile="default",
                      host_path=str(PROJECTS / "project"), mode="ro", reason="deny")
denied = show("deny", client.post(f"{BASE}/requests/{second['id']}/decision",
                                   json={"action": "deny"}))
assert denied["ok"] and denied["request"]["status"] == "denied"

removed = show("remove", client.delete(f"{BASE}/mounts", params={
    "agent": "hermes-desktop", "name": "project"}))
assert removed["ok"] and removed["removed"] == "project"

bad = show("bad path", client.post(f"{BASE}/mounts", json={
    "agent": "hermes-desktop", "host_path": str(PROJECTS / "missing"), "mode": "ro"}))
assert bad["ok"] is False and bad["error"] == "INVALID_PATH"

print("\nBACKEND OK")
