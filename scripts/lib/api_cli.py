"""The `nogg api` verbs (moved out of scripts/nogg by TASK-AIH-003, change
architecture-improvements-15 Decision 4): the verb dispatcher and the reads only it reaches —
sessions, output, routing, capabilities, questions, interventions, attention, delivery,
insights, work record, health, discoveries, graph, release, plan, diff and ticket. Only
`nogg api` loads this module, so no other command compiles it.

`nogg`'s helpers arrive through the host `h`, set by scripts/nogg when it loads this module:
the host looks every name up in `nogg` when it is used, as in the other command modules, so the
configuration, `ORCHESTRATOR_HOME` and a test's replacement are never copied at import. What
another command also uses (the caller facts, evidence, roadmap, ticket and planner set-up, the
version data, the session classifier) stays in scripts/nogg; scripts/nogg keeps
`console_api_command` as a thin delegate.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
from pathlib import Path

# The scripts/nogg host; scripts/nogg sets it before calling a verb.
h = None


def console_unmanaged_agents(managed_names):
    """Read agents from this checkout's dedicated herdr workspace only."""
    substrate = h.session_backend("herdr")
    ref = {"herdr_session": h.scfg("session_herdr_session", "nogging")}
    workspaces = substrate._json("workspace", "list", ref=ref).get("workspaces", [])
    panes = substrate._panes(ref)
    return h.console_api_modules().unmanaged_from_workspace(workspaces, panes, h.repo_slug(), managed_names)

def console_last_output(rec):
    """The one-line last output of a running session for its Agents card: the end of its log
    (a bounded read, never a pane capture), as `console_api_detail.last_output_line` cleans it."""
    signals = h.signals_module()
    import console_api_detail as detail
    path = str(h.canonical_sessions_dir() / f"{rec['name']}.log")
    text, cut = detail.read_log(path, 0, 8192)
    return detail.last_output_line(text, cut, h.redact, signals.scrub_secrets)

def console_api_watch(api, classify, latest_signal, scrub_secrets, now_fn, rebuild_started=lambda: None):
    """`nogg api watch` (TASK-CON-004): wire this checkout's readers into the
    read-only watcher. herdr is reached only through an existing server whose
    socket matches its receipt; the receipt is read, never rewritten."""
    import console_api_watch as watch
    store = h.canonical_sessions_dir()
    try:
        substrate = h.session_backend("herdr")
    except Exception:
        substrate = None
    def herdr_target(records):
        if substrate is None:
            return None
        try:
            receipt = json.loads((substrate.state / "server.json").read_text()).get("socket")
        except (OSError, ValueError, AttributeError):
            return None
        if not isinstance(receipt, dict):
            return None
        named = [rec.get("backend_ref", {}).get("socket_path") for rec in records
                 if rec.get("backend") == "herdr" and isinstance(rec.get("backend_ref"), dict)
                 and rec["backend_ref"].get("herdr_session", substrate.session) == substrate.session]
        named = [path for path in named if isinstance(path, str)]
        try:
            path = named[-1] if named else substrate._reported_socket()
        except Exception:
            return None
        return path, receipt
    def known_panes(records):
        panes = set(watch.record_panes(records, getattr(substrate, "session", None)))
        if substrate is not None:
            try:
                ref = {"herdr_session": substrate.session}
                ours = {w.get("workspace_id") for w in substrate._json("workspace", "list", ref=ref).get("workspaces", [])
                        if isinstance(w, dict) and w.get("label") == h.repo_slug()}
                panes |= {p["pane_id"] for p in substrate._panes(ref)
                          if isinstance(p, dict) and p.get("workspace_id") in ours and isinstance(p.get("pane_id"), str)}
            except Exception:
                pass
        return sorted(panes)
    sources = watch.Sources(
        records=lambda: [rec for _, rec in h.session_records(store)],
        classify=classify, latest_signal=latest_signal, unmanaged=console_unmanaged_agents,
        fingerprint=lambda records: watch.stat_fingerprint(store, h.session_events_path, records),
        herdr_target=herdr_target, known_panes=known_panes,
        redact=h.redact, scrub_secrets=scrub_secrets, now=now_fn, last_output=console_last_output,
        rebuild_started=rebuild_started)
    return watch.run(api, sources)

