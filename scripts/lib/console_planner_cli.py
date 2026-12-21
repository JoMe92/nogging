"""The Planner set-up (architecture-improvement-verb-groups TASK-AVG-005): the facts a Pi,
Claude or Codex planning turn decides from, the two login probes and the turn limits. scripts/nogg
loads this module only when `nogg planner` runs; every function that needs scripts/nogg takes its
host object first and reaches CFG, ORCHESTRATOR_HOME, the model table, the tool-version and Pi
login helpers and redact through it. No fact a host reports changed with the move. The login
probes keep what they return small: the Claude probe four named facts, the Codex probe whether a
ChatGPT login exists and its auth file only when that is a private regular file of the caller."""
import hashlib
import json
import os
import re
import shutil
import stat as stat_module
import subprocess
import tempfile
from pathlib import Path


def planner_pi_module(h):
    h.console_api_modules()
    import planner_pi
    return planner_pi
def console_planner_host(h, planner, klass, claim):
    """The facts a planning turn decides from (planner_pi.Host): the feature flag, Pi and its
    version, the planning tier's Pi rows, the caller class and its grant claim, the canonical root
    and its HEAD, and the private directories. Nothing here reads a message or a credential."""
    console = h.CFG.get("console") if isinstance(h.CFG.get("console"), dict) else {}
    pi = shutil.which("pi")
    rows = []
    try:
        table = h.load_model_selection()
        entry = h.model_selection_entry(table, "pi", h.PLANNER_TIER, h.CFG.get("tier_overrides", {}))
        rows = [{"provider": row["provider"], "model": row["model"], "effort": row["effort"]}
                for row in entry.get("rows") or [] if isinstance(row.get("model"), str)]
    except (RuntimeError, KeyError, TypeError, ValueError):
        rows = []
    state = (h.ORCHESTRATOR_HOME / ".nogging/state/console").resolve()
    root = h.ORCHESTRATOR_HOME.resolve()
    def commit():
        done = subprocess.run(["git", "-C", str(root), "rev-parse", "--verify", "HEAD^{commit}"],
                              capture_output=True, text=True, timeout=15, stdin=subprocess.DEVNULL)
        value = done.stdout.strip()
        if done.returncode or not re.fullmatch(r"[0-9a-f]{40}([0-9a-f]{24})?", value):
            raise RuntimeError("no commit")
        return value
    def private_dir(path):
        os.makedirs(path, mode=0o700, exist_ok=True)
        info = os.lstat(path)
        if not stat_module.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
            raise RuntimeError("the planner state is not a private directory")
        os.chmod(path, 0o700)
    def make_cwd():
        path = os.path.realpath(tempfile.mkdtemp(prefix="nogg-planner-"))
        if path == str(root) or path.startswith(str(root) + os.sep):
            shutil.rmtree(path, ignore_errors=True)
            raise RuntimeError("the temporary directory lies inside the checkout")
        return path
    def spawn(argv, env, cwd):
        return subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)
    def scrub(text):
        import session_signals as signals
        return signals.scrub_secrets(h.redact(text))
    return planner.Host(
        enabled=console.get("planner_chat") is True, pi=pi,
        pi_version=h._tool_version([pi, "--version"]) if pi else None, min_version=h.PI_MIN_VERSION,
        rows=rows, auth_state=lambda provider: h.pi_auth_state(provider, refresh=False) if h.pi_auth_checks_enabled() else "unknown",
        caller_class=klass, claim=claim, root=str(root), commit=commit,
        sessions_dir=str(state / "planner-pi"), readers=str(Path(__file__).resolve().parent / "planner_pi_readers.ts"),
        env=dict(os.environ), key_variables=h.PI_PROVIDER_KEY_VARIABLES, make_cwd=make_cwd,
        remove_cwd=lambda path: shutil.rmtree(path, ignore_errors=True), spawn=spawn,
        ensure_private_dir=private_dir, git=shutil.which("git") or "git", scrub=scrub, handle_sigterm=True,
        limits=planner.Limits(turn_seconds=planner_seconds(console, "planner_turn_seconds", 600),
                              idle_seconds=planner_seconds(console, "planner_idle_seconds", 120)))
def planner_claude_module(h):
    h.console_api_modules()
    import planner_claude
    return planner_claude
def planner_codex_module(h):
    h.console_api_modules()
    import planner_codex
    return planner_codex
