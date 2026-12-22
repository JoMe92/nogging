"""Console read sources, with checkout and tool lookups supplied by scripts/nogg."""
import datetime as dt
import hashlib
import json
import os
import re
import shlex
import subprocess
import time
from functools import partial
from pathlib import Path


def console_pr_cache(h, results, now_fn, host):
    """The private pull request cache in `nogg`'s own cache directory, keyed by the canonical
    checkout's real path so two checkouts never share answers: one folder for the ticket page's
    pull request entries and the Delivery page's list."""
    base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    key = hashlib.sha256(os.path.realpath(h.ORCHESTRATOR_HOME).encode("utf-8", "surrogateescape")).hexdigest()[:24]
    return results.PrCache(Path(base) / "nogging" / "console-pr" / key, now=now_fn, host=host)


def console_gh_pr_view(h, number, timeout):
    """`gh pr view <n> --json url,state,isDraft,statusCheckRollup`'s document; raises on any failure."""
    if not h.tool_on_path("gh"):
        raise RuntimeError("gh is not installed")
    done = subprocess.run(["gh", "pr", "view", str(int(number)), "--json", "url,state,isDraft,statusCheckRollup"],
                          cwd=h.ORCHESTRATOR_HOME, capture_output=True, encoding="utf-8", errors="replace",
                          timeout=timeout, stdin=subprocess.DEVNULL,
                          env={**os.environ, "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"})
    if done.returncode:
        raise RuntimeError("gh pr view failed")
    return json.loads(done.stdout[:1 << 20] or "null")


def console_ticket_results(h, now_fn):
    """The `results` reader of `nogg api ticket` (TASK-TKT-006): the evidence store, one
    `gh pr view --json` per PR with a 10 s timeout, and a 120 s cache in `nogg`'s own cache
    directory. A missing or failing `gh` is `unknown`, never an error."""
    import console_api_evidence as results
    gh = partial(console_gh_pr_view, h)
    host = results.pr_host(os.environ.get("GH_HOST"))
    cache = console_pr_cache(h, results, now_fn, host)
    def criteria(change, revision):
        if not isinstance(change, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,119}", change) \
                or not isinstance(revision, str) or not h._spec_ids().COMMIT_RANGE.fullmatch(revision):
            return None
        criterion_deadline = time.monotonic() + 5
        def criterion_git(*args):
            left = criterion_deadline - time.monotonic()
            if left <= 0:
                return None
            try:
                done = subprocess.run(["git", "-C", str(h.ORCHESTRATOR_HOME), *args],
                                      env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
                                      encoding="utf-8", errors="replace", capture_output=True,
                                      timeout=left, stdin=subprocess.DEVNULL)
                return done.stdout if done.returncode == 0 else None
            except (OSError, subprocess.TimeoutExpired):
                return None
        prefix = f"openspec/changes/{change}/specs/"
        names = criterion_git("ls-tree", "-r", "--name-only", revision, "--", prefix)
        if names is None or len(names.encode("utf-8", "replace")) > 128 * 1024:
            return None
        paths = [name for name in names.splitlines() if name.endswith("/spec.md")]
        if len(paths) > results.CRITERION_FILES:
            return None
        files, total = [], 0
        for path in paths:
            if not results.CRITERION_PATH.fullmatch(path):
                continue
            size_text = criterion_git("cat-file", "-s", f"{revision}:{path}")
            if size_text is None or not size_text.strip().isdigit():
                return None
            size = int(size_text.strip())
            total += size
            if size > results.CRITERION_FILE_BYTES or total > results.CRITERION_TOTAL_BYTES:
                return None
            text = criterion_git("show", f"{revision}:{path}")
            if text is None:
                return None
            files.append({"path": path, "text": text})
        return results.criterion_snapshot(files)
    def build(beads, clean):
        return results.results_data(beads, results.ResultSources(
            evidence_root=h.console_evidence_root(), gh=gh, clean=clean, cache=cache, host=host,
            checks=console_ticket_checks(h), criteria=criteria, now=now_fn))
    return build


CONSOLE_CHECKS_BUDGET = 6   # seconds for every Bead's worktree state of one ticket read


