"""The `run-quiet` and `test` commands of `nogg` (moved out of scripts/nogg by
TASK-AIT-003, change architecture-improvements-3 Decision 5).

`register` adds the two subparsers at their place in `nogg`'s top-level
listing; `dispatch` runs the chosen one. `nogg`'s helpers arrive through a
small host object, as in `ceremony_cli`; the configuration is read through
`host.config()` on every call and never copied at import. The readers that
`doctor`, `nogg api health` and the stage runner share (settings, capacity,
trend, CI and nightly records, the deny rules) stay in scripts/nogg; the
decisions live in scripts/lib/testing_*.py.

`run-quiet` runs one long command blocking and prints one summary line, so a
suite or a build costs an agent no output every turn. Its own output goes to a
log file, in full. `test` is one entry point per testing moment: commands go
through run_quiet as argv, under the deny rules of `run-quiet`, because the
strings come from a file a Lead can edit. A budget reports and never kills.
"""
from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

COMMANDS = ("run-quiet", "test")
RUN_QUIET_USAGE = "%(prog)s [-h] [--log PATH] [--tail N] -- <command> [args...]"
RUN_QUIET_SIGNALS = (signal.SIGINT, signal.SIGTERM)
RUN_QUIET_SECRET_NAME_RE = re.compile(r"(?i)(token|secret|passw(or)?d|api[_-]?key|credential|auth)")
TEST_STAGES = ("changed", "commit", "bead", "full")
TEST_COMMANDS = TEST_STAGES + ("report", "integrity", "nightly")
TEST_EXIT_REFUSED, TEST_EXIT_NO_SLOT = 77, 75
TEST_LOGS_KEPT = 20
TEST_SLOT_HELD = "NOGG_TEST_SLOT_HELD"   # set for the children of a run that holds a slot
TEST_NICE = 10

def run_quiet_tail_count(value):
    """argparse type for `run-quiet --tail`: a non-negative line count."""
    try:
        count = int(value)
    except ValueError:
        count = -1
    if count < 0:
        raise argparse.ArgumentTypeError(f"must be a non-negative integer, got {value!r}")
    return count
def log_tail(path, count, block=65536):
    """The last `count` lines of the file at `path` (`tail -n` semantics),
    read backwards in blocks so a multi-megabyte log is never loaded whole."""
    if count <= 0:
        return []
    with open(path, "rb") as handle:
        pos = handle.seek(0, os.SEEK_END)
        data = b""
        while pos > 0 and data.count(b"\n") <= count:
            step = min(block, pos)
            pos -= step
            handle.seek(pos)
            data = handle.read(step) + data
    lines = data.split(b"\n")
    if lines and lines[-1] == b"":
        lines.pop()
    return [line.decode("utf-8", "replace") for line in lines[-count:]]
def run_quiet_shown(host, argv):
    """The command as printed in the summary, with credential-looking values
    masked: a `NAME=value` or `--name=value` whose name looks secret, the value
    after such a `--name`, an `Authorization: Bearer ...` and known token
    prefixes. The log itself is never rewritten."""
    shown, hide_next = [], False
    for arg in argv:
        if hide_next:
            shown.append("***")
            hide_next = False
            continue
        name, eq, value = arg.partition("=")
        if eq and value and RUN_QUIET_SECRET_NAME_RE.search(name) and not host.non_secret_name(name):
            arg = f"{name}=***"
        elif arg.startswith("--") and not eq and RUN_QUIET_SECRET_NAME_RE.search(arg):
            hide_next = True
        arg = host.SECRET_VALUE_RE.sub(lambda m: (m.group(1) + " ***") if m.group(1) else "***", arg)
        shown.append(arg)
    return shlex.join(shown)
