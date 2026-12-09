"""Run the ``agent-manager`` CLI on this computer and parse its JSON.

The gateway may be started from Finder/Dock, so its PATH rarely contains the
user's shell PATH (Homebrew, npm global bins, OrbStack). The resolver asks the
user's login shell once and keeps both the binary path and that PATH for the
subprocesses.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
import time
from pathlib import Path

CACHE_TTL_S = 300.0
_last_lock = threading.Lock()
_last: dict = {}
_cache: dict = {"cli": "", "path": "", "checked": 0.0, "source": ""}


class CliError(RuntimeError):
    def __init__(self, code: str, message: str, *, argv: list[str] | None = None,
                 stdout: str = "", stderr: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.argv = argv or []
        self.stdout = stdout
        self.stderr = stderr


def _run_shell(shell: str, script: str, timeout: float) -> str:
    try:
        proc = subprocess.run(
            [shell, "-lic", script],
            capture_output=True,
            text=True,
            timeout=timeout,
            env={**os.environ, "PATH": os.environ.get("PATH", "")},
        )
        return proc.stdout or ""
    except Exception:
        return ""


def _login_lookup() -> tuple[str, str, str]:
    """``(cli, path, source)`` from the user's login shell, else empty strings."""
    shell = os.environ.get("SHELL") or ""
    candidates = [shell] if shell else []
    candidates += ["/bin/zsh", "/bin/bash"]
    seen: set[str] = set()
    script = 'printf "__HD_CLI__%s\\n" "$(command -v agent-manager 2>/dev/null)"; printf "__HD_PATH__%s\\n" "$PATH"'
    for candidate in candidates:
        if not candidate or candidate in seen or not os.path.exists(candidate):
            continue
        seen.add(candidate)
        out = _run_shell(candidate, script, 8.0)
        cli = ""
        path = ""
        for line in out.splitlines():
            if line.startswith("__HD_CLI__"):
                cli = line[len("__HD_CLI__"):].strip()
            elif line.startswith("__HD_PATH__"):
                path = line[len("__HD_PATH__"):].strip()
        if cli:
            return cli, path, f"login shell {candidate}"
    return "", "", ""


def resolve(settings: dict | None = None) -> tuple[str, str, str]:
    """``(cli_path, subprocess_path, source)``. Auto-detection is cached; an explicit path is not."""
    configured = (settings or {}).get("cli_path") or os.environ.get("HOST_DIRS_CLI") or ""
    if configured:
        cli = os.path.expanduser(str(configured)).strip()
        if cli:
            with _last_lock:
                return cli, _cache["path"], "settings"

    now = time.monotonic()
    with _last_lock:
        if _cache["checked"] and now - _cache["checked"] < CACHE_TTL_S:
            return _cache["cli"], _cache["path"], _cache["source"]

    cli = ""
    path = ""
    source = ""

    if not cli:
        found = shutil.which("agent-manager")
        if found:
            cli, source = found, "PATH"
    if not cli or not os.path.exists(cli):
        found, login_path, login_source = _login_lookup()
        if found:
            cli, path, source = found, login_path, login_source
    if not cli or not os.path.exists(cli):
        for candidate in (
            "/opt/homebrew/bin/agent-manager",
            "/usr/local/bin/agent-manager",
            str(Path.home() / ".local/bin/agent-manager"),
            str(Path.home() / ".orbstack/bin/agent-manager"),
        ):
            if os.path.exists(candidate):
                cli, source = candidate, "known path"
                break

    with _last_lock:
        _cache.update(cli=cli or "", path=path or "", checked=now, source=source or "not found")
        return _cache["cli"], _cache["path"], _cache["source"]


def run(args: list[str], settings: dict | None = None, timeout: float = 40.0):
    """Run ``agent-manager --json ARGS`` and return the decoded stdout."""
    cli, path, _source = resolve(settings)
    if not cli:
        raise CliError(
            "CLI_NOT_FOUND",
            "agent-manager was not found. Set its path in the Host folders panel "
            "or add it to the login shell PATH.",
        )
    argv = [cli, *args, "--json"]
    env = os.environ.copy()
    if path:
        env["PATH"] = path + os.pathsep + env.get("PATH", "")
    started = time.monotonic()
    try:
        proc = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, env=env)
    except subprocess.TimeoutExpired as exc:
        _record(argv, None, "", "", time.monotonic() - started)
        raise CliError("CLI_TIMEOUT", f"agent-manager did not answer within {timeout:.0f}s", argv=argv) from exc
    except OSError as exc:
        _record(argv, None, "", "", time.monotonic() - started)
        raise CliError("CLI_UNAVAILABLE", f"cannot start agent-manager: {exc}", argv=argv) from exc
    _record(argv, proc.returncode, proc.stdout, proc.stderr, time.monotonic() - started)
    if proc.returncode != 0:
        code, message = "CLI_ERROR", ""
        for line in reversed((proc.stderr or "").strip().splitlines()):
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                payload = json.loads(line)
            except ValueError:
                continue
            error = payload.get("error") if isinstance(payload, dict) else None
            if isinstance(error, dict):
                code = str(error.get("code") or code)
                message = str(error.get("message") or "")
                break
        if not message:
            message = ((proc.stderr or proc.stdout or "").strip() or "agent-manager failed")[:1000]
        raise CliError(code, message, argv=argv, stdout=proc.stdout, stderr=proc.stderr)
    try:
        return json.loads(proc.stdout or "null")
    except ValueError as exc:
        raise CliError("CLI_BAD_OUTPUT", "agent-manager returned invalid JSON", argv=argv,
                       stdout=proc.stdout, stderr=proc.stderr) from exc


def _record(argv: list[str], code: int | None, stdout: str, stderr: str, seconds: float) -> None:
    with _last_lock:
        _last.clear()
        _last.update(
            argv=argv,
            returncode=code,
            seconds=round(seconds, 3),
            stdout_tail=(stdout or "")[-1500:],
            stderr_tail=(stderr or "")[-1500:],
        )


def last_call() -> dict:
    with _last_lock:
        return dict(_last)


def debug(settings: dict | None = None) -> dict:
    cli, path, source = resolve(settings)
    out = {"cli": cli, "source": source, "shell_path_present": bool(path), "last": last_call()}
    if cli:
        try:
            proc = subprocess.run([cli, "--version"], capture_output=True, text=True, timeout=10,
                                  env={**os.environ, "PATH": (path + os.pathsep if path else "") + os.environ.get("PATH", "")})
            out["version"] = (proc.stdout or proc.stderr).strip().splitlines()[:3]
        except Exception as exc:
            out["version_error"] = str(exc)
    return out