def console_ticket_checks(h):
    """The `checks` of each result entry (agent-work-context Decision 7): `nogg bead checks`'s view
    from the ticket's own Beads records, its verdict and the PR entry already read. The run and
    session records and the acceptance report are read once; the token store is not read, and
    every worktree state shares one deadline, so the ticket stays inside the Console's limit."""
    try:
        module = h.bead_checks_module()
    except ImportError:
        return None
    deadline = time.monotonic() + CONSOLE_CHECKS_BUDGET
    shared = {}
    def facts():
        if not shared:
            try:
                shared["runs"] = h.testing_modules()[1].read_records(h.TEST_STATE)
            except (OSError, ValueError):
                shared["runs"] = []
            shared["sessions"] = [(str(path), rec) for path, rec in h.session_records(h.orchestrator_sessions_dir())]
        return shared
    acceptance = {}
    def checks(item, pr):
        known = item.get("decision") or {}
        change = known.get("change")
        if change not in acceptance:
            acceptance[change] = h.bead_checks_acceptance(change)
        report, signed = acceptance[change]
        decision = module.Decision(change=change, ticket=known.get("ticket"), verdict=known.get("verdict"),
                                   verdict_at=known.get("at"), report=report, signed=signed)
        return h.bead_checks_view(item["bead_id"], item.get("record"), facts()["runs"], facts()["sessions"], pr=pr,
                                decision=decision, tokens=(None, "not read for the ticket page"), deadline=deadline)
    return checks


def console_automation_signing(h, create):
    """The automation signing key and high-water mark from nogg's state directory (security review of #714).
    A read never creates the key; the first write does. The key never leaves nogg's own process."""
    import automation_key as keys
    folder = h.ORCHESTRATOR_HOME / h.AUTOMATION_STATE
    return {"key": keys.load_key(folder, create=create), "high_water": keys.read_high_water(folder)}


def console_automation_inputs(h, api, signals, now_fn):
    """The usage and setup facts an enabled automation policy checks (TASK-NCW-027), all read only and
    local: the loops as `nogg api loops` lists them, today's metered tokens (None when the store is
    absent or the total partial) and each harness's quota windows from `nogg api usage`. Never a probe."""
    try:
        loops = h.console_loops_data(api, signals).get("loops") or []
    except Exception:
        loops = []
    usage = h.console_usage_data(now_fn)
    tokens = usage.get("tokens") or {}
    total = ((tokens.get("today") or {}).get("total") or {}) if tokens.get("state") == "ok" else {}
    today = total.get("total_tokens") if total and not total.get("partial") else None
    quota = {entry.get("harness"): entry for entry in (usage.get("quota") or {}).get("harnesses") or []
             if isinstance(entry, dict)}
    return {"loops": loops, "tokens_today": today, "quota": quota}


def console_session_classifier(h):
    """The one session classifier of the ticket, attention and health reads: one backend query
    per answer, not one per record, as `nogg api sessions` does; a failing query or record falls
    back to the stored state, so one bad record never fails the read."""
    live_names = []
    def classify_api(rec):
        try:
            if not live_names:
                live_names.append(h.tmux_sessions())
            return h.classify_session_detail(rec, live_names[0])
        except Exception:
            return {"state": rec.get("state", "unknown"), "source": "record"}
    return classify_api