def run_quiet(host, command, log=None, tail=40, nice=0):
    """Run `command` (an argv list; no shell) blocking, with stdin from
    /dev/null and stdout+stderr merged into a log file. Print exactly one
    summary line, plus the last `tail` log lines on failure, and return the
    exit code to exit with: the command's own, 128+N for a death by signal N,
    127 for a command that is not found and 126 for one that cannot start.
    SIGINT/SIGTERM are forwarded to the command, and the summary still
    printed once it exits. A passing run's default log is removed; a `--log`
    file and every failing run's log are kept. A positive `nice` lowers the
    command's priority by that much, so a test run yields to service reads."""
    shown = run_quiet_shown(host, command)
    if log:
        path = Path(os.path.abspath(os.path.expanduser(log)))
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        except OSError as exc:
            raise RuntimeError(f"run-quiet: cannot open the log {path}: {exc.strerror}") from exc
    else:
        fd, name = tempfile.mkstemp(prefix="nogg-run-quiet.", suffix=".log")
        path = Path(name)
    where = shlex.quote(str(path))
    child, pending = None, []
    def forward(signum, _frame):
        if child is None:
            pending.append(signum)   # arrived before the command started
            return
        try:
            child.send_signal(signum)
        except ProcessLookupError:
            pass
    # A signal ignored on entry (SIGINT for a `&` job of a non-interactive
    # shell) stays ignored, so the command inherits the same disposition.
    previous = {signum: signal.signal(signum, forward) for signum in RUN_QUIET_SIGNALS
                if signal.getsignal(signum) is not signal.SIG_IGN}
    try:
        start = time.monotonic()
        with os.fdopen(fd, "wb") as out:
            try:
                child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=out,
                                         stderr=subprocess.STDOUT,
                                         preexec_fn=(lambda: os.nice(nice)) if nice > 0 else None)
            except OSError as exc:
                missing = isinstance(exc, FileNotFoundError)
                reason = "command not found" if missing else (exc.strerror or str(exc))
                out.write(f"nogg run-quiet: cannot start {shown}: {reason}\n".encode())
                rc = 127 if missing else 126
                print(f"FAIL (exit {rc}): {shown} (cannot start: {reason}; log {where})")
                return rc
            for signum in pending:
                child.send_signal(signum)
            rc = child.wait()
        elapsed = time.monotonic() - start
        if rc < 0:
            rc = 128 - rc
        if rc == 0:
            if log:
                print(f"ok: {shown} ({elapsed:.1f} s; log {where})")
            else:   # a passing run's default log would only pile up in $TMPDIR
                path.unlink(missing_ok=True)
                print(f"ok: {shown} ({elapsed:.1f} s)")
            return 0
        print(f"FAIL (exit {rc}): {shown} ({elapsed:.1f} s; log {where})")
        for line in log_tail(path, tail):
            print(line)
        return rc
    finally:
        sys.stdout.flush()
        for signum, handler in previous.items():
            if handler is not None:
                signal.signal(signum, handler)
def test_changed_paths(host, stage, settings, base):
    """(paths, notes) of a stage's change set: tracked changes and untracked
    files against HEAD, plus for `bead` the diff from its merge-base. --no-renames
    and --diff-filter=d leave a moved or deleted path's old name out."""
    diff = ("diff", "--name-only", "-z", "--no-renames", "--diff-filter=d")
    outputs, notes = [host.test_git(*diff, "HEAD"), host.test_git("ls-files", "--others", "--exclude-standard", "-z")], []
    if stage == "bead":
        ref = base or f"origin/{settings['ci']['branch']}"
        point = host.test_git("merge-base", ref, "HEAD")
        if point:
            outputs.append(host.test_git(*diff, point.strip(), "HEAD"))
        elif base:
            raise RuntimeError(f"test: no merge-base with --base {base}")
        else:
            notes.append(f"note: no merge-base with {ref}; the change set is the uncommitted work only")
    return [path for output in outputs if output for path in output.split("\0") if path], notes
def test_merge_point(host, settings, base):
    """The merge-base of --base (default origin/<testing.ci.branch>) with HEAD, or None."""
    point = host.test_git("merge-base", base or f"origin/{settings['ci']['branch']}", "HEAD")
    return point.strip() if point else None
def test_bead_labels(host, bead):
    """The labels of a Bead, or None where the tracker cannot be reached. A quiet
    read: integrity runs where `bd` may be absent, and that is no failure."""
    try:
        res = host.run(host.config()["beads_command"], "show", bead, "--json", check=False, timeout=30)
        decoded = json.loads(res.stdout.strip() or "[]") if res.returncode == 0 else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    records = decoded.get("issues", decoded) if isinstance(decoded, dict) else decoded
    records = [records] if isinstance(records, dict) else records
    if not isinstance(records, list):
        return None
    for record in records:
        if isinstance(record, dict) and str(host.issue_id(record)) == str(bead):
            labels = record.get("labels")
            return {str(label) for label in labels} if isinstance(labels, list) else set()
    return None