def console_api_detail(api, verb, name, records, signals, now_fn, lines=None):
    """`nogg api session` and `nogg api output` (TASK-CON-006): wire this checkout's
    records, classifier, event files and backends into the read-only detail module.
    Records are found by name in the store, so a name never becomes a path."""
    import console_api_detail as detail
    def classify_api(rec):
        try:
            return h.classify_session_detail(rec)
        except Exception:
            return {"state": rec.get("state", "unknown"), "source": "record"}
    def events_of(rec):
        return signals.read_events(h.session_events_path(rec["name"]))
    def signal_api(rec):
        try:
            return signals.current_signal(events_of(rec))
        except Exception:
            return None
    if verb == "session":
        return detail.session_data(records, name, entry=api.session_entry, classify=classify_api,
                                   latest_signal=signal_api, read_events=events_of,
                                   state_of=signals.event_state, redact=h.redact,
                                   scrub_secrets=signals.scrub_secrets, decides=api.signal_decides)
    def live_text(rec):
        if rec.get("name") not in h.tmux_sessions():
            return None
        substrate, ref = h.backend_for_record(rec)
        return substrate.capture(ref)
    def log_text(rec):
        path = str(h.canonical_sessions_dir() / f"{rec['name']}.log")
        return detail.read_log(path, int(h.scfg("session_log_rotation_depth", 3)))
    return detail.output_for(records, name, lines, live_text=live_text, log_text=log_text,
                             redact=h.redact, scrub_secrets=signals.scrub_secrets)

def console_routing_data(api, records, signals):
    """`nogg api routing` (TASK-CON-007): the routing file through the existing loader, the
    configured defaults, the model table with project overrides, and the running sessions'
    recorded choices. A missing or invalid file or table is data, never a failure."""
    import console_api_routing as routing_view
    location = h.agent_routing_path()
    errors, loaded = [], None
    try:
        loaded, errors = h.load_agent_routing()
    except Exception as exc:
        errors = [f"{location}: {exc}"]
    try:
        main = Path(h.canonical_repository_state(h.ROOT)["main_checkout"])
        display = str(location.relative_to(main))
    except (ValueError, KeyError, OSError, RuntimeError):
        display = location.name
    entries = None
    try:
        table = h.load_model_selection()
        overrides = h.CFG.get("tier_overrides", {})
        if not h.tier_overrides_errors(overrides) and not h.tier_override_order_errors(table, overrides):
            entries = [h.model_selection_entry(table, agent, tier, overrides)
                       for agent in h.model_selection_agents(table) for tier in h.MODEL_SELECTION_TIERS]
    except RuntimeError:
        entries = None
    try:
        default_harness = h.resolve_agent(None)
    except RuntimeError:
        default_harness = str(h.scfg("session_agent", "claude"))
    # The open settings requests (TASK-CSP-003), read-only with Dolt auto-start off; a failed read
    # is None, never an empty list.
    try:
        settings_beads = h._ticket_bd_json("list", "--label", routing_view.SETTINGS_LABEL, "--status", "all",
                                         "--limit", "0")
    except Exception:
        settings_beads = None
    return routing_view.routing_data(
        routing=loaded, errors=errors, exists=location.exists(), display_path=display,
        location=str(location), default_harness=default_harness,
        default_backend=str(h.CFG.get("session_backend", "tmux")), model_entries=entries,
        records=records, redact=h.redact, scrub_secrets=signals.scrub_secrets, settings_beads=settings_beads)

def console_capabilities_data(signals):
    """`nogg api capabilities` (TASK-PPR-001): the version-2 capability answer of every agent
    under the configured default profile, from the derivation `session capabilities` prints."""
    import console_api_capabilities as capabilities
    try:
        default_agent = h.resolve_agent(None)
    except RuntimeError:
        default_agent = "claude"
    return capabilities.capabilities_data(lambda agent: h.capability_answer(agent, None), default_agent=default_agent,
                                          redact=h.redact, scrub_secrets=signals.scrub_secrets, root=str(h.ROOT))

def console_latest_receipt(directory, view):
    """The newest receipt of this launch of the session, whatever question it answered. Its issue
    keys share the launch's prefix, so only its own files are read; one that cannot be read safely
    is left out, never shown as another session's state."""
    import console_decision as cd
    import console_receipts as store
    if not directory.is_dir() or directory.is_symlink():
        return None
    prefix = cd.launch_key(view["session"], view["instance"])
    newest, newest_at = None, None
    for path in directory.iterdir():
        if not path.name.startswith(prefix) or path.suffix != ".json":
            continue
        issue = path.name[:-len(".json")]
        if not store.ISSUE.fullmatch(issue):
            continue
        try:
            doc = store.read(directory, issue)
        except store.StoreError:
            continue
        try:
            attempted_at = h.parse_iso(doc.get("attempted_at"))
        except (AttributeError, TypeError, ValueError):
            continue
        if attempted_at.tzinfo is None:
            continue
        if (doc.get("session") == view["session"] and doc.get("instance") == view["instance"]
                and (newest_at is None or attempted_at > newest_at)):
            newest, newest_at = doc, attempted_at
    return newest

def console_question_data(api, name, signals):
    """`nogg api question <session>` (console-product-workspace §7): the session's current question,
    whether a reviewed answer can reach it, and the receipt of its last answer. Read-only."""
    import console_decision as cd
    found = h.console_question(api, name, signals)
    if found is None:
        return None
    _rec, events, view = found
    receipt = console_latest_receipt(h.ORCHESTRATOR_HOME / h.CONSOLE_RESPONSES, view)
    shown = cd.shown_receipt(receipt, view, events, receipt.get("observation") if receipt else None)
    return {**view, "receipt": shown, "limits": {"answer_bytes": cd.ANSWER_BYTES, "options": cd.OPTION_LIMIT},
            "discussion": {"href": "#/planner", "label": "Discuss this in a new private draft"}}

