"""Host directories for Hermes sandboxes, managed through agent-manager.

The package has three parts:

* the Python half (this module and ``hostdirs/``) registers the agent tools and
  posts the approval card;
* ``dashboard/plugin_api.py`` is the backend the Desktop panel talks to;
* ``desktop/plugin.js`` is the panel, the page and the inline card.

Nothing here mounts anything on its own: every mount is executed by
``agent-manager`` after a user decision, either in the card or in the panel.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import threading

logger = logging.getLogger(__name__)

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:  # make ``hostdirs`` importable however the plugin was loaded
    sys.path.insert(0, _HERE)

from hostdirs import service, store  # noqa: E402

_PLUGIN_ID = "hermes-host-dirs"


def _err(code: str, message: str, **extra) -> str:
    return json.dumps({"ok": False, "error": code, "message": message, **extra})


def _bound_session_key() -> str:
    try:
        from gateway.session_context import bound_session_key

        return bound_session_key() or ""
    except Exception:
        return ""


def _watch_decision(ctx, request_id: str, session_key: str) -> None:
    """Wait for the card decision, then wake the chat with the result.

    Best effort: ``inject_message`` is only allowed when the user granted
    ``plugins.entries.hermes-host-dirs.allow_gateway_injection``. Without it the
    card still shows the final state; the agent can call ``host_dirs_list`` on
    its next turn.
    """

    def run() -> None:
        try:
            req = store.wait(request_id, timeout=1800)
        except Exception:
            logger.exception("host-dirs: waiting for request %s failed", request_id)
            return
        if not req or req.get("status") not in {"approved", "denied", "failed"}:
            return
        if req["status"] == "approved":
            text = (
                f"[host-dirs] The user approved {req['host_path']} ({req['mode']}). "
                f"The directory is available at {req.get('container_path') or 'the agent mount root'}. "
                "Continue with that path."
            )
        elif req["status"] == "denied":
            text = (
                f"[host-dirs] The user denied access to {req['host_path']}. "
                "Do not retry the same path unless the user asks for it."
            )
        else:
            text = (
                f"[host-dirs] The request for {req['host_path']} failed: "
                f"{req.get('error') or 'unknown error'}."
            )
        if not session_key:
            return
        try:
            ctx.inject_message(text, role="user", session_key=session_key)
        except Exception:
            logger.debug("host-dirs: inject_message unavailable", exc_info=True)

    threading.Thread(target=run, name=f"host-dirs-{request_id}", daemon=True).start()


def register(ctx) -> None:
    def _settings() -> dict:
        return store.settings()

    def _agent_for_caller() -> tuple[dict | None, str]:
        profile = getattr(ctx, "profile_name", "default") or "default"
        try:
            agents = service.agents(_settings())
        except service.CliError as exc:
            return None, f"{exc.code}: {exc.message}"
        wanted = (_settings().get("default_agent") or "").strip()
        if wanted:
            for a in agents:
                if a.get("name") == wanted:
                    return a, ""
        for a in agents:
            if a.get("type") == "hermes-desktop" and (
                (a.get("options") or {}).get("profile", "default") == profile
            ):
                return a, ""
        names = ", ".join(a.get("name", "") for a in agents) or "none"
        return None, f"no hermes-desktop agent for profile {profile!r} (agents: {names})"

    def host_dir_request(args, **kwargs):
        path = (args.get("path") or "").strip()
        mode = (args.get("mode") or "ro").strip().lower()
        reason = (args.get("reason") or "").strip()
        if mode not in {"ro", "rw"}:
            return _err("INVALID_MODE", "mode must be 'ro' or 'rw'")
        if not path:
            return _err("INVALID_PATH", "path is required")
        path = os.path.abspath(os.path.expanduser(path))
        if not os.path.isdir(path):
            return _err("INVALID_PATH", f"not a directory: {path}")
        agent, problem = _agent_for_caller()
        if agent is None:
            return _err("NO_AGENT", problem)
        settings = _settings()
        session_key = _bound_session_key()
        req = store.create(
            agent=agent["name"],
            profile=(agent.get("options") or {}).get("profile", "default"),
            host_path=path,
            mode=mode,
            reason=reason,
            session_key=session_key,
        )
        card_text = f"Host folder request: {path} ({'read-write' if mode == 'rw' else 'read-only'})"
        if reason:
            card_text += f" — {reason}"
        posted = None
        try:
            posted = ctx.post_card(
                {
                    "id": req["id"],
                    "text": card_text,
                    "directive": {"name": "hostdirs", "attrs": {"id": req["id"]}},
                }
            )
        except Exception as exc:  # the card is best effort; the panel still lists the request
            posted = {"ok": False, "error": "post_failed", "detail": str(exc)[:200]}
        card_ok = bool(posted and posted.get("ok"))
        if card_ok:
            _watch_decision(ctx, req["id"], session_key)
        store.update(req["id"], card=posted or {})
        note = (
            "A card with Allow/Deny buttons was posted in this chat. "
            "Do not wait in this turn: the decision arrives as a new message."
            if card_ok
            else "The card could not be posted; the request is listed in the Host folders panel. "
            "Ask the user to approve it there."
        )
        return json.dumps(
            {
                "ok": True,
                "request_id": req["id"],
                "status": "pending",
                "agent": req["agent"],
                "host_path": req["host_path"],
                "mode": req["mode"],
                "card": card_ok,
                "note": note,
                **({"card_error": posted} if not card_ok else {}),
            }
        )

    def host_dirs_list(args, **kwargs):
        agent, problem = _agent_for_caller()
        if agent is None:
            return _err("NO_AGENT", problem)
        try:
            st = service.status(agent["name"], _settings())
        except service.CliError as exc:
            return _err(exc.code, exc.message)
        target = (st.get("setup") or {}).get("mountTarget") or ""
        mounts = []
        for m in st.get("mounts") or []:
            mounts.append(
                {
                    "name": m.get("name"),
                    "host_path": m.get("hostPath"),
                    "container_path": f"{target}/{m.get('name')}" if target else "",
                    "mode": "ro" if m.get("readOnly") else "rw",
                    "active": bool(m.get("active")),
                }
            )
        return json.dumps(
            {
                "ok": True,
                "agent": agent["name"],
                "agent_status": service.summarize(st),
                "mounts": mounts,
            }
        )

    ctx.register_tool(
        name="host_dir_request",
        toolset="host_dirs",
        description="Ask the user to give this sandbox access to a host directory (the user decides).",
        schema={
            "name": "host_dir_request",
            "description": (
                "Ask the user for access to a directory on the host computer. This only creates a "
                "request and posts an Allow/Deny card in the chat; it never mounts anything itself. "
                "The user approves or denies; the decision comes back as a new chat message."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Absolute host path the user should share."},
                    "mode": {"type": "string", "enum": ["ro", "rw"], "description": "Read-only or read-write. Default ro."},
                    "reason": {"type": "string", "description": "One short sentence: why the agent needs it."},
                },
                "required": ["path"],
            },
        },
        handler=host_dir_request,
    )
    ctx.register_tool(
        name="host_dirs_list",
        toolset="host_dirs",
        description="List the host directories this sandbox can currently see.",
        schema={
            "name": "host_dirs_list",
            "description": "List the host directories currently attached to this sandbox, with their container paths.",
            "parameters": {"type": "object", "properties": {}},
        },
        handler=host_dirs_list,
    )
    logger.info("host-dirs: registered tools for profile %s", getattr(ctx, "profile_name", "?"))