def console_ticket_plan_commit(h, change):
    """The latest local `develop` commit that touched `openspec/changes/<change>`, or None."""
    import console_api_tickets as tickets
    if not isinstance(change, str) or not tickets.CHANGE_NAME.fullmatch(change):
        return None
    env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}
    try:
        present = subprocess.run(["git", "-C", str(h.ORCHESTRATOR_HOME), "cat-file", "-t",
                                  f"develop:openspec/changes/{change}/tasks.md"], env=env, capture_output=True,
                                 timeout=30, stdin=subprocess.DEVNULL)
        if present.returncode:
            return None
        done = subprocess.run(["git", "-C", str(h.ORCHESTRATOR_HOME), "log", "-1", "--format=%H", "develop", "--",
                               f"openspec/changes/{change}"], env=env, encoding="utf-8", errors="replace",
                              capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return None
    sha = (done.stdout or "").strip()
    return sha if done.returncode == 0 and h._spec_ids().COMMIT_RANGE.fullmatch(sha) else None


def console_ticket_sources(h, api, records, signals, now_fn):
    """`nogg api tickets|ticket|roadmap` (TASK-TKT-001): this checkout's readers for the read-only
    ticket module. Beads are read only through `bd --readonly --sandbox` with Dolt auto-start off
    (a failing call is `beads_unavailable`, never a started server); OpenSpec and `develop` are read
    from the canonical checkout; nothing here writes."""
    import console_api_tickets as tickets
    import planner_integration as integration
    home = h.ORCHESTRATOR_HOME
    env = {**os.environ, "BEADS_DOLT_AUTO_START": "0", "GIT_OPTIONAL_LOCKS": "0", "DOLT_DISABLE_EVENT_FLUSH": "1"}
    def bd_json(*args):
        command = h.CFG["beads_command"]
        command = shlex.split(command) if isinstance(command, str) else list(command)
        argv = [*command, "--readonly", "--sandbox", *args]
        try:
            done = subprocess.run(argv, cwd=home, env=env, encoding="utf-8", errors="replace",
                                  capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
            if done.returncode:
                raise tickets.BeadsUnavailable("bd failed")
            return json.loads(done.stdout or "null")
        except (OSError, subprocess.TimeoutExpired, ValueError) as exc:
            raise tickets.BeadsUnavailable("bd did not answer") from exc
    def git_text(*args):
        done = subprocess.run(["git", "-C", str(home), *args], env=env, encoding="utf-8", errors="replace",
                              capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        return done.stdout if done.returncode == 0 else None
    changes_dir = home / "openspec/changes"
    def read(path):
        try:
            return path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return ""
    def changes():
        try:
            return [{"name": path.name, "proposal": read(path / "proposal.md"), "tasks": read(path / "tasks.md")}
                    for path in sorted(changes_dir.iterdir()) if path.is_dir() and path.name != "archive"]
        except OSError:
            return []
    def archived():
        folder = changes_dir / "archive"
        try:
            return sorted(path.name for path in folder.iterdir() if path.is_dir())
        except OSError:
            return []
    def planned_at(name):
        out = git_text("log", "-1", "--format=%cI", "--", f"openspec/changes/{name}")
        return out.strip() or None if out is not None else None
    def on_develop(name):
        return git_text("cat-file", "-t", f"develop:openspec/changes/{name}/tasks.md") is not None
    def planned_times():
        # One history pass for every change (architecture-improvements-2 Decision 5), with the
        # answer `planned_at` gives per change.
        import change_history
        out = git_text(*change_history.ARGS)
        if out is None:
            raise RuntimeError("git log failed")
        return change_history.planned_times(out, [item["name"] for item in changes()])
    def planning_lock():
        try:
            path = Path(h.canonical_repository_state(h.ROOT)["locks_dir"]) / "planning.lock"
            record = json.loads(path.read_text())
            ttl = float(h.CFG.get("planning_lock_ttl_seconds", 7200))
            created = dt.datetime.fromisoformat(str(record["created_at"]).replace("Z", "+00:00"))
            age = (now_fn() - created).total_seconds()
            held = isinstance(record, dict) and 0 <= age < ttl and h.planning_lock_live(record)
            return {"held": bool(held), "session": record.get("session_name") if held else None}
        except (OSError, ValueError, KeyError, TypeError, RuntimeError):
            return {"held": False, "session": None}
    classify_api = console_session_classifier(h)
    def signal_api(rec):
        try:
            return signals.current_signal(signals.read_events(h.session_events_path(rec["name"])))
        except Exception:
            return None
    # The secret values are read once per answer; the environment does not change within it.
    secrets = h.secret_values()
    def redact_once(text):
        for value in secrets:
            text = text.replace(value, "***REDACTED***")
        return h.redact_assignments(text, "***REDACTED***")
    console = h.CFG.get("console")
    import console_ticket_compare as compare
    # One comparer per answer: each pair of change trees is read once (Decision 2 of
    # workspace-delivery-trust), with bounded files, bytes and time.
    comparer = compare.Comparer(compare.GitTrees(str(home), env=env))
    return tickets.Sources(
        beads=lambda: bd_json("list", "--status", "all", "--limit", "0", "--json"),
        ready=lambda: bd_json("ready", "--limit", "0", "--json"),
        records=records if callable(records) else (lambda: records), classify=classify_api, latest_signal=signal_api,
        planning_lock=planning_lock, console_config=lambda: console if isinstance(console, dict) else {},
        changes=changes, planned_at=planned_at, planned_times=planned_times, on_develop=on_develop, archived=archived,
        redact=redact_once, scrub_secrets=signals.scrub_secrets, now=now_fn, session_entry=api.session_entry,
        plan_commit=partial(console_ticket_plan_commit, h), plan_compare=comparer.compare,
        worker_base=lambda change, commit: integration.release_evidence(home, change, commit),
        ticket_comments=lambda identifier: bd_json("comments", identifier, "--json"),
        results=console_ticket_results(h, now_fn),
        automation_inputs=lambda: console_automation_inputs(h, api, signals, now_fn),
        automation_key=lambda: console_automation_signing(h, create=False))
