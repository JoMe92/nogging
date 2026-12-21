"""Console read sources, with checkout and tool lookups supplied by scripts/nogg."""
import hashlib
import json
import os
import re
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