def test_integrity_check(host, settings, base):
    """(exit code, unresolved) of the integrity rule over `<base>...HEAD`: the
    rule script, then the `discovery` label of each Bead whose commit carries a
    `Test-Integrity:` trailer where `bd` is reachable. Findings print. At
    `testing.integrity: enforce` an uncleared finding is code 1; at `report`
    nothing changes the code. unresolved: the base did not resolve (script exit 2)."""
    enforce = settings["integrity"] == "enforce"
    ref = base or f"origin/{settings['ci']['branch']}"
    script = host.scripts_dir / "check-test-integrity"
    try:
        result = subprocess.run([str(script), ref, *(["--enforce"] if enforce else [])], cwd=host.root,
                                capture_output=True, text=True, errors="replace", timeout=300)
    except (OSError, subprocess.SubprocessError) as exc:
        print(f"test integrity: not run: {exc}", file=sys.stderr)
        return 0, True
    for line in (result.stdout + result.stderr).splitlines():
        print(line)
    if result.returncode == 2:
        return 2, True
    code = 1 if result.returncode == 1 else 0
    log = host.test_git("log", "--format=%H%x1f%s%x1f%(trailers:key=Test-Integrity,valueonly,unfold)%x1e", f"{ref}..HEAD")
    report = host.testing_report_module()
    gaps = report.discovery_gaps(report.parse_trailer_log(log or ""), lambda bead: test_bead_labels(host, bead))
    for gap in gaps:
        print(gap)
    if gaps and enforce:
        print(f"test integrity: {len(gaps)} justification{'s' if len(gaps) != 1 else ''} without a discovery note")
        code = 1
    return code, False
def test_bead_extras(host, settings, base, bead):
    """What the `bead` stage adds after its commands: the Bead's test-line count
    against task_sizing.bead_test_lines, then the integrity rule. Returns the exit
    code the integrity rule adds (0 or 1); every line is advice otherwise."""
    report = host.testing_report_module()
    point = test_merge_point(host, settings, base)
    numstat = host.test_git("diff", "--numstat", "-M", point) if point else None
    if numstat is not None:
        counts = report.line_counts(numstat)
        limits = host.task_sizing()[0]["bead_test_lines"]
        message = report.budget_message(bead, counts, limits)
        print(f"NOTE: {message}" if message else
              f"test lines: {counts['test']} (task_sizing.bead_test_lines {limits[0]}-{limits[1]})")
    code, unresolved = test_integrity_check(host, settings, base)
    if unresolved:
        print(f"test integrity: not checked: {base or 'origin/' + settings['ci']['branch']} did not resolve; "
              "pass --base <ref> or fetch it")
        return 0
    return code
def test_report(host, args):
    """`nogg test report`: the daily rows, the trend, the slowest tests, the full
    runs and the Beads outside bead_test_lines. No record is a message and exit 0."""
    _, runs, _ = host.testing_modules()
    report = host.testing_report_module()
    now = dt.datetime.now(dt.timezone.utc)
    days = args.days or report.DEFAULT_DAYS
    records = runs.read_records(host.test_state)
    start = report.window_start(now, days)
    beads = sorted({r["bead"] for r in report.runs_between(records, start, now + dt.timedelta(seconds=1)) if r.get("bead")})
    found = report.bead_findings(host.usage_report_module().bead_git_lines(host.root, beads, timeout=60), host.task_sizing()[0]["bead_test_lines"]) if beads else []
    doc = report.build_report(records, now, days, found, current=test_current_provenance(host))
    if args.candidates:
        lines = host.usage_report_module().bead_git_lines(host.root, beads, timeout=60) if beads else {}
        doc["candidates"] = report.build_candidates(records, now, days, lines,
                                                    lambda path: (host.root / path).is_file(), args.ratio)
        if not args.json:
            print("\n".join(report.render_candidates(doc["candidates"])))
            return
    print(json.dumps(doc, indent=2, sort_keys=True) if args.json else "\n".join(report.render_report(doc)))
def test_provenance(host, stage, state, settings=None):
    """The comparison facts of a run of `stage` here: the opaque host discriminator,
    commit, clean tree and the digest of the stage's command strings (#399)."""
    stages, runs, _ = host.testing_modules()
    settings = settings or host.testing_settings()
    try:
        commands = stages.stage_commands(stage, settings, ci_configured=bool(stages.ci_files(host.root)),
                                         test_changed=os.access(host.root / "scripts/test-changed", os.X_OK))
    except (OSError, KeyError, ValueError):
        commands = None
    config = runs.config_digest(commands, {"stage": stage}) if commands is not None else None
    return runs.provenance(state=state, host=runs.host_id(), config=config)
