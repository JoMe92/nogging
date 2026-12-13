#!/usr/bin/env bash
# Which releases are eligible for automatic work (console-product-workspace TASK-NCW-027).
# Small: the policy, the time window across DST, an unknown budget, enrolment drift and a missing setup
# in console_automation_test.py. Medium: the real `nogg ticket automation` behind the gate and the real
# `nogg api roadmap` in a temporary repository with a stateful stub `bd`: a caller without a grant is
# refused, two owners change the policy from the same version and only the first wins, a replayed grant
# is refused, an enrolment binds the release scope, a pause holds new starts and says so, a changed plan
# drifts the enrolment, and a withdrawal is read back by a cold process with the release enrolable again.
# Security review of #714: forged, tampered and rolled-back metadata reads as unreadable, the signing key
# is a private file nogg creates on the first write, and it never reaches Beads or an API answer.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$here/lib" python3 "$here/lib/console_automation_test.py"
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$here/lib" python3 "$here/lib/automation_key_test.py"
echo "ok   - automation unit tests"

(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cenrol.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/bin" "$work/.nogging/state/sessions" "$work/openspec/changes/alpha"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$root/package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
  printf '## Why\n\nalpha.\n' >"$work/openspec/changes/alpha/proposal.md"
  printf -- '- [ ] TASK-ALPHA-001 [standard] One.\n' >"$work/openspec/changes/alpha/tasks.md"
  git init -q -b develop "$work"
  git -C "$work" -c user.name=t -c user.email=t@example.invalid add openspec
  git -C "$work" -c user.name=t -c user.email=t@example.invalid commit -q -m "plan"
  plan="$(git -C "$work" rev-parse HEAD)"
  PYTHONPATH="$here/lib" python3 - "$work/beads.json" "$plan" <<'PY'
import json, sys
import release_scope as rs
scope = rs.scope_document("alpha", sys.argv[2], ["TASK-ALPHA-001"], "default", 3)
def row(identifier, labels, **extra):
    return {"id": identifier, "title": identifier, "status": "open", "issue_type": "task", "priority": 2,
            "labels": labels, "created_at": "2026-12-11T10:00:00Z", "updated_at": "2026-12-11T10:00:00Z",
            "dependencies": [], "metadata": {}, **extra}
rows = [row("SPEC-ta", ["nogg:change:alpha"], metadata={"nogg_release": {"at": "2026-12-11T09:00:00Z",
                                                                          "plan_commit": sys.argv[2], "scope": scope}}),
        row("SPEC-a1", ["openspec:change:alpha", "openspec:task:TASK-ALPHA-001"])]
json.dump(rows, open(sys.argv[1], "w"))
print(scope["digest"], file=open(sys.argv[1] + ".digest", "w"))
PY
  digest="$(cat "$work/beads.json.digest")"
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
argv = sys.argv[1:]
open(os.environ["STUB_LOG"], "a").write(" ".join(argv) + "\n")
if argv[:2] == ["--readonly", "--sandbox"]:
    argv = argv[2:]
rows = json.load(open(os.environ["STUB_BEADS"]))
def save():
    json.dump(rows, open(os.environ["STUB_BEADS"], "w"))
def value(flag):
    return argv[argv.index(flag) + 1] if flag in argv else None
if argv[0] == "list":
    print(json.dumps(rows))
elif argv[0] == "ready":
    print(json.dumps([{"id": r["id"]} for r in rows if r["status"] == "open" and any(l.startswith("openspec:task:") for l in r["labels"])]))
elif argv[0] == "create":
    row = {"id": "SPEC-plan", "title": "plan", "status": "open", "issue_type": value("--type"), "labels": value("--labels").split(","),
           "created_at": "2026-12-11T10:00:00Z", "metadata": json.loads(value("--metadata"))}
    rows.append(row)
    save()
    print(row["id"])
elif argv[0] == "update":
    row = next(r for r in rows if r["id"] == argv[1])
    if "--status" in argv:
        row["status"] = value("--status")
    if "--set-metadata" in argv:
        key, raw = value("--set-metadata").split("=", 1)
        row["metadata"][key] = raw
    save()
else:
    sys.exit(3)
STUB
  chmod +x "$work/bin/bd"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH" NOGGING_ROOT="$work"
  : >"$STUB_LOG"
  grants="$work/.nogging/state/console/grants"
  mkdir -p "$grants"
  chmod 700 "$work/.nogging/state/console" "$grants"

  python3 - "$work" "$digest" "$plan" <<'PY'
import json, os, stat, subprocess, sys
from datetime import datetime, timedelta, timezone

work, digest, plan = sys.argv[1], sys.argv[2], sys.argv[3]
key_dir = work + "/.nogging/state/automation"
beads, grants = work + "/beads.json", work + "/.nogging/state/console/grants"
POLICY = {"enabled": True, "timezone": "UTC", "window": {"start": "00:00", "end": "23:59", "days":
          ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]}, "budget_tokens": 1, "agents": ["claude"],
          "quota_percent": 80, "capacity": 2}