def console_intervention_data(api, name, records, signals):
    """The preview facts for a bounded intervention; it exposes no worktree path or owner value."""
    return h.console_intervention_snapshot(api, name, records, signals)[1]

def console_attention_data(api, records, signals, now_fn):
    """`nogg api attention` (TASK-CKP-001): what waits for the Product Owner. The ticket readers
    are reused; the acceptance reports and local `develop` against `origin/develop` are read from
    the canonical checkout, from local files and refs only (no fetch, no network)."""
    import console_api_attention as attention
    # The ticket readers' classifier, h.console_session_classifier, is the health read's too.
    base = h.console_ticket_sources(api, records, signals, now_fn)
    home = h.ORCHESTRATOR_HOME
    def acceptance():
        folder = home / "docs/acceptance"
        reports = []
        for path in sorted(folder.glob("*.md")):
            try:
                reports.append({"file": path.name, "text": path.read_text(encoding="utf-8", errors="replace")[:1 << 20]})
            except OSError:
                continue
        return reports
    import console_api_delivery as delivery
    import console_api_evidence as results
    cache = h.console_pr_cache(results, now_fn, results.pr_host(os.environ.get("GH_HOST")))
    return attention.attention_data(attention.AttentionSources(
        tickets=base, acceptance=acceptance, sync=console_develop_sync, now=now_fn,
        ci=lambda: delivery.cached_open_pulls(cache, now_fn, results.pr_host(os.environ.get("GH_HOST")))))

def console_develop_sync():
    """Local `develop` against `origin/develop`, from local refs only (no fetch, no network)."""
    done = subprocess.run(["git", "-C", str(h.ORCHESTRATOR_HOME), "rev-list", "--left-right", "--count",
                           "develop...origin/develop"],
                          env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"}, encoding="utf-8", errors="replace",
                          capture_output=True, timeout=8, stdin=subprocess.DEVNULL)
    if done.returncode:
        raise RuntimeError("develop or origin/develop is not a local ref")
    ahead, behind = done.stdout.split()
    return {"ahead": int(ahead), "behind": int(behind)}

def console_delivery_data(api, now_fn):
    """`nogg api delivery` (TASK-CKP-004): the open and the recently merged pull requests against
    `develop`, the latest run on `develop`, the 7-day test trend and `develop`'s sync. The only
    network is `gh`, behind a 60 s private cache; a missing `gh` makes its sections unavailable."""
    import console_api_delivery as delivery
    return delivery.delivery_data(console_delivery_sources(api, now_fn))

def console_insights_data(api, now_fn):
    """`nogg api insights`: Work, usage history and activity from local read-only sources."""
    import console_api_insights as insights
    import console_api_insights_sources as readers
    import session_signals as signals
    dashboard_model = h._lib_import("dashboard_model")
    home = h.ORCHESTRATOR_HOME
    cache_home = insights.cache_home(os.environ.get("XDG_CACHE_HOME"), Path.home())
    source = insights.InsightsSources(
        beads=lambda: insights.read_beads(h.CFG["beads_command"], home),
        root_commit_at=lambda: insights.root_commit_reader(home, cache_home / "nogging"),
        clean=lambda text: api.clean(text, h.redact, signals.scrub_secrets),
        sessions=lambda: [item for item in map(dashboard_model.allow_session,
                                               (rec for _, rec in h.session_records(h.orchestrator_sessions_dir()))) if item],
        tests=lambda: [item for item in map(dashboard_model.allow_test_record,
                                            h.testing_modules()[1].read_records(h.TEST_STATE)) if item],
        commits=lambda: readers.read_git(home, cache_home / "nogging",
                                         lambda text: api.clean(text, h.redact, signals.scrub_secrets)),
        tokens=lambda: readers.read_tokens(h.collect_store, h.usage_report_module, cache_home / "nogging",
                                           now=now_fn),
        now=now_fn)
    return insights.insights_data(source)

def console_work_record_command(api, signals, name, now_fn):
    """`nogg api work-record <id>` (TASK-CDB-003): one Bead's commits, sessions on this host,
    known tokens and test time. A malformed id is `unknown_ticket` before any process starts."""
    import console_api_work_record as wr
    try:
        bead_id = wr.check_id(name)
    except wr.UnknownTicket:
        print(json.dumps(api.envelope(error={"code": "unknown_ticket", "message": "no ticket has that id"},
                                      now=now_fn), ensure_ascii=False))
        return 1
    import console_api_insights_sources as readers
    dashboard_cache = h._lib_import("dashboard_cache")
    home = h.ORCHESTRATOR_HOME
    cache_home = Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache")) / "nogging"
    clean = lambda text: api.clean(text, h.redact, signals.scrub_secrets)
    data = wr.work_record_data(bead_id, wr.WorkRecordSources(
        commits=lambda: wr.commits_from_insights(lambda: readers.read_git(home, cache_home, clean), dashboard_cache, bead_id),
        sessions=lambda: [rec for _, rec in h.session_records(h.orchestrator_sessions_dir())],
        tokens=lambda: wr.tokens_from_insights(
            lambda: readers.read_tokens(h.collect_store, h.usage_report_module, cache_home, now=now_fn), bead_id),
        tests=lambda: h.testing_modules()[1].read_records(h.TEST_STATE),
        clean=clean, now=now_fn))
    print(json.dumps(api.envelope(data, now=now_fn), ensure_ascii=False))
    return 0