def test_current_provenance(host):
    """This checkout's facts for a full-run comparison; never runs a test."""
    try:
        return test_provenance(host, "full", host.testing_state_module().fingerprint(host.root, host.test_state_bound()))
    except (OSError, ValueError, KeyError):
        return None
def test_integrity(host, args):
    """`nogg test integrity [--base REF]`: the integrity rule alone, at the configured level."""
    settings = host.testing_modules()[0].parse_testing(host.config().get("testing"))[0]
    os.chdir(host.root)
    code, _ = test_integrity_check(host, settings, args.base)
    sys.exit(code)
def test_log_dir(host):
    """The main checkout's log directory, or None for run-quiet's default log
    when a fenced session cannot write there: no log place stops a test."""
    logs = host.test_state / "logs"
    try:
        logs.mkdir(parents=True, exist_ok=True)
    except OSError:
        return None
    return logs if os.access(logs, os.W_OK) else None
def test_bead(host, explicit, rec, settings, runs):
    """--bead, then the session's Bead, then the newest token on this branch."""
    if explicit or (rec or {}).get("bead_id"):
        return explicit or rec["bead_id"]
    subjects = host.test_git("log", "--format=%s", "-n", "200", f"origin/{settings['ci']['branch']}..HEAD")
    return runs.bead_from_subjects(subjects.splitlines()) if subjects else None
def test_slot(host, slots, settings, stage, refused):
    """Take a test slot for this run: (descriptor, seconds waited). It stays held
    until this process exits, however it exits. The run's tests get
    NOGG_TEST_JOBS = cores / slots unless the caller set it. No slot in time calls
    `refused(seconds waited)`, which ends the run. A run inside one that already
    holds a slot takes none, so a nested call never waits on its own parent."""
    if os.environ.get(TEST_SLOT_HELD):
        return None, 0.0
    root, count = slots.slot_root(), settings["max_parallel_heavy"]
    wait = settings["slot_wait_seconds"]
    os.environ.setdefault("NOGG_TEST_JOBS", str(slots.jobs_per_slot(os.cpu_count(), count)))
    try:
        capacity = host.testing_capacity_line()
    except (OSError, ValueError, ImportError):
        capacity = f"max_parallel_heavy={count}, slot_wait_seconds={wait}"
    def waiting(held, place):
        print(f"waiting for a test slot (position {place}), held by {', '.join(held) or 'another run'}; "
              f"up to {wait} s [{capacity}]", flush=True)
    try:
        fd, waited = slots.acquire(root, count, stage, wait, waiting, slots.poll_seconds())
    except slots.SlotsUnusable as exc:
        print(f"running without a test slot: {exc}", flush=True)
        return None, 0.0
    if fd is None:
        print(f"no test slot after {waited:.0f} s (testing.slot_wait_seconds), held by "
              f"{', '.join(slots.holders(root, count)) or 'another run'} [{capacity}]", file=sys.stderr)
        refused(waited)
    os.environ[TEST_SLOT_HELD] = "1"
    return fd, waited
def run_quiet_slot(host, argv):
    """`run-quiet` of a suite or a build takes a test slot as a stage does, and
    runs it niced: (descriptor or None, nice). Any other command runs as before."""
    slots = host.testing_modules()[2]
    if not slots.suite_command(argv):
        return None, 0
    settings = host.testing_settings()
    def refused(_waited):
        sys.exit(TEST_EXIT_NO_SLOT)
    return test_slot(host, slots, settings, "run-quiet", refused)[0], TEST_NICE
def fast_lane_stage_finding(host, bead_id):
    """The `needs-spec` finding `nogg test commit|bead` prints for a fast-lane Bead over a
    limit. Advice: it never changes the stage's exit code, and no tracker means no line."""
    try:
        issue = host.bead_record(bead_id)
        return host.fast_lane_finding(bead_id)[0] if issue is not None and host.fast_lane_bead(issue) else None
    except (OSError, subprocess.SubprocessError):
        return None
