"""The `doctor` command of `nogg` and the host diagnostics only it runs (moved out of
scripts/nogg by TASK-AID-003, change architecture-improvements-13 Decision 4).

scripts/nogg loads this module only when `doctor` (or `audit`) runs, so every other
command compiles about 980 lines less. `nogg`'s helpers arrive through a host object, as
in `worktree_cli`: the host looks every name up in `nogg` when it is used, so the
configuration, `ROOT` and a test's replacement are never copied at import. Every function
here takes that host as its first argument. Diagnostics another command also uses, and
the Pi, model, permission and usage notes, stay in scripts/nogg.
"""
from __future__ import annotations

import datetime as dt
import getpass
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import uuid
from pathlib import Path


def codex_sandbox_argv(h, policy, extra=()):
    """`codex sandbox` argv carrying the resolved trusted-level session policy."""
    net = "true" if policy["network_access"] else "false"
    return ["codex", "sandbox", "-c", 'sandbox_mode="workspace-write"',
            "-c", "sandbox_workspace_write.writable_roots=" + json.dumps(policy["writable_roots"]),
            "-c", f"sandbox_workspace_write.network_access={net}", *extra, "--"]

def _sandbox_run(h, argv, workdir, policy, timeout):
    """Run argv under the sandbox in its own process group; kill it on timeout."""
    env = os.environ.copy()
    if policy.get("git_ssh_command"):
        env["GIT_SSH_COMMAND"] = policy["git_ssh_command"]
    proc = subprocess.Popen(argv, cwd=str(workdir), env=env, text=True, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try: os.killpg(proc.pid, signal.SIGKILL)
        except OSError: pass
        proc.communicate()
        return None, ""
    return proc.returncode, out + err

def codex_sandbox_diagnosis(h, workdir, with_sandbox=False, sandbox_extra=()):
    """NOTE-only Codex sandbox diagnosis (design.md Decisions 4 and 5).

    Every probe runs INSIDE `codex sandbox` under the policy the shared resolver
    gives a trusted Codex session, so it sees exactly what that session would be
    denied. Plain doctor: create/remove a uniquely named file in the shared Git
    directory and in the worktree's gitdir. `doctor --sandbox` adds an SSH
    `git ls-remote origin` (SSH remotes only, 30 s) and `scripts/test` (bounded
    by doctor_sandbox_test_timeout_seconds, default 900). Returns NOTE strings;
    never raises, so no outcome changes doctor's exit status. `sandbox_extra`
    adds `-c` overrides (tests use it to exclude /tmp from the writable set).
    """
    if not h.tool_on_path("codex"):
        return ["codex sandbox diagnosis skipped: codex not installed"]
    try:
        supported = subprocess.run(["codex", "sandbox", "--help"], capture_output=True,
                                   text=True, timeout=30).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        supported = False
    if not supported:
        return ["codex sandbox diagnosis skipped: this codex build has no `codex sandbox` subcommand"]
    try:
        policy = h.codex_sandbox_policy(workdir, network=True)
        common = str(Path(h.run("git", "-C", str(workdir), "rev-parse", "--path-format=absolute",
                              "--git-common-dir").stdout.strip()).resolve())
        own = str(Path(h.run("git", "-C", str(workdir), "rev-parse",
                           "--absolute-git-dir").stdout.strip()).resolve())
    except Exception as exc:
        return [f"codex sandbox diagnosis skipped: resolver error: {exc}"]
    # session-launch also grants the shared checkout root (`--add-dir`); mirror it,
    # resolved from the Git common dir so doctor run from a worktree matches too.
    policy["writable_roots"] = list(dict.fromkeys(policy["writable_roots"] + [str(Path(common).parent)]))
    base = codex_sandbox_argv(h, policy, sandbox_extra)
    notes = []
    targets = [("shared Git dir", common)] + ([("worktree gitdir", own)] if own != common else [])
    for label, root in targets:
        probe = Path(root) / f"nogg-doctor-probe-{uuid.uuid4().hex}"
        try:
            rc, out = _sandbox_run(h, base + ["sh", "-c", 'touch "$1" && rm -f "$1"', "sh", str(probe)],
                                   workdir, policy, 30)
        except OSError as exc:
            rc, out = 1, str(exc)
        finally:
            try: probe.unlink()  # no residue even if the sandbox left it behind
            except OSError: pass
        if rc == 0:
            notes.append(f"codex sandbox write-probe {label}: writable ({root})")
        elif rc is None:
            notes.append(f"codex sandbox write-probe {label}: timed out after 30 s ({root})")
        else:
            reason = out.strip().splitlines()[-1][:200] if out.strip() else f"exit {rc}"
            notes.append(f"codex sandbox write-probe {label}: {root} is NOT writable in the Codex sandbox: {reason}")
    if not with_sandbox:
        notes.append("codex sandbox SSH fetch and scripts/test probes skipped: run doctor --sandbox")
        return notes
    remote = h.run("git", "-C", str(workdir), "remote", "get-url", "origin", check=False)
    url = remote.stdout.strip() if remote.returncode == 0 else ""
    if not url:
        notes.append("codex sandbox SSH fetch probe skipped: no origin remote")
    elif not (url.startswith("ssh://") or re.match(r"^[\w.-]+@[\w.-]+:", url)):
        notes.append("codex sandbox SSH fetch probe skipped: origin is not an SSH remote")
    else:
        try:
            rc, out = _sandbox_run(h, base + ["git", "ls-remote", "--exit-code", "origin", "HEAD"],
                                   workdir, policy, 30)
        except OSError as exc:
            rc, out = 1, str(exc)
        if rc == 0:
            notes.append("codex sandbox SSH fetch probe: ok")
        elif rc is None:
            notes.append("codex sandbox SSH fetch probe: timed out after 30 s")
        else:
            notes.append(f"codex sandbox SSH fetch probe: FAILED (exit {rc}): {out.strip()[-200:]}")
    test_script = Path(workdir) / "scripts/test"
    timeout_s = h.CFG.get("doctor_sandbox_test_timeout_seconds", 900)
    if not isinstance(timeout_s, int) or isinstance(timeout_s, bool) or timeout_s <= 0:
        timeout_s = 900
    if not test_script.is_file():
        notes.append("codex sandbox test probe skipped: scripts/test not found")
        return notes
    try:
        rc, out = _sandbox_run(h, base + [str(test_script)], workdir, policy, timeout_s)
    except OSError as exc:
        rc, out = 1, str(exc)
    if rc == 0 and "nothing else to run" in out:
        notes.append("codex sandbox test probe: passed but ran no project test; Nogging's shipped "
                     "self-tests are skipped here (NOGG_SELFTEST=1 ./scripts/nogg doctor --sandbox includes them)")
    elif rc == 0:
        notes.append("codex sandbox test probe: all suites passed")
    elif rc is None:
        notes.append(f"codex sandbox test probe: timed out after {timeout_s} s")
    else:
        failing = list(dict.fromkeys(mt.group(1) for mt in
                                     (re.match(r"^FAIL - (\S+\.test\.sh)$", ln) for ln in out.splitlines())
                                     if mt))
        notes.append("codex sandbox test probe: FAILED suites: " + (", ".join(failing) or f"exit {rc}"))
    return notes

def herdr_doctor_diagnostics(h):
    checks = []
    warnings = []
    notes = []

    configured = (h.CFG.get("session_backend") == "herdr")
    herdr_records = [r for _, r in h.session_records()
                     if h.record_backend_name(r) == "herdr" and r.get("state") != "retired"]
    if not configured and not herdr_records:
        return checks, warnings, notes

    notes.append(
        "herdr: a server restart ends every Nogging herdr session (reaped as failed); "
        "plain herdr update in v0.9.5 keeps endpoint-generation-1 server sessions running"
    )

    if not configured and herdr_records:
        notes.append(
            f"herdr records exist ({len(herdr_records)} non-retired); "
            f"session_backend is {h.CFG.get('session_backend', 'tmux')}"
        )

    herdr_cmd = h.scfg("session_herdr_command", "herdr")
    herdr_session = h.scfg("session_herdr_session", "nogging")
    bin_ok = h.tool_on_path(herdr_cmd)

    if configured:
        checks.append((f"herdr binary ({herdr_cmd})", bin_ok))
    else:
        if not bin_ok:
            warnings.append(
                f"herdr binary ({herdr_cmd}) not found on PATH "
                f"({len(herdr_records)} non-retired herdr record(s) exist)"
            )

    recorder_path = h.ROOT / "scripts/session-pty-recorder"
    recorder_ok = False
    recorder_err = None
    try:
        contract = h.helper_contract(recorder_path)
        if (type(contract.get("version")) is not int or contract["version"] != 1
                or contract.get("positional") != 3
                or "pty-recorder" not in contract.get("features", [])):
            raise RuntimeError(f"session helper {recorder_path} has an incompatible contract; run Nogging update from the same pinned distribution")
        recorder_ok = True
    except RuntimeError as exc:
        recorder_err = str(exc)

    if configured:
        if recorder_ok:
            checks.append(("session-pty-recorder helper contract", True))
        else:
            checks.append((recorder_err or "session-pty-recorder contract mismatch", False))
    else:
        if not recorder_ok:
            warnings.append(recorder_err or "session-pty-recorder contract mismatch")

    if not bin_ok:
        return checks, warnings, notes

    try:
        ver_res = subprocess.run([herdr_cmd, "--version"],
                                 cwd=h.ROOT, text=True, capture_output=True, timeout=5)
        if ver_res.returncode == 0:
            m = re.search(r"(\d+\.\d+(?:\.\S+)?)", ver_res.stdout)
            if m:
                version = m.group(1)
                if not (version.startswith("0.9.") or version == "0.9"):
                    warnings.append(
                        f"herdr version {version} is outside verified 0.9.x range"
                    )
            else:
                warnings.append(f"could not parse herdr version from: {ver_res.stdout.strip()[:100]}")
        else:
            warnings.append(f"herdr --version failed (exit {ver_res.returncode})")
    except Exception as exc:
        warnings.append(f"herdr --version check failed: {exc}")

    reachable = False
    try:
        stat_res = subprocess.run([herdr_cmd, "--session", herdr_session, "status"],
                                  cwd=h.ROOT, text=True, capture_output=True, timeout=5)
        if stat_res.returncode == 0:
            in_server = False
            for line in stat_res.stdout.splitlines():
                stripped = line.strip()
                if stripped == "server:":
                    in_server = True
                elif in_server and stripped.startswith("status:"):
                    val = stripped.split(":", 1)[1].strip()
                    if val == "running":
                        reachable = True
                    break
                elif in_server and stripped and not line.startswith(" "):
                    in_server = False
    except Exception:
        pass

    if reachable:
        notes.append(f"herdr server ({herdr_session}): reachable (running)")
        try:
            substrate = h.session_backend("herdr")
            workspaces_val = substrate._json("workspace", "list", ref={"herdr_session": herdr_session})
            workspaces = workspaces_val.get("workspaces", [])
            target_ws_ids = {w["workspace_id"] for w in workspaces if w.get("label") == substrate.slug}
            if target_ws_ids:
                panes = substrate._panes(ref={"herdr_session": herdr_session})
                for p in panes:
                    if p.get("workspace_id") in target_ws_ids and not p.get("label"):
                        pane_id = p.get("pane_id")
                        if pane_id:
                            notes.append(f"legacy root pane {pane_id} found in herdr workspace; not closed automatically")
        except Exception:
            pass
    else:
        notes.append(f"herdr server ({herdr_session}): not running (starts on demand)")

    return checks, warnings, notes

_UPSTREAM_PENDING_PRUNE = {".git", "node_modules", ".venv", "__pycache__", ".dolt", ".beads"}

INSTALLED_MANIFEST = ".nogging/installed-manifest.json"

def installer_artifacts(h):
    """(pending, backups) repo-relative paths of installer leftovers: `<file>.nogging-new`
    (upstream content written beside a locally modified file) and `<file>.orig`
    (a `--force` backup). Read-only; never follows symlinked directories."""
    pending, backups = [], []
    for dirpath, dirnames, filenames in os.walk(h.ROOT):
        dirnames[:] = sorted(d for d in dirnames if d not in _UPSTREAM_PENDING_PRUNE)
        if Path(dirpath) == h.ROOT / ".nogging" and "state" in dirnames:
            dirnames.remove("state")   # runtime state, never an installed file
        for name in sorted(filenames):
            rel = (Path(dirpath) / name).relative_to(h.ROOT).as_posix()
            if name.endswith(".nogging-new"): pending.append(rel)
            elif name.endswith(".orig"): backups.append(rel)
    return pending, backups

def installer_artifact_diagnostics(h):
    """(warnings, notes) for the installer's local-modification artifacts.
    Advisory only: never a FAIL, never changes doctor's exit code."""
    warnings, notes = [], []
    pending, backups = installer_artifacts(h)
    for rel in pending:
        base = rel[:-len(".nogging-new")]
        warnings.append(f"locally modified file has pending upstream update: {base} "
                        f"(review {rel} and reconcile)")
    for rel in backups:
        notes.append(f"--force backup of a locally modified file: {rel} (delete it once reviewed)")
    # Locally modified installed files that have no pending upstream copy yet.
    # Unreadable or malformed manifests are skipped silently.
    try:
        recorded = json.loads((h.ROOT / INSTALLED_MANIFEST).read_text()).get("files", {})
    except (OSError, ValueError, AttributeError):
        recorded = {}
    pending_set = set(pending)
    for rel, digest in sorted(recorded.items() if isinstance(recorded, dict) else ()):
        target = h.ROOT / rel
        if not target.is_file() or f"{rel}.nogging-new" in pending_set:
            continue
        try:
            actual = hashlib.sha256(target.read_bytes()).hexdigest()
        except OSError:
            continue
        if actual != digest:
            notes.append(f"locally modified installed file: {rel} (differs from {INSTALLED_MANIFEST})")
    return warnings, notes

# The lean install (adaptive-ceremony, design Decision 7): the installer writes the
# lean block pair, marked by this line, when `ceremony.mode` is not `always-full`.
# A mode change takes effect at the next `update`; until then doctor says so.
CEREMONY_LEAN_SIGNATURE = "<!-- nogging:instructions lean -->"

def ceremony_install_mode(h, cfg=None):
    """The mode the installer acts on. An absent block or an unknown mode is `always-full`.

    Read through `ceremony_settings`, the one accessor of the block."""
    return h.ceremony_settings(cfg)[0]["mode"]

def ceremony_install_diagnostics(h, root=None, cfg=None):
    """WARN lines when the installed Nogging block in AGENTS.md does not match the mode.
    A file without the managed markers (never installed, or removed) is not checked."""
    try:
        text = ((h.ROOT if root is None else root) / "AGENTS.md").read_text()
    except (OSError, ValueError):
        return []
    begin, end = text.find("<!-- nogging:begin -->"), text.find("<!-- nogging:end -->")
    if begin < 0 or end < begin:
        return []
    mode = ceremony_install_mode(h, cfg)
    installed = "lean" if CEREMONY_LEAN_SIGNATURE in text[begin:end] else "full"
    wanted = "full" if mode == "always-full" else "lean"
    if installed == wanted:
        return []
    return [f"AGENTS.md carries the {installed} Nogging block, but ceremony.mode is {mode}, which installs "
            f"the {wanted} one; run `npx github:JoMe92/nogging update` to switch the blocks and the skills"]

# Claude Code reads AGENTS.md by itself from 2.1.277 on, but only while no CLAUDE.md,
# .claude/CLAUDE.md or CLAUDE.local.md in the repository or a directory above it hides it
# (lean-instruction-set design Decisions 11 and 12). The installed fix is a Nogging block in a
# CLAUDE.md the target keeps that imports AGENTS.md; the user-level "Project instructions"
# setting is the other. Both lines are WARNs, never a FAIL.
CLAUDE_MIN_VERSION = (2, 1, 277)
CLAUDE_SHADOW_FILES = ("CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md")
CLAUDE_IMPORT_LINES = {"CLAUDE.md": "@AGENTS.md", ".claude/CLAUDE.md": "@../AGENTS.md",
                       "CLAUDE.local.md": "@AGENTS.md"}
CLAUDE_PLUGIN_IDS = ("cc-plugin-agents-md@builtin", "agents-md@builtin")

def claude_reads_both(home):
    """True when the user settings choose CLAUDE.md and AGENTS.md (read only, never written)."""
    try:
        data = json.loads((home / ".claude" / "settings.json").read_text())
    except (OSError, ValueError):
        return False
    configs = data.get("pluginConfigs") if isinstance(data, dict) else None
    for plugin in CLAUDE_PLUGIN_IDS:
        entry = configs.get(plugin) if isinstance(configs, dict) else None
        options = entry.get("options") if isinstance(entry, dict) else None
        if isinstance(options, dict) and options.get("instructionFiles") == "claude-md-and-agents-md":
            return True
    return False

def claude_shadow_warnings(root, home):
    """One WARN per instruction file that keeps Claude Code from loading AGENTS.md."""
    agents = root / "AGENTS.md"
    if not agents.is_file():
        return []
    for rel, line in CLAUDE_IMPORT_LINES.items():
        try:
            # A link to AGENTS.md itself loads it; so does the import line.
            if (root / rel).resolve() == agents.resolve():
                return []
            if line in (l.strip() for l in (root / rel).read_text().splitlines()):
                return []
        except (OSError, ValueError):
            continue
    if claude_reads_both(home):
        return []
    user_memory = (home / ".claude" / "CLAUDE.md").resolve()
    warnings = []
    for directory in (root, *root.parents):
        for rel in CLAUDE_SHADOW_FILES:
            path = directory / rel
            if not path.is_file() or path.resolve() == user_memory:
                continue
            name = rel if directory == root else str(path)
            warnings.append(f"{name} hides AGENTS.md from Claude Code, which reads AGENTS.md only when no "
                            f"CLAUDE.md is in the repository or above it; add an `@AGENTS.md` line to the "
                            f"repository's CLAUDE.md (`npx github:JoMe92/nogging update` writes it into a "
                            f"CLAUDE.md or .claude/CLAUDE.md it finds), or choose CLAUDE.md and AGENTS.md under "
                            f"Project instructions in Claude Code's /config")
    return warnings

def claude_version_warning(h, root):
    """A WARN when the `claude` on PATH is older than 2.1.277; nothing when it is absent."""
    if not h.tool_on_path("claude"):
        return []
    try:
        result = subprocess.run(["claude", "--version"], cwd=root, capture_output=True, text=True,
                                timeout=10, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return []
    found = re.search(r"(?<![\w.])(\d+)\.(\d+)\.(\d+)\b", result.stdout or "")
    if result.returncode != 0 or not found:
        return []
    version = tuple(int(part) for part in found.groups())
    if version >= CLAUDE_MIN_VERSION:
        return []
    return [f"claude {'.'.join(found.groups())} is on PATH; Claude Code 2.1.277 or later is needed to read "
            f"AGENTS.md, so update Claude Code"]

def claude_instructions_diagnostics(h, root=None, home=None):
    root = Path(h.ROOT if root is None else root).resolve()
    home = Path.home() if home is None else Path(home)
    return claude_shadow_warnings(root, home) + claude_version_warning(h, root)

def loops_file_path(h):
    """The repository-relative path of the loop definitions file."""
    return h.ROOT / h.scfg("loops_file", ".nogging/loops.json")

def loop_config_diagnostics(h):
    """Validate the configured loops_file and every prompt. An invalid file,
    an unknown key, a mode/authority/host rule violation or a prompt that
    carries a secret or email address is a FAIL; `nogg validate` shares this
    path through `doctor`. A missing file means no loops and is OK."""
    import loop_config
    path = loops_file_path(h)
    try:
        config = loop_config.load(path)
        if config is not None:
            loop_config.validate_hosts(config, h.multi_machine_enabled())
            for name in config["loops"]:
                loop_config.check_prompt(loop_config.prompt_path(path, name))
    except ValueError as exc:
        return [(f"loop definitions: {exc}", False)]
    if config is None:
        return [(f"loop definitions: none ({path}; loops_file)", True)]
    return [(f"loop definitions: {path} ({len(config['loops'])} loop(s), "
             f"timezone {config['timezone']})", True)]

def session_dispatch_diagnostics(h):
    """A defect in the `session_dispatch` or `orchestrator_context` block is a FAIL;
    `nogg validate` shares this path through `doctor`. Fine blocks print nothing."""
    return [(f"session dispatch config: {error}", False) for error in h.dispatch_module().config_errors(h.CFG)]

def session_limit_diagnostics(h):
    """`(checks, notes)` of `session_limits`: a defect is a FAIL, because every
    launch refuses it; each ceiling is a NOTE with its count and scope."""
    try:
        summary = h.session_limit_lines()
    except RuntimeError as exc:
        return [(f"session limits: {exc}", False)], []
    except OSError as exc:
        return [], [f"session limits: counts unavailable ({exc})"]
    if summary is None:
        return [], []
    lines, scope = summary
    return [], [f"session limits ({scope}): {'; '.join(lines)}"]

def pause_diagnostics(h):
    """(warnings, notes): a pause is a NOTE and never a FAIL, and a file that cannot be
    used is a WARN, because it silently does not pause anything."""
    module, moment = h.pause_module(), dt.datetime.now(dt.timezone.utc)
    state, problem = module.read(h.pause_path(), moment)
    warnings = [f"{h.pause_path()} cannot be used ({problem}); this host counts as not paused"] if problem else []
    if module.is_due(state, moment):
        warnings.append(f"{h.pause_path()} is past its end, {module.until_text(state)}, and nothing has ended it; "
                        "`nogg resume` does, and until then a failed end holds the digest")
    return warnings, [f"paused until {module.until_text(state)}"] if module.is_active(state, moment) else []

def warm_diagnostics(h):
    """The NOTE of a host whose dispatcher is on: keep-warm, quiet hours and the next
    compaction. It reads no pull request, so it says what that compaction still needs.
    A missing orchestrator has a NOTE of its own, and this adds none."""
    try:
        if not h.dispatch_policy()["enabled"]:
            return []
        module, moment = h.warm_module(), dt.datetime.now(dt.timezone.utc)
        record, state = h.orchestrator_target()
        if record is None:
            return []
        view = h._warm_facts(record, state, h._read_dispatch_state("warm.json"), h.current_pause(moment))
        return [module.status_line(view, h.warm_policy(), moment)]
    except Exception as exc:
        return [f"session warm: unavailable: {exc}"]

LOOP_TICK_WARN_SECONDS = 300

def loop_timer_state(h):
    """The loop scheduler timer of the main checkout and its unit-file state:
    `unavailable` without systemctl on PATH, `unknown` when systemctl is there
    but gives no answer (a fenced session where it is denied)."""
    timer = f"nogg-loops-{h.slugify(h.ORCHESTRATOR_HOME.name)}.timer"
    if not h.tool_on_path("systemctl"):
        return timer, "unavailable"
    try:
        res = h.run("systemctl", "--user", "is-enabled", timer, check=False, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return timer, "unknown"
    state = res.stdout.strip() or "unknown"
    return timer, "enabled" if state in ("enabled", "enabled-runtime") else state

def loop_health_diagnostics(h, now=None):
    """Advisory loop health as `(warnings, notes)`: never a FAIL. An invalid file
    is the FAIL of `loop_config_diagnostics`, so it adds nothing here."""
    loop_config, loop_state = h._lib_import("loop_config", "loop_state")
    now = now or dt.datetime.now(dt.timezone.utc)
    definitions = h.ORCHESTRATOR_HOME / h.scfg("loops_file", ".nogging/loops.json")
    try:
        state = loop_state.read_state(h.ORCHESTRATOR_HOME)
    except ValueError as exc:
        return [f"loop health unavailable: {exc}"], []
    warnings, notes = [], []
    # From state, because a run outlives its definition: a broken or removed
    # file is exactly when a run is left past its limit.
    for name, item in sorted(state.get("loops", {}).items()):
        active = item.get("active_run")
        if active:
            limit = (active.get("run") or {}).get("max_runtime", "1h")
            if now - h.parse_iso(active["started_at"]) > dt.timedelta(
                    minutes=loop_config._runtime_minutes(limit, "max_runtime")):
                warnings.append(f"loop {name} run {active['run_id']} is past its max_runtime of "
                                f"{limit}; a tick should have ended it")
    for name, reason in sorted((state.get("tick_errors") or {}).items()):
        warnings.append(f"loop {name} failed in the last tick: {reason}")
    try:
        config = loop_config.load(definitions)
    except ValueError:
        return warnings, notes
    loops = {name: loop for name, loop in (config or {"loops": {}})["loops"].items()
             if loop["enabled"] and loop.get("host") in (None, os.uname().nodename)}
    for name, loop in loops.items():
        item = state.get("loops", {}).get(name, {})
        if not loop_state.approval_status(h.ORCHESTRATOR_HOME, definitions, config, name)[0]:
            warnings.append(f"loop {name} is unapproved and will not run; review it, then `nogg loop approve {name}`")
        if item.get("suspended"):
            warnings.append(f"loop {name} is suspended after repeated failures; "
                            f"check `nogg loop log {name}`, then `nogg loop resume {name}`")
        elif (item.get("consecutive_failures") and item.get("failing_since")
                and (now - h.parse_iso(item["failing_since"])).total_seconds() > STUCK_DELIVERY_SECONDS):
            warnings.append(f"loop {name} has failed {item['consecutive_failures']} time(s) in a row for "
                            f"{h.humanize_age(item['failing_since'], now)}; check `nogg loop log {name}`")
    timer, timer_state = loop_timer_state(h)
    last_tick = state.get("last_tick")
    if timer_state == "unknown":
        # systemctl cannot answer from here, so say so rather than imply the
        # loops are stopped; the last tick is the evidence a timer is firing.
        if loops and not (last_tick and (now - h.parse_iso(last_tick)).total_seconds() <= LOOP_TICK_WARN_SECONDS):
            seen = f"the last tick was {h.humanize_age(last_tick, now)} ago" if last_tick else "no tick is recorded"
            notes.append(f"loop scheduler: the state of {timer} is unknown from this session "
                         f"(systemctl is not usable here) and {seen}; check it from a shell outside the session "
                         "or run `nogg loop tick` (docs/scheduled-loops.md)")
    elif timer_state == "enabled":
        if not last_tick:
            warnings.append(f"loop scheduler: {timer} is enabled but no tick is recorded")
        elif (now - h.parse_iso(last_tick)).total_seconds() > LOOP_TICK_WARN_SECONDS:
            warnings.append(f"loop scheduler: {timer} is enabled but the last tick was "
                            f"{h.humanize_age(last_tick, now)} ago")
    elif loops:
        notes.append(f"loop scheduler: {len(loops)} enabled loop(s) will not run: {timer} is {timer_state}; "
                     "enable the timer or run `nogg loop tick` (docs/nogging/scheduled-loops.md)")
    return warnings, notes

def dispatch_health_diagnostics(h, moment=None):
    """`(warnings, notes)` on the dispatcher, never a FAIL. A missing orchestrator or timer
    is one NOTE each and says so only while dispatch is on and not paused. A broken block
    is the FAIL of `session_dispatch_diagnostics`, so it adds nothing here. Each line opens
    with `dispatcher:`, because `session <name>:` is the shape of a note about one session."""
    module = h.dispatch_module()
    if module.config_errors(h.CFG):
        return [], []
    policy = h.dispatch_policy()
    if not policy["enabled"]:
        return [], ["dispatcher: off (session_dispatch.enabled is false); nothing nudges a Lead or wakes "
                    "the orchestrator, which keeps its own watchers"]
    moment = moment or dt.datetime.now(dt.timezone.utc)
    switch_off = "`session_dispatch.enabled: false` switches dispatch off"
    memory = h._read_dispatch_state("state.json")
    items = h.wake_module().normalized(h._read_dispatch_state("queue.json")).get("items") or []
    record, _state = h.orchestrator_target()
    timer, timer_state = loop_timer_state(h)
    last_pass = memory.get("last_pass_at")
    age = module.seconds_since(last_pass, moment)
    running = age is not None and age <= LOOP_TICK_WARN_SECONDS
    warnings, notes = [], []
    if timer_state == "enabled" and not running:
        warnings.append(f"dispatcher: {timer} is enabled but "
                        + (f"the last pass was at {last_pass}" if last_pass else "no pass is recorded"))
    if not h.current_pause(moment):
        if record is None:
            notes.append(f"dispatcher: no orchestrator session, so {len(items)} item(s) are held; "
                         f"start one with `nogg orchestrator run`; {switch_off}")
        if timer_state not in ("enabled", "unknown"):
            notes.append(f"dispatcher: nothing fires a pass automatically, because {timer} is {timer_state}; "
                         f"enable it (docs/nogging/scheduled-loops.md) or run "
                         f"`nogg session dispatch --once` meanwhile; {switch_off}")
    if record is not None:
        notes.append(f"dispatcher: running, last pass {h.humanize_age(last_pass, moment)} ago; the orchestrator "
                     "needs no watchers of its own" if running
                     else "dispatcher: not running; the orchestrator keeps its own watchers")
    if items:
        oldest = min(items, key=lambda item: str(item.get("created_at")))
        notes.append(f"dispatcher: {len(items)} item(s) queued, the oldest {h.humanize_age(oldest.get('created_at'), moment)} "
                     f"old ({oldest.get('kind')} {oldest.get('session')}); see `nogg session inbox`")
    notes.extend(f"dispatcher: {name} has spent its {budget} budget"
                 for name, budget in module.spent_budgets(memory, policy))
    return warnings, notes

STUCK_DELIVERY_SECONDS = 30 * 60

def orchestrator_delivery_diagnostics(h, moment=None):
    """`(warnings, notes)` on what reaches the orchestrator, never a FAIL: unsent
    text in its composer, and a wake delivery that has kept failing for over 30
    minutes. Text a failed send of ours left, or text a send was refused against,
    blocks every loop and wake, so it is a WARN; other unsent text is a NOTE,
    because a person may be typing it. Reads the pane, never keys it."""
    moment = moment or dt.datetime.now(dt.timezone.utc)
    warnings, notes = [], []
    queue = h.wake_module().normalized(h._read_dispatch_state("queue.json"))
    since = queue.get("failing_since")
    failed_for = h.dispatch_module().seconds_since(since, moment) if since else None
    if failed_for is not None and failed_for > STUCK_DELIVERY_SECONDS:
        warnings.append(f"orchestrator: wake delivery has failed for {h.humanize_age(since, moment)} "
                        f"({len(queue.get('items') or [])} item(s) waiting); last error: "
                        f"{queue.get('last_error') or 'unknown'}; see `nogg session inbox`")
    record, _state = h.orchestrator_target()
    if record is None:
        return warnings, notes
    name, agent = record["name"], record.get("agent") or "claude"
    ledger = h.typed_ledger(name, h.orchestrator_sessions_dir())
    kind, text, above = h.composer_view(name, agent)
    blocked, ours = ledger.get("blocked"), ledger.get("entries")
    if kind == "input":
        module = h.composer_module()
        pastes = module.placeholders(text)
        owned = module.owned_tail(text, bool(above), ours or [], ledger.get("sent") or [])
        known = (None if owned else
                 module.owned_tail(text, bool(above), ours or [],
                                   (ledger.get("sent") or []) + h._known_loop_messages()))
        origin = ("left by a failed send of ours; the next send erases it" if owned
                  else "only loop messages, though not from a recorded send; a send erases it once "
                       f"sends have been refused for {h.KNOWN_CLEAR_SECONDS // 60} min" if known
                  else "not from a recorded send (a person may have typed it)")
        stamp = (blocked or {}).get("since") or (ours[0].get("at") if ours else None)
        line = (f"orchestrator composer holds unsent text: {len(text)} visible chars, {pastes} paste "
                f"placeholder(s), {above} more row(s) scrolled out; {origin}"
                + (f"; blocked for {h.humanize_age(stamp, moment)}" if stamp else ""))
        if blocked or ours:
            warnings.append(line + f"; send it or clear it (`nogg session attach {name}`)")
        else:
            notes.append(line)
    elif kind == "unknown" and blocked:
        warnings.append(f"orchestrator composer cannot be read and sends have been refused against it for "
                        f"{h.humanize_age(blocked.get('since'), moment)} ({blocked.get('reason')}); "
                        f"check `nogg session attach {name}`")
    return warnings, notes

GIT_HOOK_NAMES = ("pre-commit", "commit-msg", "pre-push", "pre-rebase")

NOGG_HOOK_BLOCK_BEGIN = "# --- BEGIN NOGGING HOOK v1 ---"

def classify_git_hooks(h, layout, hooks_dir, installed, reference, committed=None):
    """(warnings, notes) about Nogging's Git hooks where Git reads them. Pure.

    `layout` is one of the three `scripts/install-hooks` distinguishes: "default"
    (the repository's own hooks directory, holding copies of scripts/hooks/),
    "beads" (core.hooksPath is this checkout's .beads/hooks, composed with a
    Nogging block) or "other" (any other core.hooksPath). `installed`,
    `reference` and `committed` map a hook name to its text, or None when the
    file is missing (committed: untracked). Current hooks give nothing."""
    committed = committed or {}
    absent, differing, drifted = [], [], []
    for name in GIT_HOOK_NAMES:
        text = installed.get(name)
        if layout == "default":
            if text is None:
                absent.append(name)
            elif reference.get(name) is not None and text != reference[name]:
                differing.append(name)
            continue
        if text is None or NOGG_HOOK_BLOCK_BEGIN not in text:
            absent.append(name)
        if layout == "beads" and committed.get(name) is not None and text != committed[name]:
            drifted.append(name)
    warnings, notes = [], []
    if absent:
        what = ", ".join(absent)
        if layout == "other":
            warnings.append(f"git hooks: Git reads hooks from core.hooksPath {hooks_dir}, where {what} "
                            "lacks the Nogging block, so Nogging's commit-time checks do not run; "
                            "call scripts/hooks/ from there or clear core.hooksPath, "
                            "see docs/installation.md (core.hooksPath)")
        else:
            warnings.append(f"git hooks: Git does not run Nogging's {what} hook from {hooks_dir} "
                            "(missing or without the Nogging block); run ./scripts/install-hooks")
    if differing:
        notes.append(f"git hooks: installed {', '.join(differing)} in {hooks_dir} differs from this "
                     "checkout's scripts/hooks/; rerun ./scripts/install-hooks to update it")
    if drifted:
        notes.append(f"git hooks: tracked .beads/hooks/{', .beads/hooks/'.join(drifted)} differs from its "
                     "committed version; a checkout, reset or new worktree restores the hook without the "
                     "Nogging block, so commit the composed hooks (docs/installation.md)")
    return warnings, notes

def git_hooks_diagnostics(h, root=None):
    """Read-only doctor check of where Git reads hooks (honouring core.hooksPath):
    at most two `git` processes, no file changed. Returns (warnings, notes)."""
    root = Path(root or h.ROOT)
    out = h.run("git", "rev-parse", "--path-format=absolute", "--git-path", "hooks",
              "--git-common-dir", check=False)
    lines = out.stdout.splitlines()
    if out.returncode or len(lines) < 2:
        return [], [f"git hooks: cannot tell where Git reads hooks: {out.stderr.strip()}"]
    hooks_dir, common = Path(lines[0]), Path(lines[1])
    canon = os.path.realpath
    if canon(hooks_dir) == canon(common / "hooks"):
        layout = "default"
    elif canon(hooks_dir) == canon(root / ".beads" / "hooks"):
        layout = "beads"
    else:
        layout = "other"

    def read(path):
        try:
            return path.read_bytes().decode("utf-8", "replace") if path.is_file() else None
        except OSError:
            return None
    installed = {n: read(hooks_dir / n) for n in GIT_HOOK_NAMES}
    reference = {n: read(root / "scripts" / "hooks" / n) for n in GIT_HOOK_NAMES}
    committed = {}
    if layout == "beads":
        batch = subprocess.run(["git", "cat-file", "--batch"], cwd=root, capture_output=True,
                               input="".join(f"HEAD:.beads/hooks/{n}\n" for n in GIT_HOOK_NAMES).encode())
        data = batch.stdout
        for n in GIT_HOOK_NAMES:
            header, _, data = data.partition(b"\n")
            parts = header.split()
            if len(parts) == 3 and parts[1] == b"blob":
                size = int(parts[2])
                committed[n] = data[:size].decode("utf-8", "replace")
                data = data[size + 1:]
    return classify_git_hooks(h, layout, str(hooks_dir), installed, reference, committed)

def _terminal_safe(value):
    """Render control characters visibly without altering printable path characters."""
    return "".join(c if c.isprintable() else c.encode("unicode_escape").decode("ascii")
                   for c in str(value))


def openspec_write_diagnostics(h):
    """Advisory worktree and workflow checks; a lock exempts only its checkout."""
    warnings, notes = [], []
    checkout = None
    try:
        record = json.loads((h.planning_locks() / "planning.lock").read_text())
        if isinstance(record, dict) and isinstance(record.get("checkout"), str) and record["checkout"]:
            checkout = Path(record["checkout"]).resolve()
    except (OSError, ValueError):
        pass
    try:
        result = subprocess.run(["git", "-C", str(h.ROOT), "worktree", "list", "--porcelain", "-z"],
                                capture_output=True, check=True)
        for field in result.stdout.split(b"\0"):
            if not field.startswith(b"worktree "):
                continue
            worktree = Path(os.fsdecode(field[len(b"worktree "):]))
            if checkout is not None and worktree.resolve() == checkout:
                continue
            try:
                status = subprocess.run(["git", "-C", str(worktree), "status", "--porcelain=v1", "-z",
                                         "--untracked-files=all", "--", "openspec/"],
                                        capture_output=True, check=True)
            except (OSError, subprocess.CalledProcessError) as exc:
                notes.append(f"OpenSpec worktree check unavailable for {_terminal_safe(worktree)}: {_terminal_safe(exc)}")
                continue
            if status.stdout:
                warnings.append(f"uncommitted openspec/ changes in worktree {_terminal_safe(worktree)}")
    except (OSError, subprocess.CalledProcessError) as exc:
        notes.append(f"OpenSpec worktree check unavailable: {exc}")
    workflows = h.ROOT / ".github/workflows"
    found = False
    try:
        for path in workflows.rglob("*"):
            if path.is_file() and b"check-openspec-writes" in path.read_bytes():
                found = True
                break
    except OSError as exc:
        notes.append(f"OpenSpec workflow check unavailable: {exc}")
    if not found:
        notes.append("no workflow runs check-openspec-writes; see .nogging/templates/ci/nogging-openspec.yml")
    return warnings, notes


# The Console and dashboard services that `update` retires (t3-remove-console, Decision 2), and
# which of their state files it deletes; the same table as bin/lib/retire.js, which a test keeps
# in step. Every other file under the state directory is the user's and is kept.
RETIRED_SERVICES = (("console", "Console"), ("dashboard", "dashboard"))
RETIRED_STATE_DELETED = {
    "console": (r"secret", r"\.secret\.[^/]*\.tmp", r"login-codes/.*", r"grants/.*",
                r"notifications/vapid\.json", r"service\.json", r"\.service\.json\.[^/]*\.tmp",
                r"served-build\.json", r"\.served-build\.json\.[^/]*\.tmp", r"pi-search\.sock",
                r"planner/devices/.*", r"planner/pairing/.*", r"planner/owners/[^/]+/push/.*"),
    "dashboard": (r"secret", r"consent\.json", r"control\.sock"),
}


def retired_state_kind(service, rel):
    """`deleted` (a secret or service record `update` deletes) or `kept`, for a path relative
    to the service's state directory."""
    return "deleted" if any(re.fullmatch(p, rel) for p in RETIRED_STATE_DELETED[service]) else "kept"


def unit_workdir(text):
    """A unit file's WorkingDirectory= with `%%` unescaped, or None."""
    found = None
    for line in text.splitlines():
        match = re.match(r"\s*WorkingDirectory\s*=\s*(.*?)\s*$", line)
        if match:
            found = match.group(1)
    return found.removeprefix("-").replace("%%", "%") if found else None


def unit_names_checkout(text, root):
    """Whether a unit file's WorkingDirectory= names the checkout `root`."""
    workdir = unit_workdir(text)
    if not workdir or not os.path.isabs(workdir):
        return False
    return (os.path.normpath(workdir) == os.path.normpath(str(root))
            or os.path.realpath(workdir) == os.path.realpath(str(root)))


def retired_service_diagnostics(root, slug, env=None):
    """WARN for a Console or dashboard unit of this checkout still installed and for secrets
    or service records left under their state, NOTE for the user's files kept there; each
    names `update`. Reads names and the unit's working directory only; never runs systemctl,
    follows no link and changes nothing."""
    env = os.environ if env is None else env
    config = env.get("XDG_CONFIG_HOME") or ""
    if not os.path.isabs(config):
        home = env.get("HOME") or ""
        config = os.path.join(home, ".config") if os.path.isabs(home) else ""
    warnings, notes = [], []
    for key, label in RETIRED_SERVICES:
        name = f"nogg-{key}-{slug}.service"
        unit = Path(config, "systemd", "user", name) if config else None
        if unit is not None and unit.is_symlink():
            warnings.append(f"retired {label} unit {name} is still installed as a link ({unit}); "
                            "check it, then retire it with `update`")
        elif unit is not None and unit.is_file():
            try:
                text = unit.read_text(encoding="utf-8", errors="replace")
            except OSError:
                text = ""
            workdir = unit_workdir(text)
            if unit_names_checkout(text, root):
                warnings.append(f"retired {label} unit {name} is still installed; `update` stops, "
                                "disables and deletes it")
            elif workdir and os.path.isabs(workdir) and not os.path.exists(workdir):
                warnings.append(f"retired {label} unit {name} names {workdir}, which no longer exists: "
                                "the checkout may have been moved; check it, then run "
                                f"`systemctl --user disable --now {name}`, delete {unit} and run `update`")
        rel = f".nogging/state/{key}"
        state = Path(root, rel)
        if state.is_symlink() or (state.is_dir() and os.path.realpath(state)
                                  != os.path.join(os.path.realpath(root), rel)):
            notes.append(f"retired {label} state {rel} is or lies behind a link; `update` does not follow it")
            continue
        if not state.is_dir():
            continue
        deleted, kept = 0, 0
        for current, dirs, files in os.walk(state, followlinks=False):
            for entry in files + [d for d in dirs if os.path.islink(os.path.join(current, d))]:
                path = os.path.relpath(os.path.join(current, entry), state).replace(os.sep, "/")
                if os.path.islink(os.path.join(current, entry)) or retired_state_kind(key, path) == "kept":
                    kept += 1
                else:
                    deleted += 1
        if deleted:
            warnings.append(f"retired {label} secrets or service records remain under {rel}/ ({deleted}); "
                            "`update` deletes them once the unit is gone")
        if kept:
            notes.append(f"retired {label} state keeps {kept} file(s) of yours under {rel}/; `update` "
                         "retires the service and keeps them: delete them when you no longer need them")
    return warnings, notes


def t3_diagnostics(h):
    """Report the optional T3 executable and project setup, without failing doctor."""
    notes = []
    if not h.tool_on_path("t3"):
        notes.append("t3 not on PATH (optional; tested version 0.1.17)")
    else:
        try:
            result = subprocess.run(["t3", "--version"], cwd=h.ROOT, capture_output=True,
                                    text=True, timeout=5)
            output = (result.stdout or result.stderr).strip()
            version = re.search(r"(?<![\w.])v?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\b", output)
            if result.returncode == 0 and version:
                notes.append(f"t3 version {version.group(1)} (tested version 0.1.17)")
            else:
                notes.append(f"t3 on PATH; version unavailable (tested version 0.1.17; exit {result.returncode})")
        except (OSError, subprocess.TimeoutExpired) as exc:
            notes.append(f"t3 on PATH; version check unavailable ({exc}; tested version 0.1.17)")
    try:
        config = json.loads((h.ROOT / "t3.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        notes.append("t3.json missing; run update to install Nogging worktree setup")
    except (OSError, ValueError, UnicodeError):
        notes.append("t3.json invalid or unreadable; fix it and run update for Nogging worktree setup")
    else:
        scripts = config.get("scripts") if isinstance(config, dict) else None
        if isinstance(scripts, list) and any(isinstance(s, dict) and s.get("name") == "Nogging worktree setup"
                                             for s in scripts):
            notes.append('t3.json: Nogging worktree setup present in the file; T3 runs it only after '
                         '"Import from t3.json" in the project settings')
        else:
            notes.append("t3.json: Nogging worktree setup missing; run update")
    return notes


def doctor(h, audit=False, with_recover=False, with_sandbox=False, refuse_task_format=False):
    # A fresh install starts with the OpenSpec write boundary closed. Bootstrap
    # the sentinel once, only when nothing has toggled the boundary yet (no
    # sentinel and no planning lock). An install whose repo has core.hooksPath
    # set skips scripts/install-hooks, so doctor is the other creation point the
    # spec names. Idempotent; never disturbs a live planning session.
    if not h.sentinel_path().exists() and not (h.planning_locks() / "planning.lock").exists():
        h.write_sentinel(by="doctor")
    checks = []
    for cmd in ("git", "python3", h.CFG["beads_command"], "dolt"):
        checks.append((cmd, h.tool_on_path(cmd)))
    checks.extend(h.session_helper_diagnostics())
    warnings = []
    tmux_warning = h.tmux_sandboxed_warning()
    if tmux_warning:
        warnings.append(tmux_warning)
    tasks, issues = {}, []
    try:
        with h.startup_phase("reading Beads and checking the OpenSpec mapping"):
            tasks, issues, problems, validation_warnings = h.validate()
        warnings.extend(validation_warnings)
    except Exception as exc: problems = [str(exc)]
    checks.extend((p, False) for p in problems)
    # Task format (`Check:` and `Tests:`): only `validate` fails on it. `doctor`
    # shows the same findings as NOTEs, so it and `sync` stay green on any plan.
    task_refusals, task_notes = [], []
    try:
        task_refusals, task_notes = h.task_format_findings(issues)
    except (OSError, ValueError) as exc:
        task_notes.append(f"task format check unavailable: {exc}")
    if refuse_task_format:
        checks.extend((refusal, False) for refusal in task_refusals)
    else:
        task_notes = [f"{refusal} (validate and materialize refuse it)" for refusal in task_refusals] + task_notes
    # Lite specs (adaptive-ceremony): `validate` fails on a refused one, `doctor`
    # prints the same as a NOTE; the score of a passing one is a NOTE in both.
    lite_checks, lite_notes = h.lite_spec_diagnostics(refuse_task_format)
    checks.extend(lite_checks)
    task_notes = task_notes + lite_notes
    checks.extend(loop_config_diagnostics(h))
    checks.extend(session_dispatch_diagnostics(h))
    limit_checks, limit_notes = session_limit_diagnostics(h)
    checks.extend(limit_checks)
    checks.extend(h.pi_extensions_diagnostics())
    checks.extend(h.pi_provider_order_diagnostics())
    try:
        with h.startup_phase("checking loops, sessions and dispatch"):
            loop_warnings, loop_notes = loop_health_diagnostics(h)
    except Exception as exc:
        loop_warnings, loop_notes = [], [f"loop health check unavailable: {exc}"]
    warnings.extend(loop_warnings)
    pause_warnings, pause_notes = pause_diagnostics(h)
    warnings.extend(pause_warnings)
    try:
        dispatch_warnings, dispatch_notes = dispatch_health_diagnostics(h)
    except Exception as exc:
        dispatch_warnings, dispatch_notes = [], [f"dispatcher: health unavailable: {exc}"]
    warnings.extend(dispatch_warnings)
    try:
        delivery_warnings, delivery_notes = orchestrator_delivery_diagnostics(h)
    except Exception as exc:
        delivery_warnings, delivery_notes = [], [f"orchestrator: delivery health unavailable: {exc}"]
    warnings.extend(delivery_warnings)
    dispatch_notes = dispatch_notes + delivery_notes
    retired_warnings, retired_notes = retired_service_diagnostics(h.ORCHESTRATOR_HOME, h.orchestrator_slug())
    warnings.extend(retired_warnings)
    if h.FAILURE_RECORD.exists():
        try: rec = json.loads(h.FAILURE_RECORD.read_text())
        except (ValueError, OSError): rec = {}
        if rec:
            retry = rec.get("next_retry_after") or "none (not retried automatically)"
            checks.append((f"last sync failed ({rec.get('classification')}): "
                           f"attempt {rec.get('attempts')}/{rec.get('max_attempts')}, "
                           f"next retry {retry} — {str(rec.get('error', '')).splitlines()[0]}", False))
    # agent_state_roots: a malformed declaration, or a declared directory a
    # labelled launch would refuse, is a WARN, never a FAIL. Nothing is granted.
    declared = h.CFG.get("agent_state_roots", {})
    try: h.resolve_agent_state_roots([(a, "doctor") for a in declared] if isinstance(declared, dict) else ())
    except RuntimeError as exc: warnings.append(str(exc))
    herdr_checks, herdr_warnings, herdr_notes = herdr_doctor_diagnostics(h)
    checks.extend(herdr_checks)
    warnings.extend(herdr_warnings)
    warnings.extend(ceremony_install_diagnostics(h))
    warnings.extend(claude_instructions_diagnostics(h))
    # Agent routing: an invalid file is a FAIL (every routed launch would
    # refuse); per-entry caveats are NOTEs (design decision 8).
    routing_checks, routing_notes = h.agent_routing_diagnostics()
    checks.extend(routing_checks)
    artifact_warnings, artifact_notes = installer_artifact_diagnostics(h)
    warnings.extend(artifact_warnings)
    warnings.extend(h.task_sizing()[2])
    warnings.extend(h.ceremony_settings()[2])
    warnings.extend(testing_config_warnings(h))
    ci_line = test_ci_diagnostics(h)
    if ci_line and ci_line[0] == "WARN":
        warnings.append(ci_line[1])
    nightly_warnings, nightly_notes = test_nightly_diagnostics(h)
    warnings.extend(nightly_warnings)
    warnings.extend(h.usage_collection_warnings())
    try:
        hook_warnings, hook_notes = git_hooks_diagnostics(h)
    except Exception as exc:
        hook_warnings, hook_notes = [], [f"git hooks: check unavailable: {exc}"]
    warnings.extend(hook_warnings)
    openspec_warnings, openspec_notes = openspec_write_diagnostics(h)
    warnings.extend(openspec_warnings)
    for name, ok in checks: print(f"{'OK' if ok else 'FAIL'}  {name}")
    # Warnings are advisory (a committed-but-open Bead and the like): shown
    # distinctly from FAIL, and they never change doctor's exit code.
    for w in warnings: print(f"WARN  {w}")
    # Optional tools: reported as a note, never a checked failure — a missing
    # one does not redden `doctor` or change its exit code.
    notes = [h.boundary_state_line(),
             "compatibility baseline: Node 22+, Python 3.9-3.13, "
             "Git 2.30+, Bash 4.4+, OpenSpec 1.11.x, Beads 1.2.x, Dolt 2.3.x "
             "(docs/nogging/compatibility.md)"]
    notes.extend(t3_diagnostics(h))
    notes.extend(routing_notes)
    notes.extend(testing_trend_notes(h))
    notes.extend(loop_notes)
    notes.extend(pause_notes)
    notes.extend(dispatch_notes)
    notes.extend(retired_notes)
    notes.extend(warm_diagnostics(h))
    notes.extend(h.mapping_health_lines())
    try:
        integrity_lines, _integrity_attention = h.worktree_integrity_diagnostics()
        notes.extend(f"worktree integrity: {line}" for line in integrity_lines)
    except Exception as exc:
        notes.append(f"worktree integrity check unavailable: {exc}")
    notes.extend(artifact_notes)
    notes.extend(hook_notes)
    notes.extend(openspec_notes)
    if ci_line and ci_line[0] == "NOTE":
        notes.append(ci_line[1])
    notes.extend(nightly_notes)
    # Advisory only, like every other NOTE here: never a FAIL, never changes
    # doctor's exit code. `/plan`'s archive step (TASK-TCC-004) is what
    # actually archives a change; doctor only surfaces readiness.
    for change in h.archive_ready_changes(tasks, issues):
        notes.append(f"change ready to archive: {change} (every mapped Bead is closed)")
    # Task sizing is advisory: an undersized, oversized or unestimated open task is a NOTE
    # (a malformed task_sizing a WARN, above); neither changes the exit code.
    try:
        notes.extend(h.task_sizing_notes())
    except (OSError, ValueError) as exc:
        notes.append(f"task sizing check unavailable: {exc}")
    notes.extend(task_notes)
    if h.SKIP_RECORD.exists():
        try: srec = json.loads(h.SKIP_RECORD.read_text())
        except (ValueError, OSError): srec = {}
        if srec.get("reason"):
            notes.append(f"last sync skipped: {srec['reason']} "
                         f"({h.humanize_age(srec.get('at'))})")
    # multi_machine is opt-in (default false): never checked, never a FAIL,
    # never changes the exit code — just visibility into an unpushed local
    # Dolt history per design.md Decision 2.
    if h.multi_machine_enabled():
        ahead = h.dolt_ahead_of_remote()
        if ahead:
            notes.append(f"multi-machine: local Dolt is {ahead} commit(s) "
                         f"ahead of its remote — run `bd dolt push` before ending this session")
    codex_present = h.tool_on_path("codex")
    notes.append("codex available" if codex_present
                 else "codex not installed; only needed for the Codex agent path")
    # Informational nudge (never a failure): the repo ships Codex prompts but at
    # least one is not linked into the dir Codex 0.148 actually reads.
    if codex_present:
        prompt_plan = h.codex_prompt_link_plan()
        if prompt_plan and any(state != "linked" for _, _, state in prompt_plan):
            notes.append(f"codex prompts present in .codex/prompts/ but not linked into "
                         f"{h.codex_home() / 'prompts'}/ "
                         f"(run: ./scripts/nogg codex-prompts-link)")
        notes.append(h.codex_hook_line())
    # Sandbox diagnosis (NOTE-only, never raises): offline write-probes always,
    # SSH fetch and scripts/test only with --sandbox; a skip NOTE without codex.
    with h.startup_phase("probing the Codex sandbox", timeout=30):
        notes.extend(codex_sandbox_diagnosis(h, h.ROOT, with_sandbox=with_sandbox))
    notes.extend(h.test_storage_notes())
    notes.extend(testing_capacity_notes(h))
    agy_present = h.tool_on_path("agy")
    state_roots = h.CFG.get("agent_state_roots", {})
    if agy_present and not (isinstance(state_roots, dict) and state_roots.get("antigravity")):
        notes.append("agy is installed but agent_state_roots.antigravity is not declared; "
                     "add \"antigravity\": [\"~/.gemini/antigravity-cli\"] to the "
                     "agent_state_roots key in .nogging/config.json")
    notes.append("agy available; baselines 1.3.2 (core) and 1.3.3 (quota) have unsigned live evidence"
                 if agy_present else "agy not installed; only needed for the Antigravity agent path")
    notes.append("Antigravity: no validated filesystem/network sandbox; sandbox requests refuse; "
                 "quota gating uses the runtime /usage model-group buckets (unknown model mapping is unknown usage)")
    if agy_present:
        try:
            h.validate_antigravity_guard(h.ROOT)
            notes.append("Antigravity guard installed; launch prepares only selected workspace trust; restricted requires request-review")
        except RuntimeError as exc:
            notes.append(str(exc))
    pi_path = shutil.which("pi")
    notes.append("pi available" if pi_path
                 else "pi not installed; only needed for the Pi agent path")
    if pi_path:
        notes.extend(h.pi_prerequisite_notes(pi_path))
    notes.extend(h.pi_extension_notes())
    notes.extend(herdr_notes)
    try:
        repository = h.canonical_repository_state(h.ROOT)
        notes.append(f"canonical planning boundary: {repository['locks_dir']}")
        notes.append(f"canonical discovery acknowledgements: {repository['state_dir']}/acknowledged-discoveries.json")
    except RuntimeError as exc:
        notes.append(f"canonical repository state unavailable; OpenSpec authorization denied: {exc}")
    # The always-on Orchestration Agent: report the service state, linger, and
    # the authority label of a live orchestrator session. Its absence or
    # inactivity is never a failure (it is opt-in, like the Codex/Pi paths);
    # only a service that is enabled while user lingering is off rates a NOTE.
    orch_unit = h.orchestrator_unit()
    orch_lock = h.classify_orchestrator_lock()
    notes.append(f"orchestrator lock: {orch_lock.display_state} ({h.ORCHESTRATOR_LOCKS / 'orchestrator.lock'}); {orch_lock.liveness}")
    local_lock_note = h.orchestrator_local_lock_note()
    if local_lock_note:
        notes.append(local_lock_note)
    if h.tool_on_path("systemctl"):
        enabled = h._systemctl("is-enabled", orch_unit).stdout.strip()
        active = h._systemctl("is-active", orch_unit).stdout.strip() or "inactive"
        linger = h._linger_on()
        live_session = h.orchestrator_live_session()
        live = live_session is not None
        live_label = live and (h.orchestrator_authority_module().record_label(live_session[1])
                               or h._profile_display(live_session[1]))
        if enabled in ("", "not-found"):
            notes.append(f"orchestrator service {orch_unit} not installed "
                         f"(optional — run the printed `systemctl --user enable --now` line to use it)")
        else:
            notes.append(f"orchestrator service {orch_unit}: {enabled}, {active}; "
                         f"linger {'on' if linger else 'off'}; "
                         f"{f'a {live_label} session is live' if live else 'no live session'}")
            if enabled == "enabled" and not linger:
                notes.append("orchestrator service is enabled but user lingering is off — "
                             "it will not start at boot without a login; run "
                             f"`loginctl enable-linger {getpass.getuser()}`")
    else:
        notes.append("systemctl not available; orchestrator service state not checked")
    try:
        notes.append("orchestrator: " + h.orchestrator_status_module().summary(
            h.orchestrator_status_document(live_detail=False)))
    except Exception as exc:
        notes.append(f"orchestrator diagnostics could not run: {exc}")
    # Cloud session visibility: informational only, like every other
    # environment-presence check above — never a FAIL, never changes the exit
    # code, and silent outside a cloud session (CLAUDE_CODE_REMOTE unset).
    if os.environ.get("CLAUDE_CODE_REMOTE") == "true":
        hooks_path = h.run("git", "config", "--get", "core.hooksPath", check=False).stdout.strip()
        notes.append(f"cloud session: core.hooksPath is {hooks_path!r}" if hooks_path
                     else "cloud session: core.hooksPath is not set")
        notes.append("cloud session: bd is on PATH" if h.tool_on_path(h.CFG["beads_command"])
                     else "cloud session: bd is not on PATH")
    # Flagged running sessions (TASK-SLK-005/006/007): one NOTE per session
    # that is awaiting_manual_approval, change-complete, or bead-blocked —
    # the single-command version of a per-session manual tmux audit. Shares
    # `_sweep_state`/`classify_session` with `session sweep` itself, never a
    # shell-out; `has-unsent-input` and the idle-duration figure stay
    # `sweep`-only detail (design.md Decision 4).
    live_sessions = h.tmux_sessions()
    for _path, rec in h.session_records():
        if h.reconciled_state(rec, live_sessions) != "running":
            continue
        sess_name = rec.get("name")
        if rec.get("bead_id"):
            state = h._sweep_state(rec)
            if state != "active":
                notes.append(f"session {sess_name}: {state}")
            # Cached evidence only: doctor never makes the remote check call.
            summary, attention = h._checks_summary(h._load_checks_cache(sess_name))
            if attention:
                notes.append(f"session {sess_name}: {summary}")
        try:
            cstate, _pane = h.classify_session(rec, live_sessions)
            if cstate == "awaiting_manual_approval":
                notes.append(f"session {sess_name}: awaiting_manual_approval "
                             f"(idle in manual mode; needs a human to approve each step)")
        except Exception:
            pass
    # The interrupted-run checks: doctor always prints a one-line summary
    # (`recover` folds the full report). Read-only, like the rest of doctor.
    try:
        rsections, rattention = h.recover_scan()
    except Exception as exc:
        rsections, rattention = [], []
        notes.append(f"recover checks could not run: {exc}")
    notes.append(f"recover: {len(rattention)} item(s) need attention"
                 + (f" — {', '.join(rattention)}" if rattention else " (nothing in flight)"))
    notes.extend(h.persona_mismatch_notes())
    notes.extend(h.launch_profile_notes())
    notes.extend(h.supervised_launch_permission_notes())
    notes.extend(h.local_permission_audit_notes())
    notes.extend(h.model_selection_notes())
    notes.extend(h.pi_provider_credential_notes())
    notes.extend(h.model_review_notes())
    notes.extend(h.host_state_notes())
    notes.extend(h.blocked_running_sessions_notes())
    notes.extend(limit_notes)
    notes.extend(h.usage_collection_notes())
    try:
        notes.extend(h.usage_module().quota_freshness_notes(h.CFG.get("usage_gate")))
    except Exception:
        pass
    try:
        notes.extend(h.usage_module().unknown_policy_notes(h.CFG.get("usage_gate"), h.usage_cache_observations()))
    except Exception:
        pass
    for note in notes: print(f"NOTE  {note}")
    recover_lines = []
    if with_recover:
        for title, lines in rsections:
            recover_lines.append(f"RECOVER  {title}")
            recover_lines.extend(f"RECOVER    {ln}" for ln in lines)
        for ln in recover_lines: print(ln)
    # Informational only: never a checked failure, never changes the exit code.
    infos = h.stale_codex_rule_lines()
    for info in infos: print(f"INFO  {info}")
    if audit:
        report = h.data_dir(h.REPORTS) / f"audit-{dt.datetime.now():%Y%m%dT%H%M%S}.txt"
        report.write_text("\n".join(
            [f"{'OK' if ok else 'FAIL'}  {name}" for name, ok in checks]
            + [f"WARN  {w}" for w in warnings]
            + [f"NOTE  {note}" for note in notes]
            + recover_lines
            + [f"INFO  {info}" for info in infos]) + "\n")
        print(f"report: {report.relative_to(h.ROOT)}")
    # `doctor` keeps its tool-availability exit semantics; `doctor --recover`
    # additionally fails when the interrupted-run checks flag anything.
    if any(not ok for _, ok in checks) or (with_recover and rattention): sys.exit(1)

def testing_trend_notes(h):
    """`doctor`'s NOTEs from the run records: a stage whose median grew, a latest
    run over budget, a Lead's `--allow-full`. Never a WARN, never an exit code."""
    try:
        stages, runs, _ = h.testing_modules()
        threshold = stages.parse_testing(h.CFG.get("testing"))[0]["trend_threshold_percent"]
        records = runs.read_records(h.TEST_STATE)
        return h.testing_report_module().doctor_notes(records, dt.datetime.now(dt.timezone.utc), threshold)
    except (OSError, ValueError, KeyError):
        return []

def testing_config_warnings(h):
    """`doctor`'s WARNs for the `testing` block; no block means nothing to read."""
    try:
        return h.testing_resolved()[2]
    except (OSError, ValueError, ImportError):
        return []

def testing_capacity_notes(h):
    """`doctor`'s NOTE: the effective heavy-test capacity and where each value came from."""
    try:
        return [f"test capacity: {h.testing_capacity_line()}; host-local file "
                f"{h.TEST_STATE / h.testing_modules()[0].HOST_FILE} (optional, per host, untracked)"]
    except (OSError, ValueError, ImportError):
        return []

def test_ci_diagnostics(h):
    """(level, text) for `doctor`'s CI reality check, or None. Never raises, never
    changes the exit code; the decisions live in scripts/lib/testing_ci.py."""
    try:
        testing_ci, ci, configured, gh, now = h.test_ci_inputs()
        line, entry = testing_ci.check(ci, configured, gh, now, cache=h.test_ci_cache(),
                                       nightly_recorded=h.test_last_nightly() is not None)
        h.test_ci_store(entry)
        return line
    except Exception as exc:
        return ("NOTE", f"CI reality check unavailable: {exc.__class__.__name__}")

def test_nightly_diagnostics(h):
    """(warnings, notes) for `doctor`: a failed last run, and the timer to enable where
    nothing else tests the branch. Never raises, never changes the exit code."""
    try:
        cached = h.test_ci_cache()
        kind = cached.get("result") if isinstance(cached, dict) else None
        if not h.testing_modules()[0].ci_files(h.ROOT):
            kind = "absent"
        return h.testing_nightly_module().doctor_lines(h.test_nightly_record(), kind,
                                                     f"nogg-nightly-{h.slugify(h.ORCHESTRATOR_HOME.name)}")
    except Exception:
        return [], []
