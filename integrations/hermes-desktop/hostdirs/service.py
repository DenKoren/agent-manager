"""Mount operations, built on the agent-manager CLI contract.

Every function is pure data in/out: no HTTP, no FastAPI, no Desktop. The tool
half and the plugin backend both call these, so the two surfaces cannot drift.
"""

from __future__ import annotations

import os
from pathlib import Path

from . import cli, store

MOUNT_KEYS = ("name", "hostPath", "readOnly", "samePath", "active")


class ServiceError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _run(args, settings, timeout=40.0):
    try:
        return cli.run(args, settings, timeout=timeout)
    except cli.CliError as exc:
        raise ServiceError(exc.code, exc.message) from exc


def agents(settings: dict | None = None) -> list[dict]:
    value = _run(["ls"], settings)
    return value if isinstance(value, list) else []


def status(agent: str, settings: dict | None = None) -> dict:
    value = _run(["status", agent], settings)
    if not isinstance(value, dict):
        raise ServiceError("CLI_BAD_OUTPUT", "agent-manager status returned an unexpected value")
    return value


def agent_for_profile(profile: str, settings: dict | None = None, preferred: str = "") -> dict | None:
    items = agents(settings)
    if preferred:
        for item in items:
            if item.get("name") == preferred:
                return item
    for item in items:
        if item.get("type") == "hermes-desktop" and (
            (item.get("options") or {}).get("profile", "default") == profile
        ):
            return item
    return None


def summarize(value: dict) -> dict:
    setup = value.get("setup") or {}
    target = setup.get("mountTarget") or ""
    containers = value.get("containers") or []
    running = [c for c in containers if c.get("running")]
    if not containers:
        state, message = "no_container", "The sandbox is not running. Start a chat or run a command in it."
    elif not running:
        state, message = "stopped", "The sandbox container is stopped."
    elif any(c.get("stale") for c in running):
        state, message = "stale", (
            "The sandbox started before its drop zone. Restart the container "
            "(or run `agent-manager watch --remove-stale`) so it can see new mounts."
        )
    elif any(c.get("mountTarget") == target and c.get("propagation") == "rslave" for c in running):
        state, message = "live", "Live mounts are working."
    else:
        state, message = "no_zone", (
            "The sandbox does not bind the drop zone. Apply the `--mount` flag and restart the container."
        )
    return {
        "state": state,
        "message": message,
        "mountTarget": target,
        "zone": setup.get("dropZone") or "",
        "containers": [
            {
                "name": c.get("name"),
                "running": bool(c.get("running")),
                "mountTarget": c.get("mountTarget"),
                "propagation": c.get("propagation"),
                "stale": bool(c.get("stale")),
            }
            for c in containers
        ],
    }


def state(agent_name: str = "", settings: dict | None = None) -> dict:
    settings = settings or store.settings()
    items = agents(settings)
    chosen = agent_name or settings.get("default_agent") or ""
    if not chosen:
        for item in items:
            if item.get("type") == "hermes-desktop":
                chosen = item.get("name", "")
                break
    if not chosen and items:
        chosen = items[0].get("name", "")
    value = status(chosen, settings) if chosen else None
    return {
        "agents": items,
        "agent": chosen,
        "status": value,
        "summary": summarize(value) if value else None,
        "mounts": (value or {}).get("mounts") or [],
        "pending": store.list_requests("pending"),
        "settings": settings,
    }


def _container_path(value: dict, name: str) -> str:
    target = ((value.get("setup") or {}).get("mountTarget") or "").rstrip("/")
    return f"{target}/{name}" if target and name else ""


def _protected_roots() -> list:
    roots = [Path.home() / ".ssh", Path("/proc"), Path("/sys"), Path("/dev")]
    try:
        from hermes_constants import get_hermes_home

        roots.append(Path(get_hermes_home()))
    except Exception:
        pass
    out = []
    for root in roots:
        try:
            out.append(root.resolve())
        except OSError:
            continue
    return out