def test_stage(host, args):
    """Run one stage and leave one record. A stage's own exit code is the result;
    nothing after the commands (detail, budget, record, logs) can change it."""
    stages, runs, slots = host.testing_modules()
    settings = host.testing_settings()
    sys.stdout.reconfigure(errors="backslashreplace")   # a path need not be valid UTF-8
    os.chdir(host.root)
    stage, run_id = args.stage, runs.new_id()
    budget = settings["budgets"][stage]
    rec, session, role, refusal = None, os.environ.get("NOGG_SESSION_NAME"), os.environ.get("NOGG_SESSION_ROLE"), None
    rules = []
    try:
        rec = host.run_quiet_session_record()
        rules = host.run_quiet_deny_rules(rec)
        session, role = (rec or {}).get("name") or session, (rec or {}).get("role") or role
    except RuntimeError as exc:   # a named session with no readable rules fails closed
        refusal = str(exc)
    identity = dict(session=session, role=role, bead=test_bead(host, args.bead, rec, settings, runs),
                    branch=(host.test_git("branch", "--show-current") or "").strip() or None,
                    head=(host.test_git("rev-parse", "HEAD") or "").strip() or None,
                    state=host.testing_state_module().fingerprint(host.root, host.test_state_bound()))
    if stage in ("commit", "bead") and identity["bead"] and host.ceremony_mode() != "always-full":
        finding = fast_lane_stage_finding(host, identity["bead"])
        if finding:
            print(finding)
    trigger, reason = "stage", None
    def finish(status, code, **fields):
        fields = {"trigger": trigger, "reason": reason, **fields}
        record = runs.build_record(stage=stage, status=status, exit_code=code, budget_seconds=budget,
                                   run_id=run_id, provenance=test_provenance(host, stage, identity["state"], settings),
                                   **identity, **fields)
        try:
            runs.append_record(host.test_state, record)
        except OSError as exc:
            print(f"nogg test: run record not written: {exc.strerror or exc}", file=sys.stderr)
        sys.exit(code)
    if refusal:
        print(refusal, file=sys.stderr)
        finish("refused", TEST_EXIT_REFUSED, trigger="none")
    ci_configured = bool(stages.ci_files(host.root))
    if stage == "full":
        last = host.test_last_nightly()
        decision = stages.full_decision(settings, ci_configured, stages.nightly_in_use(last, time.time()),
                                        release=args.release, nightly=args.nightly, allow_full=args.allow_full,
                                        role=role, supervised=bool(session or role))
        if not decision["allowed"]:
            print(decision["message"], file=sys.stderr)
            finish("refused", TEST_EXIT_REFUSED, trigger=decision["trigger"])
        trigger, reason = decision["trigger"], decision["reason"]
    commands = stages.stage_commands(stage, settings, ci_configured=ci_configured,
                                     test_changed=os.access("scripts/test-changed", os.X_OK))
    needs_files = stage != "full" and any("{files}" in c or "{test_files}" in c for c in commands)
    paths, notes = test_changed_paths(host, stage, settings, args.base) if needs_files else ([], [])
    files, test_files = stages.change_set(paths)
    results = tempfile.mkdtemp(prefix="nogg-test.")
    try:
        steps, skipped = stages.plan_stage(commands, files, test_files,
                                           lambda i: (f"{results}/junit.{i}.xml", f"{results}/timings.{i}.tsv"))
        if not steps:
            print(stages.skip_line(stage, skipped))
            for note in notes:
                print(note)
            code = test_bead_extras(host, settings, args.base, identity["bead"]) if stage == "bead" else 0
            finish("failed" if code else "skipped", code)
        denied = next(filter(None, (host.run_quiet_denied(step["argv"], rules) for step in steps)), None)
        if denied:
            print(f"refusing: the wrapped command could run {denied}, which this session's deny rules or the "
                  "command floor deny; a wrapper never lifts them; allowed instead: run the command directly without the wrapper if its own rules allow it, use a narrower command, or signal blocked naming it", file=sys.stderr)
            finish("refused", TEST_EXIT_REFUSED)
        gated = stage in settings["heavy_stages"]
        slot, waited = test_slot(host, slots, settings, stage, lambda waited: finish(
            "refused", TEST_EXIT_NO_SLOT, wait_seconds=waited)) if gated else (None, 0.0)
        logs, ran, code = test_log_dir(host), [], 0
        start = time.monotonic()
        for number, step in enumerate(steps):
            ran.append(step)
            code = run_quiet(host, step["argv"], str(logs / f"{stage}-{run_id}.{number}.log") if logs else None,
                             nice=TEST_NICE if gated else 0)
            if code:
                break
        seconds = time.monotonic() - start
        detail = runs.read_detail(ran)
        over = stages.over_budget(seconds, budget)
        for note in notes:
            print(note)
        if over:
            print(stages.budget_line(stage, seconds, budget))
        if over or stage in ("bead", "full"):
            for test in detail["slowest"][:runs.SLOWEST_PRINTED]:
                print(f"slowest: {test['seconds']:.1f} s {test['name']}")
        if logs:
            runs.prune_logs(logs, TEST_LOGS_KEPT)
        if stage == "bead":   # advice, and the rule at `enforce`; the stage's own failure keeps its code
            code = code or test_bead_extras(host, settings, args.base, identity["bead"])
        finish("failed" if code else "passed", code, seconds=seconds, wait_seconds=waited,
               over_budget=over, detail=detail)
    finally:
        shutil.rmtree(results, ignore_errors=True)
