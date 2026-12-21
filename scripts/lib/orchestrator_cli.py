"""Orchestrator CLI helpers, with live launcher state supplied by the host."""
import json
import os
from pathlib import Path
import subprocess


def _happier_signed_in(host):
    """Whether Happier's active server has an access key; its value is never read."""
    home = Path(os.environ.get("HAPPIER_HOME_DIR") or (Path.home() / ".happier"))
    try:
        server = json.loads((home / "settings.json").read_text()).get("activeServerId")
    except (OSError, ValueError, AttributeError):
        return False
    if not isinstance(server, str) or not server or "/" in server or server in (".", ".."):
        return False
    key = home / "servers" / server / "access.key"
    try:
        return key.is_file() and key.stat().st_size > 0
    except OSError:
        return False


def orchestrator_happier_module(host):
    host.orchestrator_selection_module()    # puts scripts/lib on sys.path
    import orchestrator_happier
    return orchestrator_happier


def happier_call(host, *args, kind, timeout=None, json_flag=True):
    """One `happier <args> --json` call, bounded, under the allowlisted environment
    (`json_flag=False` when `args` already places `--json` before a `--`)."""
    module = orchestrator_happier_module(host)
    env, _removed = module.child_environment(dict(os.environ))
    env.pop(module.BACKEND_MODE[0], None)
    limit = float(timeout or host.scfg("orchestrator_happier_timeout_seconds", 15))
    try:
        res = subprocess.run(["happier", *args, *(["--json"] if json_flag else [])],
                             capture_output=True, text=True,
                             timeout=limit, env=env, cwd=str(host.ORCHESTRATOR_HOME))
    except subprocess.TimeoutExpired:
        return module.read_answer(None, kind, timed_out=True)
    except OSError:
        return module.Answer("unreadable", code="happier-not-runnable")
    return module.read_answer(res.stdout, kind)


def happier_version_problem(host):
    """Why the installed Happier is not the one this adapter is verified for, or None."""
    module = orchestrator_happier_module(host)
    env, _removed = module.child_environment(dict(os.environ))
    try:
        res = subprocess.run(["happier", "--version"], capture_output=True, text=True, env=env,
                             timeout=float(host.scfg("orchestrator_happier_timeout_seconds", 15)))
        text = res.stdout if res.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        text = ""
    return module.version_problem(text)
