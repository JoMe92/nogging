"""The Planner set-up and verbs (architecture-improvement-verb-groups TASK-AVG-005, TASK-AVG-006):
`nogg planner capabilities`, `turn`, `source` and `web-search`, the facts a Pi, Claude or Codex
planning turn decides from, the two login probes and the turn limits. scripts/nogg keeps
`console_planner_command` and `console_planner_host` as thin delegates and loads this module only
when `nogg planner` runs; every function that needs scripts/nogg takes its
host object first and reaches CFG, ORCHESTRATOR_HOME, the model table, the tool-version and Pi
login helpers and redact through it. No fact a host reports changed with the move. The login
probes keep what they return small: the Claude probe four named facts, the Codex probe whether a
ChatGPT login exists and its auth file only when that is a private regular file of the caller."""
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import stat as stat_module
import subprocess
import sys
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


def console_planner_command(h, args):
    """`nogg planner capabilities` (one envelope) and `nogg planner turn --grant <id>` (a stream of
    events, each with `api_version`, ending in one `done`): the Console's planning chat
    (console-product-workspace TASK-NCW-008). The caller class comes from h.console_caller_facts(),
    as for `nogg ticket`; a turn needs the Console's single-use grant."""
    os.environ.update(BEADS_DOLT_AUTO_START="0", GIT_OPTIONAL_LOCKS="0", DOLT_DISABLE_EVENT_FLUSH="1")
    api = h.console_api_modules()
    import console_ticket_grants as grants
    planner = planner_pi_module(h)
    now_fn = lambda: dt.datetime.now(dt.timezone.utc)
    def emit(event):
        sys.stdout.write(json.dumps({"api_version": api.API_VERSION, **event}, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    try:
        records = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        session, refusal, proof_failed = h.console_caller_facts(records)
        klass = api.caller_class(None if proof_failed else session, refusal,
                                 orchestrator_name=h.orchestrator_session_name(), proof_failed=proof_failed)
        grants_dir = (h.ORCHESTRATOR_HOME / ".nogging/state/console/grants").resolve()
        if args.verb == "web-search":
            return console_planner_web_search(h, args, api, klass, grants_dir, now_fn)
        claim = lambda grant_id: grants.claim_grant(grants_dir, grant_id, action=planner.GRANT_ACTION,
                                                    ticket=None, plan_commit=None, now=now_fn)
        if args.verb == "source":
            return console_planner_source(h, args, api, now_fn)
        host = console_planner_host(h, planner, klass, claim)
        claude = planner_claude_module(h)
        codex = planner_codex_module(h)
        if args.verb == "capabilities":
            caps = planner.capabilities(host)
            try:
                other = claude.capabilities(console_planner_claude_host(h, claude, host))
            except Exception:
                other = {"runtime": "claude", "available": False, "reason": "Claude Code's planning state cannot be read",
                         "models": [], "efforts": [], "tools": []}
            try:
                third = codex.capabilities(console_planner_codex_host(h, codex, host))
            except Exception:
                third = {"runtime": "codex", "available": False, "reason": "Codex CLI planning state cannot be read",
                         "models": [], "efforts": [], "tools": []}
            caps["clients"] = [dict(caps), other, third]
            print(json.dumps(api.envelope(caps, now=now_fn), ensure_ascii=False))
            return 0
        # The grant names its client: claim it once, then hand the turn to that client's adapter.
        if klass == "unknown" and args.grant:
            claimed = {}
            try:
                claimed["doc"] = claim(args.grant)
            except Exception as exc:
                claimed["error"] = exc
            def once(grant_id):
                if "error" in claimed:
                    raise claimed["error"]
                return claimed["doc"]
            host.claim = once
            params = (claimed.get("doc") or {}).get("params")
            if isinstance(params, dict) and params.get("runtime") == claude.RUNTIME:
                claude.turn(console_planner_claude_host(h, claude, host), args.grant, sys.stdin.fileno(), emit)
                return 0
            if isinstance(params, dict) and params.get("runtime") == codex.RUNTIME:
                codex.turn(console_planner_codex_host(h, codex, host), args.grant, sys.stdin.fileno(), emit)
                return 0
            if isinstance(params, dict) and params.get("runtime") not in (None, "pi"):
                emit(planner.done_event("refused", code="bad_grant", message="the grant names a planning client this host does not have"))
                return 0
        planner.turn(host, args.grant, sys.stdin.fileno(), emit)
        return 0
    except Exception as exc:
        import session_signals as signals
        message = signals.clean_excerpt(str(exc), h.redact, limit=300) or "the planning chat failed"
        if args.verb in ("capabilities", "source"):
            print(json.dumps(api.envelope(error={"code": "source_error", "message": message}, now=now_fn)))
            return 1
        emit(planner.done_event("failed", code="source_error", message=message))
        return 0


def console_planner_source(h, args, api, now_fn):
    """Browse one committed file/tree or search one selected tree for planner evidence. Reads Git
    objects only; selected old commits must remain reachable from the current HEAD."""
    import planner_source as source
    import session_signals as signals
    root = h.ORCHESTRATOR_HOME.resolve()
    def git(argv):
        done = subprocess.run(["git", "-c", "core.fsmonitor=false", "-C", str(root), *argv], capture_output=True,
                              timeout=15, stdin=subprocess.DEVNULL, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
        return done.returncode, done.stdout
    status, head = git(["rev-parse", "--verify", "HEAD^{commit}"])
    try:
        path, start, count = args.path, args.start, args.count
        if args.change is not None:  # a change's proposal, the first 200 lines
            if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,80}", args.change):
                raise source.Refused("bad_path", "not a change name")
            path, start, count = f"openspec/changes/{args.change}/proposal.md", 1, 200
        current = head.decode("ascii", "replace").strip() if status == 0 else ""
        commit = args.commit or current
        if args.commit and git(["merge-base", "--is-ancestor", args.commit, current])[0] != 0:
            raise source.Refused("unknown_snapshot", "that snapshot is not in the current project history")
        scrub = lambda text: signals.scrub_secrets(h.redact(text))
        if args.search is not None:
            data = source.search_source(git, commit, path, args.search, scrub=scrub)
        else:
            data = source.read_source(git, commit, path, start, count, scrub=scrub)
    except source.Refused as refused:
        print(json.dumps(api.envelope(error={"code": refused.code, "message": refused.message}, now=now_fn)))
        return 1
    print(json.dumps(api.envelope(data, now=now_fn), ensure_ascii=False))
    return 0


def console_planner_web_search(h, args, api, caller_class, grants_dir, now_fn):
    """One query-bound, owner-consented public search; only the Console service may call it."""
    import planner_web_search as research
    import console_ticket_grants as grants
    if caller_class != "unknown" or (not args.preview and not args.grant):
        print(json.dumps(api.envelope(error={"code": "not_allowed", "message": "public research needs a Console consent grant"}), ensure_ascii=False))
        return 1
    try:
        raw = sys.stdin.buffer.read(2048)
        if len(raw) >= 2048:
            raise research.Refused("bad_query", "The public query input exceeded its limit.")
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise research.Refused("bad_query", "The public query input is invalid.") from None
        query = research.scrub_query(payload.get("query") if isinstance(payload, dict) else None)
        if args.preview:
            print(json.dumps(api.envelope({"query": query}), ensure_ascii=False))
            return 0
        doc = grants.claim_grant(grants_dir, args.grant, action="planner.research", ticket=None,
                                 plan_commit=None, now=now_fn)
        params = doc.get("params") if isinstance(doc, dict) else None
        expected = hashlib.sha256(query.encode("utf-8")).hexdigest()
        if not isinstance(params, dict) or set(params) != {"chat", "query_sha256"} or not re.fullmatch(r"[0-9a-f]{32}", str(params.get("chat", ""))) or params.get("query_sha256") != expected:
            raise research.Refused("bad_grant", "The consent grant does not match this public query.")
        result = research.run(query)
        print(json.dumps(api.envelope(result), ensure_ascii=False))
        return 0
    except grants.GateRefused as refused:
        print(json.dumps(api.envelope(error={"code": refused.code, "message": refused.message}), ensure_ascii=False))
        return 1
    except research.Refused as refused:
        print(json.dumps(api.envelope(error={"code": refused.code, "message": refused.message}), ensure_ascii=False))
        return 1
