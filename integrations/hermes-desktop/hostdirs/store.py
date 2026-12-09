"""Small durable store for approval requests and panel settings.

Both the tool thread and the FastAPI routes live in the gateway process, so one
process-wide lock plus an atomic replace is enough. The directory comes from
``plugins.plugin_storage.plugin_data_dir`` and survives plugin updates.
"""

from __future__ import annotations

import json
import os
import secrets
import threading
import time
from pathlib import Path

PLUGIN_ID = "hermes-host-dirs"
_LOCK = threading.RLock()
_MAX_REQUESTS = 200


def data_dir() -> Path:
    try:
        from plugins.plugin_storage import plugin_data_dir

        return plugin_data_dir(PLUGIN_ID)
    except Exception:
        # Outside a Hermes process (unit tests) fall back to the env var.
        root = Path(os.environ.get("HOST_DIRS_DATA") or Path.home() / ".hermes" / "plugin-data" / PLUGIN_ID)
        root.mkdir(parents=True, exist_ok=True)
        return root


def _path(name: str) -> Path:
    return data_dir() / name


def _read(name: str, default):
    try:
        with _path(name).open("r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


def _write(name: str, value) -> None:
    path = _path(name)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


def settings() -> dict:
    with _LOCK:
        raw = _read("settings.json", {})
    if not isinstance(raw, dict):
        raw = {}
    return {
        "cli_path": str(raw.get("cli_path") or ""),
        "default_agent": str(raw.get("default_agent") or ""),
    }


def save_settings(values: dict) -> dict:
    current = settings()
    for key in ("cli_path", "default_agent"):
        if key in values and values[key] is not None:
            current[key] = str(values[key]).strip()
    with _LOCK:
        _write("settings.json", current)
    return current


def _requests() -> list[dict]:
    raw = _read("requests.json", [])
    return [item for item in raw if isinstance(item, dict)] if isinstance(raw, list) else []


def list_requests(status: str | None = None) -> list[dict]:
    with _LOCK:
        items = _requests()
    if status:
        items = [item for item in items if item.get("status") == status]
    return sorted(items, key=lambda item: item.get("created_at", 0), reverse=True)


def get(request_id: str) -> dict | None:
    with _LOCK:
        for item in _requests():
            if item.get("id") == request_id:
                return dict(item)
    return None


def create(*, agent: str, profile: str, host_path: str, mode: str, reason: str,
           session_key: str = "") -> dict:
    now = time.time()
    request = {
        "id": "hdc-" + secrets.token_hex(8),
        "agent": agent,
        "profile": profile,
        "host_path": host_path,
        "mode": mode if mode in {"ro", "rw"} else "ro",
        "reason": reason,
        "status": "pending",
        "created_at": now,
        "updated_at": now,
        "session_key": session_key,
        "card": {},
        "result": {},
        "container_path": "",
        "error": "",
        "warning": "",
    }
    with _LOCK:
        items = _requests()
        items.append(request)
        items = sorted(items, key=lambda item: item.get("created_at", 0), reverse=True)[:_MAX_REQUESTS]
        _write("requests.json", items)
    return dict(request)


def update(request_id: str, **fields) -> dict | None:
    with _LOCK:
        items = _requests()
        updated = None
        for item in items:
            if item.get("id") == request_id:
                item.update(fields)
                item["updated_at"] = time.time()
                updated = dict(item)
                break
        if updated is not None:
            _write("requests.json", items)
        return updated


def wait(request_id: str, timeout: float = 1800.0, poll: float = 0.5) -> dict | None:
    deadline = time.monotonic() + timeout
    while True:
        request = get(request_id)
        if request is None or request.get("status") != "pending":
            return request
        if time.monotonic() >= deadline:
            return request
        time.sleep(poll)


def expire_stale(max_age_s: float = 7 * 24 * 3600) -> None:
    now = time.time()
    with _LOCK:
        items = _requests()
        changed = False
        for item in items:
            if item.get("status") == "pending" and now - float(item.get("created_at") or 0) > 1800:
                item["status"] = "expired"
                item["error"] = "the request expired before a decision"
                item["updated_at"] = now
                changed = True
            elif item.get("status") != "pending" and now - float(item.get("created_at") or 0) > max_age_s:
                changed = True
        if changed:
            items = [i for i in items if i.get("status") == "pending"
                     or now - float(i.get("created_at") or 0) <= max_age_s]
            _write("requests.json", items)