def claude_auth_facts(claude):
    """`claude auth status --json`, reduced to what a planning turn decides from: signed in, with
    which method and provider, and where Claude keeps transcripts. No address, organisation or
    token leaves this function; {} when it cannot be read."""
    env = {name: os.environ[name] for name in ("PATH", "HOME", "LANG", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME")
           if name in os.environ}
    try:
        done = subprocess.run([claude, "auth", "status", "--json"], capture_output=True, text=True, timeout=10,
                              stdin=subprocess.DEVNULL, env=env, cwd=tempfile_dir())
        doc = json.loads(done.stdout) if done.returncode == 0 else {}
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return {}
    if not isinstance(doc, dict):
        return {}
    projects = doc.get("projectsDirectory")
    return {"logged_in": doc.get("loggedIn") is True,
            "method": doc.get("authMethod") if isinstance(doc.get("authMethod"), str) else None,
            "provider": doc.get("apiProvider") if isinstance(doc.get("apiProvider"), str) else None,
            "projects_dir": projects if isinstance(projects, str) and os.path.isabs(projects) else None}
def tempfile_dir():
    return tempfile.gettempdir()
def console_planner_claude_host(h, module, pi_host):
    """The facts a Claude planning turn decides from (planner_claude.Host), beside Pi's: the
    `console.planner_claude` billing, Claude Code and its version, the planning tier's Claude row,
    the session records under the Console state and a per-chat working directory outside every
    checkout (under XDG_CACHE_HOME), so an exact resume finds the chat's own transcript."""
    console = h.CFG.get("console") if isinstance(h.CFG.get("console"), dict) else {}
    billing = console.get("planner_claude") if console.get("planner_claude") in module.BILLING else None
    claude = shutil.which("claude")
    rows = []
    try:
        entry = h.model_selection_entry(h.load_model_selection(), "claude", h.PLANNER_TIER, h.CFG.get("tier_overrides", {}))
        if isinstance(entry.get("model"), str):
            rows = [{"provider": module.PROVIDER, "model": entry["model"], "effort": entry.get("effort")}]
    except (RuntimeError, KeyError, TypeError, ValueError):
        rows = []
    cache = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    digest = hashlib.sha256(pi_host.root.encode("utf-8")).hexdigest()[:16]
    def spawn(argv, env, cwd):
        return subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)
    return module.Host(
        enabled=pi_host.enabled, billing=billing, claude=claude,
        version=h._tool_version([claude, "--version"]) if claude and billing else None,
        rows=rows, auth=lambda: claude_auth_facts(claude) if claude else {}, caller_class=pi_host.caller_class,
        claim=pi_host.claim, root=pi_host.root, state_dir=str(Path(pi_host.sessions_dir).parent / "planner-claude"),
        work_base=os.path.join(os.path.abspath(cache), "nogging-planner-claude", digest), env=dict(os.environ),
        spawn=spawn, ensure_private_dir=pi_host.ensure_private_dir, scrub=pi_host.scrub,
        projects_dir=os.path.join(os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude"), "projects"),
        handle_sigterm=True, limits=pi_host.limits)
def codex_auth_facts(codex):
    """Return only whether Codex has a first-party ChatGPT login; never expose account data."""
    home = os.environ.get("CODEX_HOME") or os.path.join(os.path.expanduser("~"), ".codex")
    env = {name: os.environ[name] for name in ("PATH", "HOME", "LANG", "CODEX_HOME") if name in os.environ}
    try:
        done = subprocess.run([codex, "login", "status"], capture_output=True, text=True, timeout=10,
                              stdin=subprocess.DEVNULL, env=env, cwd=tempfile_dir())
        output = (done.stdout + "\n" + done.stderr).strip()
    except (OSError, subprocess.TimeoutExpired):
        return {"logged_in": False, "account": None}
    if done.returncode != 0:
        return {"logged_in": False, "account": None}
    account = "chatgpt" if re.search(r"logged in using chatgpt", output, re.I) else None
    auth_file = os.path.join(home, "auth.json")
    try:
        info = os.lstat(auth_file)
        if not stat_module.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            auth_file = None
    except OSError:
        auth_file = None
    return {"logged_in": bool(account), "account": account, "auth_file": auth_file}
def console_planner_codex_host(h, module, pi_host):
    """Codex planning facts: installed version, configured model rows and a private copyable login."""
    codex = shutil.which("codex")
    rows = []
    try:
        entry = h.model_selection_entry(h.load_model_selection(), "codex", h.PLANNER_TIER, h.CFG.get("tier_overrides", {}))
        if isinstance(entry.get("model"), str):
            rows = [{"provider": module.PROVIDER, "model": entry["model"], "effort": entry.get("effort")}]
    except (RuntimeError, KeyError, TypeError, ValueError):
        rows = []
    facts = codex_auth_facts(codex) if codex else {}
    cache = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    digest = hashlib.sha256(pi_host.root.encode("utf-8")).hexdigest()[:16]
    return module.Host(
        enabled=pi_host.enabled, codex=codex, version=h._tool_version([codex, "--version"]) if codex else None,
        rows=rows, auth=lambda: codex_auth_facts(codex) if codex else {}, auth_file=facts.get("auth_file"),
        caller_class=pi_host.caller_class, claim=pi_host.claim, root=pi_host.root,
        state_dir=str(Path(pi_host.sessions_dir).parent / "planner-codex"),
        work_base=os.path.join(os.path.abspath(cache), "nogging-planner-codex", digest), env=dict(os.environ),
        spawn=pi_host.spawn, ensure_private_dir=pi_host.ensure_private_dir, scrub=pi_host.scrub,
        handle_sigterm=True, limits=pi_host.limits)
def planner_seconds(console, key, default):
    """A planning-turn limit from the `console` block: whole seconds from 1 to 3600, else the default."""
    value = console.get(key)
    return float(value) if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 3600 else float(default)