def _refuse_protected(path: str) -> None:
    target = Path(path).resolve()
    for root in _protected_roots():
        if target == root or root in target.parents:
            raise ServiceError(
                "PROTECTED_PATH",
                f"{path} is inside {root}; Hermes data, SSH keys and kernel filesystems cannot be shared.",
            )


def add_mount(agent: str, host_path: str, mode: str, name: str = "",
              settings: dict | None = None) -> dict:
    if not agent:
        raise ServiceError("NO_AGENT", "no agent-manager agent selected")
    if mode not in {"ro", "rw"}:
        raise ServiceError("INVALID_MODE", "mode must be ro or rw")
    host_path = os.path.abspath(os.path.expanduser(host_path))
    if not os.path.isdir(host_path):
        raise ServiceError("INVALID_PATH", f"not a directory: {host_path}")
    _refuse_protected(host_path)
    args = ["mounts", "add", agent, host_path]
    if name:
        args.append(name)
    args.append("--rw" if mode == "rw" else "--ro")
    mount = _run(args, settings)
    value = status(agent, settings)
    summary = summarize(value)
    container_path = _container_path(value, (mount or {}).get("name", ""))
    warning = ""
    if summary["state"] in {"stale", "no_zone", "no_container"}:
        warning = summary["message"]
    return {
        "mount": mount,
        "container_path": container_path,
        "summary": summary,
        "warning": warning,
    }


def remove_mount(agent: str, name: str, settings: dict | None = None) -> dict:
    if not agent or not name:
        raise ServiceError("INVALID_ARGUMENT", "agent and mount name are required")
    _run(["mounts", "rm", agent, name], settings)
    value = status(agent, settings)
    return {"removed": name, "summary": summarize(value), "mounts": value.get("mounts") or []}


def set_mode(agent: str, name: str, read_only: bool, settings: dict | None = None) -> dict:
    value = status(agent, settings)
    mount = next((m for m in value.get("mounts") or [] if m.get("name") == name), None)
    if mount is None:
        raise ServiceError("MOUNT_NOT_FOUND", f"agent {agent!r} has no mount {name!r}")
    if bool(mount.get("readOnly")) == bool(read_only):
        return {"mount": mount, "summary": summarize(value), "changed": False}
    host_path = mount.get("hostPath") or ""
    _run(["mounts", "rm", agent, name], settings)
    try:
        result = add_mount(agent, host_path, "ro" if read_only else "rw", name=name, settings=settings)
    except ServiceError:
        # Put the old mount back; a failed mode switch must not silently drop access.
        try:
            add_mount(agent, host_path, "ro" if mount.get("readOnly") else "rw", name=name, settings=settings)
        except ServiceError:
            pass
        raise
    result["changed"] = True
    return result


def decide(request: dict, action: str, *, mode: str | None = None, path: str | None = None,
           settings: dict | None = None) -> dict:
    """Apply a user decision to a request and return the updated request."""
    request_id = request.get("id", "")
    if request.get("status") != "pending":
        return request
    if action == "deny":
        return store.update(request_id, status="denied", decision="deny",
                            error="") or request
    if action != "approve":
        raise ServiceError("INVALID_ACTION", "action must be approve or deny")
    chosen_mode = (mode or request.get("mode") or "ro").lower()
    if chosen_mode not in {"ro", "rw"}:
        chosen_mode = "ro"
    chosen_path = (path or request.get("host_path") or "").strip()
    try:
        result = add_mount(request.get("agent", ""), chosen_path, chosen_mode, settings=settings)
    except ServiceError as exc:
        return store.update(request_id, status="failed", decision="approve",
                            error=f"{exc.code}: {exc.message}") or request
    summary = result.get("summary") or {}
    return store.update(
        request_id,
        status="approved",
        decision="approve",
        mode=chosen_mode,
        host_path=os.path.abspath(os.path.expanduser(chosen_path)),
        container_path=result.get("container_path", ""),
        warning=result.get("warning", ""),
        result={"mount": result.get("mount"), "summary": summary},
        error="",
    ) or request