def test_nightly_lock(host):
    """A descriptor held until this process exits, or None when a run holds it: a run
    started by hand must not reset the worktree under the timer's."""
    fd = os.open(host.data_dir(host.test_state) / "nightly.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return None
    return fd
def test_nightly_git(host, *args, cwd=None):
    """The output of one Git call, or None when it fails. It never prompts, and it runs
    none of the repository's hooks: this is no Lead's checkout to act on."""
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    try:
        result = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], cwd=cwd or host.orchestrator_home,
                                env=env, capture_output=True, text=True, timeout=300)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout if result.returncode == 0 else None
def test_nightly_target(host, branch):
    """(commit to test or None, offline). A failed fetch tests the last known commit."""
    ref = f"refs/remotes/origin/{branch}"
    offline = test_nightly_git(host, "fetch", "--quiet", "origin", f"+refs/heads/{branch}:{ref}") is None
    head = test_nightly_git(host, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}")
    return head.strip() if head else None, offline
def test_nightly_worktree(host, path, head):
    """Put the retained worktree at `head`, detached first so no branch can move. Ignored
    files survive, so `node_modules` stays. Raises RuntimeError with what went wrong."""
    known = str(path.resolve()) in host.canonical_repository_state(host.orchestrator_home)["checkout_roots"]
    if path.exists() and not known:
        raise RuntimeError(f"{path} exists and is no worktree of this repository")
    steps = [(("checkout", "--quiet", "--force", "--detach", head), path), (("clean", "-ffdq"), path)] \
        if path.exists() else [(("worktree", "add", "--quiet", "--force", "--detach", str(path), head), None)]
    for step, cwd in steps:
        if test_nightly_git(host, *step, cwd=cwd) is None:
            raise RuntimeError(f"git {step[0]} failed for {path}")
def test_nightly_run(host, nightly, runs, settings, head, offline):
    """Steps 5 to 7 of a firing: the exit code, or None when the run never got a slot
    and so tested nothing. Any other end, a killed suite included, leaves a record."""
    run_id, start, log = runs.new_id(), time.monotonic(), host.test_state / nightly.LOG_FILE
    def finish(code, step, failed=()):
        at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
        host.atomic_json_state(host.test_state / nightly.RECORD_FILE, nightly.build_record(
            run_id=run_id, at=at, status=nightly.FAILED if code else nightly.PASSED, head=head,
            seconds=time.monotonic() - start, log=nightly.LOG_PATH, failed=failed, offline=offline, step=step))
        return code
    def refuse(message, step):
        print(f"nogg test nightly: {message}", file=sys.stderr)
        log.write_text(message + "\n")
        return finish(1, step)
    path = nightly.worktree_path(host.orchestrator_home)
    try:
        test_nightly_worktree(host, path, head)
    except RuntimeError as exc:
        return refuse(str(exc), nightly.WORKTREE_STEP)
    os.chdir(path)
    os.environ["NOGGING_ROOT"] = str(path)   # the suite and its config are those of the tested commit
    for command in settings["nightly"]["setup"]:
        argv = shlex.split(command)
        denied = host.run_quiet_denied(argv, host.run_quiet_deny_rules())
        if denied:
            return refuse(f"testing.nightly.setup could run {denied}, which the command floor denies; allowed instead: replace that setup step with a command the floor allows, or run it by hand",
                          nightly.SETUP_STEP)
        code = run_quiet(host, argv, str(log))
        if code:
            return finish(code, nightly.SETUP_STEP)
    code = run_quiet(host, [str(host.nogg_path), "test", "full", "--nightly"], str(log))
    if code == TEST_EXIT_NO_SLOT:
        return None
    return finish(code, nightly.FULL_STEP, test_nightly_failed(host, nightly, runs, head, log) if code else ())
