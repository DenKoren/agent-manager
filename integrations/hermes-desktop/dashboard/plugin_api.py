"""Backend routes for the Host folders panel (mounted at /api/plugins/hermes-host-dirs).

Sync handlers on purpose: every one of them shells out to ``agent-manager`` and
FastAPI runs sync endpoints in its worker thread, never on the gateway loop.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi import APIRouter, HTTPException

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from hostdirs import cli, service, store  # noqa: E402

router = APIRouter()


def _fail(exc: service.ServiceError) -> dict:
    return {"ok": False, "error": exc.code, "message": exc.message}


def _unexpected(exc: Exception) -> dict:
    return {"ok": False, "error": "INTERNAL", "message": str(exc)[:800]}


@router.get("/health")
def health():
    settings = store.settings()
    return {"ok": True, "debug": cli.debug(settings), "settings": settings}


@router.get("/agents")
def agents():
    try:
        return {"ok": True, "agents": service.agents(store.settings())}
    except service.ServiceError as exc:
        return _fail(exc)
    except Exception as exc:  # noqa: BLE001
        return _unexpected(exc)


@router.get("/state")
def state(agent: str = ""):
    try:
        store.expire_stale()
        return {"ok": True, **service.state(agent, store.settings())}
    except service.ServiceError as exc:
        return _fail(exc)
    except Exception as exc:  # noqa: BLE001
        return _unexpected(exc)


@router.post("/mounts")
def add_mount(payload: dict):
    try:
        result = service.add_mount(
            str(payload.get("agent") or ""),
            str(payload.get("host_path") or ""),
            str(payload.get("mode") or "ro"),
            str(payload.get("name") or ""),
            store.settings(),
        )
        return {"ok": True, **result}
    except service.ServiceError as exc:
        return _fail(exc)
    except Exception as exc:  # noqa: BLE001
        return _unexpected(exc)


@router.delete("/mounts")
def remove_mount(agent: str = "", name: str = ""):
    try:
        return {"ok": True, **service.remove_mount(agent, name, store.settings())}
    except service.ServiceError as exc:
        return _fail(exc)
    except Exception as exc:  # noqa: BLE001
        return _unexpected(exc)


@router.patch("/mounts")
def set_mode(payload: dict):
    try:
        result = service.set_mode(
            str(payload.get("agent") or ""),
            str(payload.get("name") or ""),
            bool(payload.get("read_only")),
            store.settings(),
        )
        return {"ok": True, **result}
    except service.ServiceError as exc:
        return _fail(exc)
    except Exception as exc:  # noqa: BLE001
        return _unexpected(exc)


@router.get("/requests")
def requests(status: str = "", limit: int = 50):
    """Newest first. ``status`` is ``pending``, ``approved``, ``denied``, … or empty for all."""
    return {"ok": True, "requests": store.list_requests(status or None)[: max(1, limit)]}


@router.get("/requests/{request_id}")
def request_one(request_id: str):
    request = store.get(request_id)
    if request is None:
        raise HTTPException(status_code=404, detail="no such request")
    return {"ok": True, "request": request}


@router.post("/requests/{request_id}/decision")
def decide(request_id: str, payload: dict):
    request = store.get(request_id)
    if request is None:
        raise HTTPException(status_code=404, detail="no such request")
    try:
        updated = service.decide(
            request,
            str(payload.get("action") or ""),
            mode=payload.get("mode"),
            path=payload.get("path"),
            settings=store.settings(),
        )
        return {"ok": True, "request": updated}
    except service.ServiceError as exc:
        return _fail(exc)
    except Exception as exc:  # noqa: BLE001
        return _unexpected(exc)


@router.get("/settings")
def get_settings():
    return {"ok": True, "settings": store.settings()}


@router.post("/settings")
def set_settings(payload: dict):
    return {"ok": True, "settings": store.save_settings(payload)}


@router.get("/debug")
def debug():
    settings = store.settings()
    return {
        "ok": True,
        "debug": cli.debug(settings),
        "settings": settings,
        "data_dir": str(store.data_dir()),
        "pid": os.getpid(),
    }