def run(*argv):
    done = subprocess.run([work + "/scripts/nogg", *argv], cwd=work, capture_output=True, text=True,
                          stdin=subprocess.DEVNULL)
    return done.returncode, json.loads(done.stdout)

def read():
    code, doc = run("api", "roadmap")
    assert code == 0, doc
    return doc["data"]["automation"]

def grant(identifier, params, action="ticket.automation"):
    now = datetime.now(timezone.utc)
    doc = {"action": action, "ticket": None, "created_at": now.isoformat(),
           "expires_at": (now + timedelta(seconds=120)).isoformat(), "action_id": "a" * 32,
           "session_hash": "b" * 16, "params": params}
    fd = os.open(f"{grants}/{identifier}.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.write(fd, json.dumps(doc).encode())
    os.close(fd)
    return identifier

def console(identifier):
    return run("ticket", "automation", "--grant", identifier)

def unchanged_by(fn):
    before = open(beads).read()
    result = fn()
    assert open(beads).read() == before, "a refused write changed the tracker"
    return result

# Disabled by default: nothing is enrolled, the released ticket is a candidate, nothing would start.
state = read()
assert state["version"] == 0 and state["policy"]["enabled"] is False and state["state"] == "enabled", state
assert state["next"] is None and state["candidates"] == [{"ticket": "SPEC-ta", "change": "alpha", "plan_commit": plan,
                                                          "tasks": ["TASK-ALPHA-001"], "digest": digest}], state
assert "never merges" in state["merges"]
assert not os.path.exists(key_dir), "a read never creates the signing key"
print("ok   - nogg api roadmap: automation is off by default and lists the enrolable release")

# No operator terminal and no grant: refused before anything is read.
code, doc = unchanged_by(lambda: run("ticket", "automation", "--pause", "--version", "0"))
assert code == 1 and doc["error"]["code"] == "not_allowed", doc
print("ok   - nogg ticket automation: a caller without the operator terminal or a grant is refused")

# Two owners change the policy from version 0: the first wins, the second is stale and writes nothing.
first = grant("a1" * 16, {"op": "policy", "version": 0, "policy": POLICY})
second = grant("b2" * 16, {"op": "policy", "version": 0, "policy": dict(POLICY, capacity=1)})
code, doc = console(first)
assert code == 0 and doc["data"]["version"] == 1, doc
code, doc = unchanged_by(lambda: console(second))
assert code == 1 and doc["error"]["code"] == "automation_changed" and doc["error"]["version"] == 1, doc
# A replayed grant finds nothing: each grant is one act.
code, doc = unchanged_by(lambda: console(first))
assert code == 1 and doc["error"]["code"] == "bad_grant", doc
assert not os.listdir(grants), "every grant is used up, refused or not"
rows = json.load(open(beads))
plan_record = next(r for r in rows if "nogging:roadmap-plan" in r["labels"])
assert set(plan_record["metadata"]) == {"nogg_automation"} and plan_record["status"] == "deferred", plan_record
assert stat.S_IMODE(os.stat(key_dir).st_mode) == 0o700 and stat.S_IMODE(os.stat(key_dir + "/signing.key").st_mode) == 0o600
first_doc = plan_record["metadata"]["nogg_automation"]   # the stub keeps a created value as JSON, an update as text
assert "signature" in (first_doc if isinstance(first_doc, dict) else json.loads(first_doc))
print("ok   - nogg ticket automation: concurrent owners and a replayed grant change nothing")

# A grant cannot carry a field of another act, nor enrol a scope the owner did not see.
code, doc = unchanged_by(lambda: console(grant("c3" * 16, {"op": "pause", "version": 1, "launch": True})))
assert code == 1 and doc["error"]["code"] == "bad_grant", doc
code, doc = unchanged_by(lambda: console(grant("d4" * 16, {"op": "enrol", "version": 1, "target": "SPEC-ta",
                                                           "digest": "e" * 64})))
assert code == 1 and doc["error"]["code"] == "scope_changed", doc
# The queue's adopted revision makes alpha eligible work; automation adds its own checks on top.
code, doc = run("ticket", "queue", "--grant", grant("ee" * 16, {"op": "adopt", "version": 0, "roadmap_version": 0},
                                                    action="ticket.queue"))
assert code == 0, doc
code, doc = console(grant("e5" * 16, {"op": "enrol", "version": 1, "target": "SPEC-ta", "digest": digest}))
assert code == 0 and doc["data"]["version"] == 2, doc
def stored():
    value = next(r for r in json.load(open(beads)) if r["id"] == "SPEC-plan")["metadata"]["nogg_automation"]
    return value if isinstance(value, str) else json.dumps(value)
def store(raw):
    rows = json.load(open(beads))
    next(r for r in rows if r["id"] == "SPEC-plan")["metadata"]["nogg_automation"] = raw
    json.dump(rows, open(beads, "w"))
enrolled_doc = stored()   # a validly signed state with SPEC-ta enrolled, replayed below
state = read()
assert [e["ticket"] for e in state["enrolments"]] == ["SPEC-ta"] and state["candidates"] == [], state
assert state["enrolments"][0]["plan_commit"] == plan and state["enrolments"][0]["eligible"], state["enrolments"]
checks = {c["check"]: c for c in state["checks"]}
assert state["state"] == "setup" and "awaiting operator setup" in state["explanation"], state["explanation"]
assert not checks["budget"]["ok"], "a budget of one token is spent or unknown, never passed"
assert state["next"] is None
print("ok   - an enrolment binds the reviewed scope; without operator setup nothing would start")

# A pause holds new starts only and says exactly what paused; the enrolment stays.
code, doc = console(grant("f6" * 16, {"op": "pause", "version": 2, "reason": "release freeze"}))
assert code == 0, doc
state = read()
assert state["state"] == "not_paused" and "release freeze" in state["explanation"], state
assert "running Leads continue" in state["explanation"] and state["enrolments"][0]["eligible"], state
code, doc = console(grant("a7" * 16, {"op": "resume", "version": 3}))
assert code == 0 and read()["paused"] is None, doc
print("ok   - a pause holds new automatic starts, names its reason and keeps running work")

# The plan changes on develop: the enrolment drifts and enrolling the old release is refused.
open(work + "/openspec/changes/alpha/tasks.md", "a").write("- [ ] TASK-ALPHA-002 [standard] Two.\n")
subprocess.run(["git", "-C", work, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qam", "replan"],
               check=True)
state = read()
assert state["enrolments"][0]["why"]["code"] == "enrolment_drift", state["enrolments"]
code, doc = unchanged_by(lambda: console(grant("b8" * 16, {"op": "enrol", "version": 4, "target": "SPEC-ta",
                                                           "digest": digest})))
assert code == 1 and doc["error"]["code"] == "plan_changed", doc
print("ok   - a changed plan drifts the enrolment instead of carrying it over")

# Withdraw, then a cold read: the enrolment is history and the ticket is a candidate again.
code, doc = console(grant("c9" * 16, {"op": "withdraw", "version": 4, "target": "SPEC-ta"}))
assert code == 0 and doc["data"]["version"] == 5, doc
state = read()
assert state["enrolments"] == [] and state["withdrawn"][0]["revoked_reason"] == "withdrawn", state
assert [c["ticket"] for c in state["candidates"]] == ["SPEC-ta"], state
assert [a["op"] for a in state["audit"]][:3] == ["withdraw", "resume", "pause"], state["audit"]
assert all(a["via"] == "grant" for a in state["audit"]), state["audit"]
log = open(work + "/bd.log").read()
assert "nogg_release" not in log and "--status in_progress" not in log, "no release or claim is written"
print("ok   - a withdrawal is read back by a cold process and the audit names every act")

# Any bd user can write the metadata. A forged state (enabled, SPEC-ta enrolled with its real digest and
# plan commit, no signature), an edit of the signed one, and a replay of the older signed one with SPEC-ta
# still enrolled all read as unreadable, and nothing would start from them.
current = json.loads(stored())
key_hex = open(key_dir + "/signing.key").read().strip()
head = subprocess.run(["git", "-C", work, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
active = {"ticket": "SPEC-ta", "change": "alpha", "plan_commit": head, "tasks": ["TASK-ALPHA-001"], "digest": digest,
          "policy_version": 1, "enrolled_at": "2026-12-13T00:00:00Z", "revoked_at": None, "revoked_reason": None}
forged = dict(current, enrolments=[active])
forged.pop("signature")
for label, raw in (("forged", json.dumps(forged)), ("tampered", json.dumps(dict(forged, signature=current["signature"]))),
                   ("rolled back", enrolled_doc)):
    store(raw)
    state = read()
    assert state["state"] == "unreadable" and state["next"] is None and state["enrolments"] == [], (label, state)
    assert [c["check"] for c in state["checks"]] == ["readable"], (label, state["checks"])
store(json.dumps(current))
assert read()["state"] != "unreadable"
for path in (beads, work + "/bd.log"):
    assert key_hex not in open(path).read(), f"the signing key reached {path}"
assert key_hex not in json.dumps(run("api", "roadmap")[1])
print("ok   - forged, tampered and rolled-back automation metadata is unreadable; the key stays with nogg")
PY
)