def test_nightly_failed(host, nightly, runs, head, log):
    """The failed test names, and the run's whole log kept beside the record: the
    stage's own log is pruned with the newest 20, so a digest could outlive it."""
    record = next((row for row in reversed(runs.read_records(host.test_state))
                   if row["stage"] == "full" and row["trigger"] == "nightly" and row["head"] == head), None)
    names = record["failed_names"] if record else []
    try:
        kept = sorted((host.test_state / "logs").glob(f"full-{record['id']}.*.log"), key=lambda path: path.stat().st_mtime) \
            if record else []
        if kept:
            shutil.copyfile(kept[-1], log)
        with open(log, encoding="utf-8", errors="replace") as lines:
            return names or nightly.failed_from_log(lines)
    except OSError:
        return names
def test_nightly(host, facts=None):
    """One firing of the nightly timer, gates in Decision 12's order. A gate that stops
    the run exits 0; a run exits with its own code, so the unit shows a failure.
    `facts` returns the host's (load, cores, hour); a test injects its own."""
    stages, runs, slots = host.testing_modules()
    nightly = host.testing_nightly_module()
    settings = host.testing_settings()
    done = nightly.quiet_exit(settings["nightly"]["enabled"], host.supervised_caller("nogg test nightly"))
    if done:
        print(f"nogg test nightly: {done}")
        return
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
        os.environ.pop(key, None)   # a run with these set would act on the wrong repository
    lock = test_nightly_lock(host)
    if lock is None:
        print("nogg test nightly: another nightly run is in progress")
        return
    def skip(reason, head=None):
        print(f"nogg test nightly: skipped: {reason}")
        try:
            runs.append_record(host.test_state, runs.build_record(stage=nightly.STAGE, trigger="nightly", status="skipped",
                                                             exit_code=0, reason=reason, head=head))
        except OSError as exc:
            print(f"nogg test nightly: run record not written: {exc.strerror or exc}", file=sys.stderr)
    branch = settings["ci"]["branch"]
    testing_ci, ci, configured, gh, now_seconds = host.test_ci_inputs()
    result, entry = testing_ci.current(ci, configured, gh, now_seconds, cache=host.test_ci_cache())
    host.test_ci_store(entry)
    reason = nightly.ci_skip(result["result"])
    if reason:
        return skip(reason)
    head, offline = test_nightly_target(host, branch)
    if head is None:
        return skip(f"no origin/{branch} to test")
    reason = nightly.tested_skip(host.test_nightly_record(), head)
    if reason:
        return skip(reason, head)
    load, cores, hour = (facts or test_nightly_host)()
    reason = nightly.deferral(load, cores, slots.holders(slots.slot_root(), settings["max_parallel_heavy"]), hour)
    if reason:
        return skip(f"deferred: {reason}", head)
    code = test_nightly_run(host, nightly, runs, settings, head, offline)
    if code is None:
        return skip("deferred: no heavy test slot in time", head)
    print(f"nogg test nightly: {'failed' if code else 'passed'} at {head[:12]}")
    sys.exit(code)
def test_nightly_host():
    """(1-minute load, cores, local hour): the facts of a firing."""
    try:
        load = os.getloadavg()[0]
    except OSError:
        load = 0.0
    return load, os.cpu_count() or 1, dt.datetime.now().hour