def console_delivery_sources(api, now_fn):
    """The readers of the delivery document, shared by `nogg api delivery` and `nogg api release`."""
    import console_api_delivery as delivery
    import console_api_evidence as results
    import session_signals as signals
    def gh(argv, timeout):
        if not h.tool_on_path("gh"):
            raise RuntimeError("gh is not installed")
        done = subprocess.run(["gh", *argv], cwd=h.ORCHESTRATOR_HOME, capture_output=True, encoding="utf-8",
                              errors="replace", timeout=timeout, stdin=subprocess.DEVNULL,
                              env={**os.environ, "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1", "NO_COLOR": "1"})
        if done.returncode:
            raise RuntimeError("gh failed")
        return json.loads(done.stdout[:4 << 20] or "null")
    def test_records():
        _, runs, _ = h.testing_modules()
        report = h.testing_report_module()
        now = now_fn()
        found = report.runs_between(runs.read_records(h.TEST_STATE), now - dt.timedelta(days=delivery.TREND_DAYS + 1),
                                    now + dt.timedelta(seconds=1))
        return [{key: record.get(key) for key in ("stage", "status", "at", "wait_seconds")} for record in found]
    host = results.pr_host(os.environ.get("GH_HOST"))
    return delivery.DeliverySources(
        gh_pulls=lambda timeout: gh(["pr", "list", "--base", "develop", "--state", "all", "--limit", "60", "--json",
                                     "number,title,headRefName,baseRefName,isDraft,state,url,updatedAt,mergedAt,statusCheckRollup"],
                                    timeout),
        gh_runs=lambda timeout: gh(["run", "list", "--branch", "develop", "--limit", "10", "--json",
                                    "status,conclusion,createdAt,headSha"], timeout),
        tests=test_records, sync=console_develop_sync,
        clean=lambda text: api.clean(text, h.redact, signals.scrub_secrets, limit=delivery.TITLE_LIMIT),
        cache=h.console_pr_cache(results, now_fn, host), host=host, now=now_fn)

def console_fetch_head_time():
    """When the canonical checkout last fetched: the time `FETCH_HEAD` was written, in epoch
    seconds, or None when it never fetched. A local read; it never fetches."""
    done = subprocess.run(["git", "-C", str(h.ORCHESTRATOR_HOME), "rev-parse", "--git-path", "FETCH_HEAD"],
                          env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"}, encoding="utf-8", errors="replace",
                          capture_output=True, timeout=5, stdin=subprocess.DEVNULL)
    if done.returncode:
        raise RuntimeError("git could not name FETCH_HEAD")
    path = Path(done.stdout.strip())
    try:
        return (path if path.is_absolute() else h.ORCHESTRATOR_HOME / path).stat().st_mtime
    except FileNotFoundError:
        return None

def console_health_data(api, records, signals, now_fn):
    """`nogg api health` (TASK-CKP-002): the host, the test slots and the nightly run, the loops,
    the global pause, the sessions per group and state, and `develop`'s sync. Every source is
    local and read through the reader its own command uses (`nogg test`, `nogg loop list --json`,
    `nogg pause --status --json`, `nogg api sessions`); nothing is written, fetched or probed."""
    import console_api_health as health
    stages, _runs, slots = h.testing_modules()
    h.pause_module()
    moment = now_fn()
    paused = []
    def pause():
        if not paused:
            paused.append(health.read_pause(h.pause_path(), moment))
        return paused[0]
    def heavy_slots():
        count = h.testing_settings()["max_parallel_heavy"]
        return health.read_slots(slots, slots.slot_root(), count)
    # As `nogg api sessions` classifies, so the counts equal the Agents page's.
    classify_api = h.console_session_classifier()
    def signal_api(rec):
        try:
            return signals.current_signal(signals.read_events(h.session_events_path(rec["name"])))
        except Exception:
            return None
    return health.health_data(health.HealthSources(
        load=os.getloadavg, cores=os.cpu_count, memory=health.read_memory, slots=heavy_slots,
        nightly=lambda: health.read_nightly(h.TEST_STATE),
        loops=lambda: health.loop_entries(h.ORCHESTRATOR_HOME, h.ORCHESTRATOR_HOME / h.scfg("loops_file", ".nogging/loops.json"),
                                          pause()[1]),
        pause=lambda: pause()[0],
        sessions=lambda: api.sessions_data(records, classify_api, signal_api, lambda _names: [], h.redact,
                                           signals.scrub_secrets, now_fn),
        sync=console_develop_sync, fetched=console_fetch_head_time,
        clean=lambda text, limit: api.clean(text, h.redact, signals.scrub_secrets, limit=limit), now=lambda: moment))

