#!/usr/bin/env bash
# `nogg bead progress` and `nogg bead discovery` (TASK-AWC-002) in a temporary
# repository with a stub `bd` that records its argv: a progress note lands on
# the session's own Bead, another Bead is refused inside a session, a blocking
# discovery sets `blocked`, no shell is involved, a call from outside the
# worktree is refused, and a refused write never calls `bd`. The session record
# is proven by this test's own Python process, the ancestor of every `nogg` call.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
import json, os, pathlib, subprocess, sys, tempfile

source = pathlib.Path(sys.argv[1])
nogg = str(source / "scripts/nogg")
STUB = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["BW_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\n")
if os.environ.get("BW_MODE") == "slow":
    import time
    time.sleep(float(os.environ.get("BW_WAIT", "2")))
    open(os.environ["BW_LATE"], "w").write("written after the caller gave up\n")
if os.environ.get("BW_MODE") == "down":
    print("Error: failed to connect to dolt server: connection refused", file=sys.stderr)
    sys.exit(1)
'''
PROSE = "The stub knows one Bead only, so the second fixture never loads; a follow-up adds a second one."
fails = []


def check(name, condition, detail=""):
    print(("ok   - " if condition else "FAIL - ") + name + ("" if condition else f": {detail}"))
    if not condition:
        fails.append(name)


with tempfile.TemporaryDirectory(prefix="nogg bead writes ") as directory:
    scratch = pathlib.Path(directory)
    main, worktree, elsewhere = scratch / "main", scratch / "main-spec-a", scratch / "elsewhere"
    log, stub, marker, late = scratch / "bd.log", scratch / "bd", scratch / "pwned", scratch / "late"
    stub.write_text(STUB)
    stub.chmod(0o755)
    for path in (worktree / "scripts", elsewhere):
        path.mkdir(parents=True)
    subprocess.run(["git", "init", "-q", "-b", "develop", str(main)], check=True)
    subprocess.run(["bash", str(source / "scripts/lib/test-fixture-config.sh"),
                    str(source / ".nogging/config.json"), str(main / ".nogging/config.json")], check=True)
    config = json.loads((main / ".nogging/config.json").read_text())
    config["beads_command"] = str(stub)
    (main / ".nogging/config.json").write_text(json.dumps(config))
    (main / ".nogging/state/worktrees").mkdir(parents=True)
    (main / ".nogging/state/worktrees/implementation--spec-a.json").write_text(json.dumps(
        {"bead_id": "SPEC-a", "branch": "feat/demo", "kind": "implementation", "path": str(worktree)}))
    sessions = main / ".nogging/state/sessions"
    sessions.mkdir(parents=True)
    start = pathlib.Path(f"/proc/{os.getpid()}/stat").read_text().rsplit(")", 1)[1].split()[19]

    def session(state="running", role="lead", name="sf-lead-a", bead="SPEC-a", **extra):
        (sessions / f"{name}.json").write_text(json.dumps({
            "name": name, "role": role, "bead_id": bead, "profile": "restricted", "agent": "pi",
            "state": state, "backend": "tmux", "session_pid": os.getpid(), "session_pid_start": start,
            "working_dir": str(worktree), "started_at": "2026-12-12T00:00:00Z", **extra}))

    def nogg_bead(*args, cwd=worktree, env=None, mode="ok"):
        log.unlink(missing_ok=True)
        environment = {key: value for key, value in os.environ.items() if not key.startswith("NOGG")}
        environment.update({"NOGGING_ROOT": str(main), "BW_LOG": str(log), "BW_MODE": mode, "BW_LATE": str(late),
                            "NOGG_SESSION_NAME": "sf-lead-a", "NOGG_SESSION_ROLE": "lead", **(env or {})})
        environment = {key: value for key, value in environment.items() if value is not None}
        done = subprocess.run([nogg, "bead", *args], env=environment, cwd=cwd, text=True, capture_output=True)
        calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        return done, calls

    session()
    # A progress note lands on the session's own Bead, from its worktree.
    done, calls = nogg_bead("progress", "SPEC-a", "parser done; next: the renderer", cwd=worktree / "scripts")
    check("a progress note lands on the session's own Bead",
          done.returncode == 0 and calls == [["update", "SPEC-a", "--append-notes",
                                              "progress: parser done; next: the renderer"]]
          and "progress note recorded on SPEC-a" in done.stdout, (done.returncode, done.stderr, calls))

    # Another Bead is refused inside a session, naming its own; bd is not called.
    done, calls = nogg_bead("progress", "SPEC-b", "parser done; next: the renderer")
    check("another Bead is refused inside a session, naming the session's own",
          done.returncode == 2 and not calls and "sf-lead-a's own Bead is SPEC-a" in done.stderr,
          (done.returncode, done.stderr, calls))

    # A blocking discovery sets blocked, adds the label and appends the prose.
    done, calls = nogg_bead("discovery", "SPEC-a", "--blocking", PROSE)
    check("a blocking discovery sets blocked",
          done.returncode == 0 and calls == [["update", "SPEC-a", "--status", "blocked", "--add-label", "discovery",
                                              "--append-notes", f"Discovery (blocking): {PROSE}"]],
          (done.returncode, done.stderr, calls))
    done, calls = nogg_bead("discovery", "SPEC-a", PROSE)
    check("a non-blocking discovery leaves the status alone",
          done.returncode == 0 and calls == [["update", "SPEC-a", "--add-label", "discovery",
                                              "--append-notes", f"Discovery: {PROSE}"]],
          (done.returncode, done.stderr, calls))

    # No shell: an argument with `;`, `$(...)` and a quote stays one argument.
    text = f"done; touch {marker}; echo $(touch {marker}) 'quoted' \"too\""
    done, calls = nogg_bead("progress", "SPEC-a", "--", text)
    check("no shell is involved: the text stays one argument",
          done.returncode == 0 and calls == [["update", "SPEC-a", "--append-notes", f"progress: {text}"]]
          and not marker.exists(), (done.returncode, done.stderr, calls))
    done, calls = nogg_bead("progress", "SPEC-a", "--", "-x looks like a flag but is the text")
    check("a text that starts with - is passed after --",
          done.returncode == 0 and calls and calls[0][-1] == "progress: -x looks like a flag but is the text",
          (done.returncode, done.stderr, calls))

    # An argument byte that is no UTF-8 reaches Python as a lone surrogate: refused, not a crash.
    done, calls = nogg_bead("progress", "SPEC-a", b"parser \xff done")
    check("a text that is no valid UTF-8 is refused before bd runs",
          done.returncode == 2 and not calls and "U+DCFF (surrogate)" in done.stderr,
          (done.returncode, done.stderr, calls))

    # Serialized data is refused naming the prose rule, and bd is not called.
    done, calls = nogg_bead("discovery", "SPEC-a", '{"found": "x"}')
    check("serialized data is refused before bd runs",
          done.returncode == 2 and not calls and "parses as JSON" in done.stderr and "hard rule 4" in done.stderr,
          (done.returncode, done.stderr, calls))

    # A call from outside the Bead's worktree and the main checkout is refused.
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", cwd=elsewhere)
    check("a call from outside the worktree is refused",
          done.returncode == 2 and not calls and "outside the Bead's worktree and the main checkout" in done.stderr
          and str(worktree) in done.stderr, (done.returncode, done.stderr, calls))
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", cwd=main)
    check("the main checkout is a place the write may run from", done.returncode == 0 and len(calls) == 1,
          (done.returncode, done.stderr, calls))
    nested = main / ".nogging/state/checkouts/SPEC-b"
    subprocess.run(["git", "init", "-q", str(nested)], check=True)
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", cwd=nested)
    check("another checkout nested in the main checkout is not the main checkout", done.returncode == 2
          and not calls and f"in the checkout {nested}" in done.stderr, (done.returncode, done.stderr, calls))

    # A Pi specialist child: ancestry proves its Lead's record, its environment refuses.
    done, calls = nogg_bead("progress", "SPEC-a", "parser done",
                            env={"NOGG_SESSION_NAME": None, "NOGG_SPECIALIST_OF": "sf-lead-a",
                                 "NOGG_SESSION_ROLE": "specialist:architect"})
    check("a specialist child of the Lead is refused", done.returncode == 2 and not calls
          and "reports to its Lead" in done.stderr, (done.returncode, done.stderr, calls))
    session(role="planning")
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", env={"NOGG_SESSION_ROLE": "planning"})
    check("a planning session is refused", done.returncode == 2 and not calls
          and "planning session writes no execution notes" in done.stderr, (done.returncode, done.stderr, calls))

    # A session name that ancestry does not prove fails closed.
    session(state="ended")
    done, calls = nogg_bead("progress", "SPEC-a", "parser done")
    check("an unproven session name fails closed", done.returncode == 2 and not calls
          and "sf-lead-a is not running this process" in done.stderr, (done.returncode, done.stderr, calls))

    # Inside the OpenSpec fence (another PID namespace) the proof cannot see the session
    # process: the record the environment names is taken, and only narrows the write.
    session(backend="herdr", session_pid_ns="pid:[1]")
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", env={"NOGG_OPENSPEC_FENCED": "1"})
    check("inside the fence the named session writes its own Bead",
          done.returncode == 0 and len(calls) == 1, (done.returncode, done.stderr, calls))
    done, calls = nogg_bead("progress", "SPEC-b", "parser done", env={"NOGG_OPENSPEC_FENCED": "1"})
    check("inside the fence another Bead is still refused", done.returncode == 2 and not calls
          and "own Bead is SPEC-a" in done.stderr, (done.returncode, done.stderr, calls))
    done, calls = nogg_bead("progress", "SPEC-a", "parser done")
    check("outside the fence the same unproven record fails closed", done.returncode == 2 and not calls
          and 'record the note with `bd update <id> --append-notes "progress: <text>"` instead' in done.stderr,
          (done.returncode, done.stderr, calls))
    here = os.readlink("/proc/self/ns/pid")
    session(backend="herdr", session_pid_ns=here, session_pid=2 ** 22 + 7)
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", env={"NOGG_OPENSPEC_FENCED": "1"})
    check("inside the fence a record in this PID namespace is never taken by name", done.returncode == 2
          and not calls and "not running this process" in done.stderr, (done.returncode, done.stderr, calls))
    # Ancestry places this process inside sf-lead-a: naming sf-lead-b gives it nothing, fence or not.
    session()
    session(name="sf-lead-b", bead="SPEC-b", backend="herdr", session_pid_ns="pid:[1]")
    done, calls = nogg_bead("progress", "SPEC-b", "parser done",
                            env={"NOGG_OPENSPEC_FENCED": "1", "NOGG_SESSION_NAME": "sf-lead-b"})
    check("a process proven inside one session cannot take another by name", done.returncode == 2 and not calls
          and "runs inside sf-lead-a" in done.stderr, (done.returncode, done.stderr, calls))
    (sessions / "sf-lead-b.json").unlink()
    session(state="ended")

    # Outside a session the operator writes any Bead, from the main checkout.
    done, calls = nogg_bead("progress", "SPEC-b", "operator note", cwd=main,
                            env={"NOGG_SESSION_NAME": None, "NOGG_SESSION_ROLE": None})
    check("the operator writes any Bead outside a session",
          done.returncode == 0 and calls == [["update", "SPEC-b", "--append-notes", "progress: operator note"]],
          (done.returncode, done.stderr, calls))

    # A bd failure is exit 1 and names bd's answer.
    session()
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", mode="down")
    check("a bd failure is reported, not hidden", done.returncode == 1 and len(calls) == 1
          and "bd did not write the note to SPEC-a" in done.stderr and "connection refused" in done.stderr,
          (done.returncode, done.stderr, calls))

    # A slow managed write reports elapsed time and a fresh sync lock as activity,
    # while keeping the lock's host/PID metadata private. The one bd call may still
    # return successfully after the first progress report.
    import datetime
    lock_dir = main / ".nogging/locks"
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock = lock_dir / "sync.lock"
    lock.write_text(json.dumps({"host": "private-host-marker", "pid": 987654,
                                "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}))
    config["multi_machine"] = True
    (main / ".nogging/config.json").write_text(json.dumps(config))
    progress_env = {"NOGG_PROGRESS": "1", "NOGG_PROGRESS_DELAY": "0", "NOGG_PROGRESS_INTERVAL": "0.05",
                    "BW_WAIT": "0.2"}
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", mode="slow", env=progress_env)
    check("a delayed write reports elapsed wait and observed sync activity then succeeds once",
          done.returncode == 0 and len(calls) == 1 and "managed sync activity observed" in done.stderr
          and "so far" in done.stderr and "private-host-marker" not in done.stderr and "987654" not in done.stderr,
          (done.returncode, done.stderr, calls))

    # A stale lock is not evidence of current activity; a multi-machine-off run
    # makes one write and says that the sync cause is unknown.
    lock.write_text(json.dumps({"host": "stale-host-marker", "pid": 987655,
                                "created_at": "2000-01-01T00:00:00+00:00"}))
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", mode="slow", env=progress_env)
    check("stale lock metadata is redacted and does not count as sync activity",
          done.returncode == 0 and len(calls) == 1 and "sync activity not observed" in done.stderr
          and "stale-host-marker" not in done.stderr and "987655" not in done.stderr,
          (done.returncode, done.stderr, calls))
    lock.unlink()
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", mode="slow", env=progress_env)
    check("missing activity evidence leaves the cause unknown",
          done.returncode == 0 and len(calls) == 1 and "cause of the wait is unknown" in done.stderr,
          (done.returncode, done.stderr, calls))
    config["multi_machine"] = False
    (main / ".nogging/config.json").write_text(json.dumps(config))
    done, calls = nogg_bead("progress", "SPEC-a", "parser done", mode="slow", env=progress_env)
    check("multi-machine off does not retry or duplicate a write",
          done.returncode == 0 and len(calls) == 1 and "multi-machine sync is off" in done.stderr,
          (done.returncode, done.stderr, calls))

    # A SIGTERM (the Pi tool's timeout) ends bd as well: no note lands after the caller gave up.
    session()
    log.unlink(missing_ok=True)
    late.unlink(missing_ok=True)
    environment = {key: value for key, value in os.environ.items() if not key.startswith("NOGG")}
    environment.update({"NOGGING_ROOT": str(main), "BW_LOG": str(log), "BW_MODE": "slow", "BW_LATE": str(late),
                        "NOGG_SESSION_NAME": "sf-lead-a", "NOGG_SESSION_ROLE": "lead"})
    child = subprocess.Popen([nogg, "bead", "progress", "SPEC-a", "parser done"], env=environment, cwd=worktree,
                             stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    for _ in range(100):
        if log.exists():
            break
        __import__("time").sleep(0.05)
    child.terminate()
    child.wait(timeout=10)
    __import__("time").sleep(2.5)
    check("a terminated write leaves no late note", log.exists() and child.returncode != 0 and not late.exists(),
          (child.returncode, late.exists()))

sys.exit(1 if fails else 0)
PY