def register(sub):
    """Add the family's subparsers to `sub`, in the listing order; return them by command."""
    rq = sub.add_parser("run-quiet", usage=RUN_QUIET_USAGE,
        help="run one long command blocking; print one summary line (plus the log tail on failure)",
        description="Run <command> as one blocking call (no shell, stdin from /dev/null), its stdout "
                    "and stderr merged into a log file. Prints one summary line, plus the last N log "
                    "lines on failure, and exits with the command's exit code.")
    rq.add_argument("--log", metavar="PATH",
        help="log file for the command's merged output (default: a new nogg-run-quiet.*.log in $TMPDIR)")
    rq.add_argument("--tail", metavar="N", type=run_quiet_tail_count, default=40,
        help="log lines printed on failure (default 40)")
    rq.add_argument("stray", nargs="*", help=argparse.SUPPRESS)   # a command given without --
    te = sub.add_parser("test", help="run one test stage under its budget and leave a run record",
        description="Run the commands of one test stage through run-quiet: changed and commit over the "
                    "uncommitted work, bead over the branch as well, full over everything. Budgets report and "
                    "never kill. Exits with the stage's own code, 77 when refused and 75 with no test slot. "
                    "`bead` ends with the integrity rule; `integrity` runs it alone; `report` prints the "
                    "daily trend of the run records. nightly is one firing of the nightly timer: it decides "
                    "whether to run the full stage in a retained worktree, for repositories whose CI runs no tests.")
    te.add_argument("stage", choices=TEST_COMMANDS, metavar="{changed,commit,bead,full,report,integrity,nightly}")
    te.add_argument("--bead", metavar="ID", help="the Bead this run belongs to (default: the session's, "
                    "then the newest [<id>] commit on the branch)")
    te.add_argument("--base", metavar="REF", help="bead, integrity: diff from the merge-base with REF "
                    "(default: origin/<testing.ci.branch>)")
    te.add_argument("--days", metavar="N", type=int, help="report: the window in days (default 14)")
    te.add_argument("--json", action="store_true", help="report: print the JSON document")
    te.add_argument("--candidates", action="store_true", help="report: list costly test areas for human "
                    "review (read-only; never a verdict of redundancy)")
    te.add_argument("--ratio", metavar="R", type=float, help="report --candidates: an advisory test to "
                    "production line ratio to mark (opt-in; no default)")
    te.add_argument("--release", action="store_true", help="full: a release run; operator shell or "
                    "Orchestration Agent only")
    te.add_argument("--nightly", action="store_true", help="full: the nightly run; refused in any supervised session")
    te.add_argument("--allow-full", metavar="REASON", help="full: run despite the lock; the reason is recorded")
    return {"run-quiet": rq, "test": te}


def dispatch(args, host, parsers, run_quiet_command=None):
    """Run the family's command `args.command`; False when it is not one of them.
    `run_quiet_command` is the argv after `--` (None without one)."""
    if args.command == "run-quiet":
        rq = parsers["run-quiet"]
        if args.stray or run_quiet_command is None:
            rq.error("separate the command with --, e.g. nogg run-quiet -- scripts/test")
        if not run_quiet_command:
            rq.error("a command is required after --")
        denied = host.run_quiet_denied(run_quiet_command,
                                       host.run_quiet_deny_rules(host.run_quiet_session_record()))
        if denied:
            rq.error(f"refusing: the wrapped command could run {denied}, which this session's deny "
                     "rules or the command floor deny; a wrapper never lifts them; allowed instead: run the command directly without the wrapper if its own rules allow it, use a narrower command, or signal blocked naming it")
        slot, nice = run_quiet_slot(host, run_quiet_command)
        sys.exit(run_quiet(host, run_quiet_command, args.log, args.tail, nice=nice))
    if args.command != "test":
        return False
    te = parsers["test"]
    if args.stage != "full" and (args.release or args.nightly or args.allow_full is not None):
        te.error("--release, --nightly and --allow-full apply only to the full stage")
    if args.base is not None and (args.stage not in ("bead", "integrity") or not args.base
                                  or args.base.startswith("-")):
        te.error("--base applies only to the bead and integrity commands and takes a ref")
    if (args.days is not None or args.json) and args.stage != "report":
        te.error("--days and --json apply only to the report command")
    if (args.candidates or args.ratio is not None) and args.stage != "report":
        te.error("--candidates and --ratio apply only to the report command")
    if args.ratio is not None and not args.candidates:
        te.error("--ratio applies only with --candidates")
    if args.ratio is not None and not args.ratio > 0:
        te.error("--ratio must be a positive number")
    if args.days is not None and args.days < 1:
        te.error("--days must be a positive number of days")
    if args.stage == "nightly" and args.bead:
        te.error("--bead does not apply to the nightly run")
    if args.stage == "report":
        test_report(host, args)
    elif args.stage == "integrity":
        test_integrity(host, args)
    elif args.stage == "nightly":
        test_nightly(host)
    else:
        test_stage(host, args)
    return True