def console_discoveries_data(api, records, signals, now_fn):
    """`nogg api discoveries` (TASK-CKP-005): the discoveries `nogg discoveries` counts as pending,
    read-only. Beads come through the read-only ticket reader and the acknowledgement ledgers are
    only read (`nogg discoveries` itself merges them, which writes); a malformed ledger makes the
    section unavailable rather than showing a wrong count."""
    import console_api_discoveries as discoveries
    base = h.console_ticket_sources(api, records, signals, now_fn)
    def pending_beads():
        listed = base.beads()
        return listed.get("issues", listed) if isinstance(listed, dict) else listed
    def acknowledged():
        known = {}
        for path in dict.fromkeys([h.acknowledgement_ledger(), h.STATE / "acknowledged-discoveries.json"]):
            data, _raw = h.read_acknowledgements(path)
            known.update(data)
        return set(known)
    return discoveries.discoveries_data(discoveries.DiscoverySources(
        beads=pending_beads, acknowledged=acknowledged, redact=h.redact,
        scrub_secrets=signals.scrub_secrets, now=now_fn))

def console_graph_data(api, records, signals, now_fn):
    """`nogg api graph` (TASK-CFG-004): the whole Beads graph and its layout from one read-only
    Beads read through the ticket reader (`bd --readonly --sandbox`, Dolt auto-start off); nothing
    here writes."""
    import console_api_graph as graph
    base = h.console_ticket_sources(api, records, signals, now_fn)
    def beads():
        listed = base.beads()
        return listed.get("issues", listed) if isinstance(listed, dict) else listed
    return graph.graph_data(graph.GraphSources(beads=beads, redact=h.redact, scrub_secrets=signals.scrub_secrets))

def console_release_data(api, records, signals, now_fn):
    """`nogg api release` (TASK-CKP-007): the facts of a release checklist and no verdict. The tag and
    its commits come from local refs, the changelog and the acceptance reports from the canonical
    checkout's files, the archive rule is `nogg doctor`'s over read-only Beads, and `develop_ci` and
    `sync` are the delivery verb's (one cached `gh` call). No fetch, no probe, nothing written but
    the delivery cache."""
    import console_api_release as release
    base = h.console_ticket_sources(api, records, signals, now_fn)
    home = h.ORCHESTRATOR_HOME
    def git_lines(*args):
        done = subprocess.run(["git", "-C", str(home), *args], env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
                              encoding="utf-8", errors="replace", capture_output=True, timeout=8, stdin=subprocess.DEVNULL)
        if done.returncode:
            raise RuntimeError("git could not answer")
        return done.stdout.splitlines()
    def tag():
        # The newest version tag by version, a release candidate before its final release. Tags sit on
        # the release branch, so "since" is what `develop` has that the tag's history does not.
        names = git_lines("-c", "versionsort.suffix=-", "tag", "--list", "v[0-9]*", "--sort=-v:refname")
        if not names:
            return {"tag": None, "date": None, "subjects": []}
        name = names[0].strip()
        date = (git_lines("for-each-ref", "--format=%(creatordate:iso-strict)", f"refs/tags/{name}") or [None])[0]
        return {"tag": name, "date": date,
                "subjects": git_lines("log", "--no-merges", "--format=%s", f"refs/tags/{name}..develop")}
    def changelog():
        return (home / "CHANGELOG.md").read_text(encoding="utf-8", errors="replace")[:1 << 20]
    def archive():
        tasks, _duplicates = h.task_map(h.ROOT, include_archived=True)
        listed = base.beads()
        issues = listed.get("issues", listed) if isinstance(listed, dict) else listed
        return h.archive_ready_changes(tasks, issues)
    def acceptance():
        reports = []
        for path in sorted((home / "docs/acceptance").glob("*.md")):
            try:
                reports.append({"file": path.name, "text": path.read_text(encoding="utf-8", errors="replace")[:1 << 20]})
            except OSError:
                continue
        return reports
    gate = console_delivery_sources(api, now_fn)
    return release.release_data(release.ReleaseSources(
        delivery=gate, tag=tag, changelog=changelog, archive=archive,
        changes=lambda: [item["name"] for item in base.changes()], acceptance=acceptance,
        clean=lambda text: api.clean(text, h.redact, signals.scrub_secrets, limit=release.LINE_LIMIT)))

def console_plan_data(api, change, signals):
    """`nogg api plan <change>` (TASK-CAX-004): the change's proposal, design, tasks and spec deltas
    from the Git objects of local `develop` in the canonical checkout, never a working tree. Git runs
    read-only with a timeout and without optional locks; nothing is fetched or written."""
    import console_api_plan as plan
    home = h.ORCHESTRATOR_HOME
    env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}
    def git(*args, limit=1 << 20, whole=False):
        # A pipe read that stops past the bound and ends Git (TASK-AIL-006): a huge file never
        # passes through memory whole.
        out, cut = plan.read_bounded(["git", "-C", str(home), *args], env, limit, 8)
        if whole and cut:
            raise RuntimeError("the change's file list is too long")
        return out[:limit]
    def commit():
        return git("rev-parse", "--verify", "--quiet", "refs/heads/develop^{commit}").decode().strip()
    def names(rev, prefix):
        out = git("ls-tree", "-r", "-z", "--name-only", rev, "--", prefix + "/", limit=4 << 20, whole=True)
        return [item for item in out.decode("utf-8", errors="replace").split("\0") if item]
    def blob(rev, path, limit):
        return git("cat-file", "blob", f"{rev}:{path}", limit=limit)
    return plan.plan_data(change, plan.PlanSources(commit=commit, names=names, blob=blob,
                                                   redact=h.redact, scrub_secrets=signals.scrub_secrets))

def console_diff_data(api, bead, signals):
    """`nogg api diff <bead>` (TASK-CAX-005): the changed files of the Bead's work, read in the
    canonical checkout from its worktree record's branch or its token commits on local `develop`.
    Git runs read-only with a timeout and without optional locks; nothing is fetched or written."""
    import console_api_diff as diff
    import console_api_plan as plan
    home = h.ORCHESTRATOR_HOME
    # The C locale keeps Git's warnings untranslated, so LIMIT_WARNING can match them.
    env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C", "LANGUAGE": "C"}
    def git(args, limit):
        # The plan read's bounded reader (TASK-AID-002): Git is ended past the bound, and a
        # bounded part of its standard error is kept for the rename-limit warning.
        out, _cut, err = plan.read_bounded(["git", "-C", str(home), "--literal-pathspecs", *args],
                                           env, limit, 8, error_limit=64 << 10)
        if diff.LIMIT_WARNING.search(err):
            raise diff.RenameLimit(out[:limit])
        return out[:limit]
    def branch(bead_id):
        try:
            allocation = json.loads((home / h.WORKTREE_STATE.relative_to(h.ROOT) / h._bead_worktree_record(bead_id)).read_text())
        except (OSError, ValueError):
            return None
        return allocation.get("branch") if isinstance(allocation, dict) and allocation.get("bead_id") == bead_id else None
    return diff.diff_data(bead, diff.DiffSources(git=git, branch=branch, redact=h.redact,
                                                 scrub_secrets=signals.scrub_secrets))

def console_ticket_data(api, verb, name, records, signals, now_fn):
    import console_api_tickets as tickets
    src = h.console_ticket_sources(api, records, signals, now_fn)
    if verb == "tickets":
        return tickets.tickets_data(src)
    if verb == "ticket":
        import console_api_ticket_detail as detail
        return detail.ticket_data(src, name)
    return tickets.roadmap_data(src)

def chat_records(name, all_records, directory=None):
    """The records a chat read needs (architecture-improvements-17 Decision 2).

    A Claude or Codex record stored as ``<name>.json`` under its own name is read alone; a Pi
    record (whose transcript must not be claimed by another record), a missing file or any
    mismatch falls back to every record, as before."""
    import console_api_chat as chat
    if isinstance(name, str) and chat.SESSION_NAME.fullmatch(name):
        path = (directory if directory is not None else h.canonical_sessions_dir()) / f"{name}.json"
        try:
            rec = json.loads(path.read_text()) if not path.is_symlink() else None
        except (OSError, ValueError):
            rec = None
        if (isinstance(rec, dict) and rec.get("name") == name and ("bead_id" in rec or rec.get("role"))
                and (rec.get("agent") or "claude") in ("claude", "codex")):
            return [rec]
    return all_records()

def _console_api_command(verb, name=None, lines=None, extra=None, cursor=None, before=None, message=None):
    """Read-only console API adapter. The contract module has no CLI imports."""
    os.environ.update(BEADS_DOLT_AUTO_START="0", GIT_OPTIONAL_LOCKS="0", DOLT_DISABLE_EVENT_FLUSH="1")
    api = h.console_api_modules()
    import session_signals as signals
    now_fn = lambda: dt.datetime.now(dt.timezone.utc)
    if verb == "work-record":
        return console_work_record_command(api, signals, name, now_fn)
    # The version read needs no session record (architecture-improvements-3 Decision 3).
    # `graph` and `discoveries` read Beads only: their ticket sources get a reader that is never asked.
    loaded = []
    def all_records():
        if not loaded:
            loaded.append([rec for _, rec in h.session_records(h.canonical_sessions_dir())])
        return loaded[0]
    records = all_records if verb in ("version", "graph", "discoveries", "chat", "chat-unread",
                                      "orchestrator-model") else all_records()
    if verb == "version":
        data = api.version_data(str(h.ORCHESTRATOR_HOME.resolve()),
                                str((h.ORCHESTRATOR_HOME / ".nogging/state/console").resolve()),
                                h.installed_nogging_version(), h.redact, signals.scrub_secrets,
                                notifications=(h.CFG.get("console") or {}).get("notifications")
                                if isinstance(h.CFG.get("console"), dict) else False,
                                notifications_contact=(h.CFG.get("console") or {}).get("notifications_contact")
                                if isinstance(h.CFG.get("console"), dict) else None)
    elif verb == "caller":
        session, refusal, proof_failed = h.console_caller_facts(records)
        data = api.caller_data(session, refusal, h.redact, signals.scrub_secrets,
                               orchestrator_name=h.orchestrator_session_name(), proof_failed=proof_failed)
    elif verb in ("sessions", "watch"):
        live_names = []
        def classify_api(rec):
            try:
                if verb == "sessions":
                    # One backend query per snapshot, not one per record (SPEC-oir9).
                    if not live_names:
                        live_names.append(h.tmux_sessions())
                    return h.classify_session_detail(rec, live_names[0])
                # `watch`: one liveness read per rebuild, dropped when the next
                # rebuild starts (TASK-AIN-001).
                if not live_names:
                    live_names.append(h.tmux_sessions())
                return h.classify_session_detail(rec, live_names[0])
            except Exception:
                return {"state": rec.get("state", "unknown"), "source": "record"}
        def signal_api(rec):
            try:
                return signals.current_signal(signals.read_events(h.session_events_path(rec["name"])))
            except Exception:
                return None
        if verb == "watch":
            return console_api_watch(api, classify_api, signal_api, signals.scrub_secrets, now_fn,
                                     rebuild_started=live_names.clear)
        data = api.sessions_data(records, classify_api, signal_api, console_unmanaged_agents,
                                 h.redact, signals.scrub_secrets, now_fn, last_output=console_last_output)
    elif verb == "routing":
        data = console_routing_data(api, records, signals)
    elif verb == "capabilities":
        data = console_capabilities_data(signals)
    elif verb in ("tickets", "ticket", "roadmap"):
        import console_api_tickets as tickets
        if verb == "ticket" and not name:
            raise ValueError("nogg api ticket requires a ticket id")
        try:
            data = console_ticket_data(api, verb, name, records, signals, now_fn)
        except tickets.UnknownTicket:
            print(json.dumps(api.envelope(error=tickets.error_document("unknown_ticket", "no ticket has that id"),
                                          now=now_fn), ensure_ascii=False))
            return 1
        except tickets.BeadsUnavailable:
            print(json.dumps(api.envelope(error=tickets.error_document("beads_unavailable", "Beads did not answer"),
                                          now=now_fn), ensure_ascii=False))
            return 1
    elif verb == "attention":
        data = console_attention_data(api, records, signals, now_fn)
    elif verb == "delivery":
        data = console_delivery_data(api, now_fn)
    elif verb == "insights":
        data = console_insights_data(api, now_fn)
    elif verb == "discoveries":
        data = console_discoveries_data(api, records, signals, now_fn)
    elif verb == "loops":
        data = h.console_loops_data(api, signals)
    elif verb == "usage":
        data = h.console_usage_data(now_fn)
    elif verb == "chat":
        if not name:
            raise ValueError("nogg api chat requires a recorded session name")
        import console_api_chat as chat
        try:
            if cursor is not None:
                if not isinstance(cursor, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,15})", cursor):
                    raise chat.ChatUnavailable("bad_cursor")
                cursor = int(cursor)
            if before is not None:
                if not isinstance(before, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,15})", before):
                    raise chat.ChatUnavailable("bad_cursor")
                before = int(before)
            if message is not None:
                # TASK-HS4-002: one message read whole; it combines with no other bound.
                if (cursor is not None or before is not None or not isinstance(message, str)
                        or not re.fullmatch(r"(?:0|[1-9][0-9]{0,15})", message)):
                    raise chat.ChatUnavailable("bad_cursor")
            chat_dirs = dict(sent_dir=h.ORCHESTRATOR_HOME / ".nogging" / "state" / "console" / "chat-sends",
                             start_dir=h.ORCHESTRATOR_HOME / ".nogging" / "state" / "console" / "started-sessions")
            if message is not None:
                data = chat.message_data(chat_records(name, all_records), name, message=int(message), home=Path.home(),
                                         codex_home=h.codex_home(), redact=h.redact,
                                         scrub_secrets=signals.scrub_secrets, **chat_dirs)
            else:
                data = chat.chat_data(chat_records(name, all_records), name, cursor=cursor, before=before,
                                      home=Path.home(), codex_home=h.codex_home(), redact=h.redact,
                                      scrub_secrets=signals.scrub_secrets, **chat_dirs)
        except chat.ChatUnavailable as refused:
            messages = {
                "unknown_session": "no recorded supervised Claude, Codex or Pi session has that name",
                "pi_identity_unverified": "the Pi conversation cannot be matched exactly to this session",
                "transcript_missing": "the recorded conversation is not available on this host",
                "transcript_unavailable": "the recorded conversation cannot be read safely",
                "bad_cursor": "the chat cursor must be a non-negative integer",
                "message_missing": "no message of that conversation ends at that cursor",
            }
            print(json.dumps(api.envelope(error={"code": refused.code,
                                                 "message": messages.get(refused.code, "the conversation is unavailable")},
                                          now=now_fn), ensure_ascii=False))
            return 1
    elif verb == "orchestrator-model":
        # The orchestrator's current model choice and its allowed choices (console-chat-images-and-
        # model-switch Decision 2). Read-only: nothing here restarts or records anything.
        try:
            data = h.orchestrator_model_document()
        except RuntimeError as exc:
            message = signals.clean_excerpt(str(exc), h.redact, limit=300) or "the orchestrator model cannot be read"
            print(json.dumps(api.envelope(error={"code": "source_error", "message": message}, now=now_fn),
                             ensure_ascii=False))
            return 1
    elif verb == "chat-unread":
        import console_api_chat as chat
        data = chat.unread_data(all_records(), home=Path.home(), codex_home=h.codex_home(),
                                redact=h.redact, scrub_secrets=signals.scrub_secrets)
    elif verb == "health":
        data = console_health_data(api, records, signals, now_fn)
    elif verb == "graph":
        import console_api_tickets as tickets
        try:
            data = console_graph_data(api, records, signals, now_fn)
        except tickets.BeadsUnavailable:
            print(json.dumps(api.envelope(error=tickets.error_document("beads_unavailable", "Beads did not answer"),
                                          now=now_fn), ensure_ascii=False))
            return 1
    elif verb == "release":
        data = console_release_data(api, records, signals, now_fn)
    elif verb == "plan":
        import console_api_plan as plan
        try:
            data = console_plan_data(api, name, signals)
        except plan.UnknownChange:
            print(json.dumps(api.envelope(error=plan.error_document(name), now=now_fn), ensure_ascii=False))
            return 1
        except (RuntimeError, OSError, subprocess.SubprocessError):
            print(json.dumps(api.envelope(error={"code": "source_error", "message": "local develop could not be read"},
                                          now=now_fn), ensure_ascii=False))
            return 1
    elif verb == "diff":
        import console_api_diff as diff
        try:
            data = console_diff_data(api, name, signals)
        except (diff.InvalidBead, diff.NoWork, RuntimeError, OSError, subprocess.SubprocessError) as error:
            print(json.dumps(api.envelope(error=diff.error_document(error), now=now_fn), ensure_ascii=False))
            return 1
    elif verb == "evidence":
        import console_api_evidence as results
        try:
            data = results.evidence_data(h.console_evidence_root(), name, extra)
        except results.UnknownEvidence:
            print(json.dumps(api.envelope(error={"code": "unknown_evidence",
                                                 "message": "no listed screenshot has that Bead and hash"},
                                          now=now_fn), ensure_ascii=False))
            return 1
    elif verb == "question":
        if not name:
            raise ValueError("nogg api question requires a session name")
        data = console_question_data(api, name, signals)
        if data is None:
            print(json.dumps(api.envelope(error={"code": "unknown_session",
                                                 "message": "no managed session has that name"}, now=now_fn),
                             ensure_ascii=False))
            return 1
    elif verb == "intervention":
        if not name:
            raise ValueError("nogg api intervention requires a session name")
        data = console_intervention_data(api, name, records, signals)
        if data is None:
            print(json.dumps(api.envelope(error={"code": "unknown_session",
                                                 "message": "no managed session has that name"}, now=now_fn),
                             ensure_ascii=False))
            return 1
    elif verb in ("session", "output"):
        if not name:
            raise ValueError(f"nogg api {verb} requires a session name")
        data = console_api_detail(api, verb, name, records, signals, now_fn, lines)
        if data is None:
            print(json.dumps(api.envelope(error={"code": "unknown_session",
                                                 "message": "no managed session has that name"}, now=now_fn),
                             ensure_ascii=False))
            return 1
    else:
        raise ValueError(f"unknown API verb: {verb}")
    print(json.dumps(api.envelope(data, now=now_fn), ensure_ascii=False))
    return 0

def console_api_command(verb, name=None, lines=None, extra=None, cursor=None, before=None, message=None):
    """Convert source failures to the API's one-document error contract."""
    try:
        return _console_api_command(verb, name, lines, extra, cursor, before, message)
    except Exception as exc:
        api = h.console_api_modules()
        import session_signals as signals
        message = signals.clean_excerpt(str(exc), h.redact, limit=300) or "the API source failed"
        print(json.dumps(api.envelope(error={"code": "source_error", "message": message}), ensure_ascii=False))
        return 1
