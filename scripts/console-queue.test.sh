#!/usr/bin/env bash
# The execution queue (console-product-workspace TASK-NCW-026, medium): in a temporary repository with a
# stateful stub `bd` on PATH, `nogg api roadmap` explains the queue, a caller that is neither the operator
# nor a Console grant is refused and writes nothing, the operator adopts the previewed revision and moves
# an eligible change, a stale queue version and a changed roadmap are refused without a write, the
# roadmap's own writes keep the queue value, and a cold process reads the same order back. The operator
# terminal cannot be faked, so the write cases load scripts/nogg in-process and answer the caller facts.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cqueue.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/bin" "$work/.nogging/state/sessions"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$root/package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
  for change in alpha beta gamma; do
    mkdir -p "$work/openspec/changes/$change"
    printf '## Why\n\n%s.\n' "$change" >"$work/openspec/changes/$change/proposal.md"
    printf -- '- [ ] TASK-%s-001 [standard] One.\n' "${change^^}" >"$work/openspec/changes/$change/tasks.md"
  done
  python3 - "$work/beads.json" <<'PY'
import json, sys
def row(identifier, labels, status="open", deps=(), **extra):
    return {"id": identifier, "title": identifier, "status": status, "issue_type": "task", "priority": 2,
            "labels": labels, "created_at": "2026-12-11T10:00:00Z", "updated_at": "2026-12-11T10:00:00Z",
            "dependencies": [{"depends_on_id": d, "type": "blocks"} for d in deps], "metadata": {}, **extra}
rows = []
for change, upper in (("alpha", "ALPHA"), ("beta", "BETA"), ("gamma", "GAMMA")):
    rows.append(row(f"SPEC-t{change[0]}", [f"nogg:change:{change}"], priority=0 if change == "gamma" else 2,
                    metadata={"nogg_release": {"at": "2026-12-11T09:00:00Z"}, "nogg_rank": {"alpha": 3, "beta": 2, "gamma": 1}[change]}))
    rows.append(row(f"SPEC-{change[0]}1", [f"openspec:change:{change}", f"openspec:task:TASK-{upper}-001"],
                    deps=["SPEC-a1"] if change == "gamma" else ()))
json.dump(rows, open(sys.argv[1], "w"))
PY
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
    status = {r["id"]: r["status"] for r in rows}
    print(json.dumps([{"id": r["id"]} for r in rows if r["status"] == "open" and any(l.startswith("openspec:task:") for l in r["labels"])
                      and all(status.get(d["depends_on_id"]) == "closed" for d in r.get("dependencies", []))]))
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
  git init -q -b develop "$work"
  git -C "$work" -c user.name=t -c user.email=t@example.invalid add openspec
  git -C "$work" -c user.name=t -c user.email=t@example.invalid commit -q -m "plan"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH" NOGGING_ROOT="$work"
  : >"$STUB_LOG"
  nogg() { (cd "$work" && ./scripts/nogg "$@" </dev/null); }

  # Before adoption nothing is eligible; the preview is the diff to the roadmap's order.
  python3 - "$(nogg api roadmap)" <<'PY'
import json, sys
queue = json.loads(sys.argv[1])["data"]["queue"]
assert queue["version"] == 0 and queue["next"] is None, queue
assert queue["revision"]["adopted"] is None and queue["revision"]["roadmap_version"] == 0, queue["revision"]
assert queue["revision"]["diff"] == [{"change": "alpha", "adopted": None, "proposed": 1},
                                     {"change": "beta", "adopted": None, "proposed": 1},
                                     {"change": "gamma", "adopted": None, "proposed": 2}], queue["revision"]
assert queue["explanation"].startswith("Nothing is eligible yet"), queue["explanation"]
PY
  echo "ok   - nogg api roadmap: the queue is explained and nothing is eligible before adoption"

  # Not the operator and no grant: refused, nothing written.
  set +e
  out="$(nogg ticket queue --adopt 0 --version 0)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]]
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "not_allowed", e' "$out"
  ! grep -q '^create\|^update' "$STUB_LOG"
  echo "ok   - nogg ticket queue: a caller without the operator terminal or a grant is refused"

  python3 - "$work" "$here/nogg" <<'PY'
import contextlib, io, json, subprocess, sys
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch

work, nogg = sys.argv[1], sys.argv[2]
m = SourceFileLoader("nogg_queue_cli", nogg).load_module()
beads = work + "/beads.json"

def call(fn, args):
    out = io.StringIO()
    with patch.object(m, "console_caller_facts", lambda records: (None, None, False)), contextlib.redirect_stdout(out):
        code = fn(args)
    return code, json.loads(out.getvalue())

def queue(**fields):
    base = {"verb": "queue", "ticket": None, "grant": None, "adopt": None, "move": None, "top": False,
            "before": None, "after": None, "queue_version": None}
    return call(m.console_ticket_command, SimpleNamespace(**{**base, **fields}))

def read():
    done = subprocess.run([work + "/scripts/nogg", "api", "roadmap"], cwd=work, capture_output=True, text=True,
                          stdin=subprocess.DEVNULL, check=True)
    return json.loads(done.stdout)["data"]["queue"]

def unchanged_by(fn):
    before = open(beads).read()
    result = fn()
    assert open(beads).read() == before, "a refused write changed the tracker"
    return result

# A stale preview: the queue version or the roadmap version moved on.
code, doc = unchanged_by(lambda: queue(adopt="0", queue_version="3"))
assert code == 1 and doc["error"]["code"] == "queue_changed", doc
code, doc = unchanged_by(lambda: queue(adopt="7", queue_version="0"))
assert code == 1 and doc["error"]["code"] == "plan_changed", doc
code, doc = queue(adopt="0", queue_version="0")
assert code == 0 and doc["data"]["result"] == "adopted" and doc["data"]["version"] == 1, doc
rows = json.load(open(beads))
plan = [r for r in rows if "nogging:roadmap-plan" in r["labels"]]
assert len(plan) == 1 and plan[0]["status"] == "deferred" and set(plan[0]["metadata"]) == {"nogg_queue"}, plan
ranks = {r["id"]: r["metadata"].get("nogg_rank") for r in rows if r["id"].startswith("SPEC-t")}
assert ranks == {"SPEC-ta": 3, "SPEC-tb": 2, "SPEC-tg": 1}, "the Board rank is never written"

# A cold process reads the adopted queue: gamma (P0) waits on alpha, alpha and beta are eligible.
state = read()
groups = {g["group"]: [i["change"] for i in g["items"]] for g in state["groups"]}
assert groups == {"running": [], "eligible": ["alpha", "beta"], "waiting": ["gamma"], "unreleased": []}, groups
assert state["revision"]["current"] and state["next"] == "alpha", state

# Move beta first; a repeat with the old version is stale; a move of the waiting change is refused.
code, doc = queue(move="beta", top=True, queue_version="1")
assert code == 0 and doc["data"]["peers"] == ["beta", "alpha"] and doc["data"]["version"] == 2, doc
code, doc = unchanged_by(lambda: queue(move="alpha", top=True, queue_version="1"))
assert code == 1 and doc["error"]["code"] == "queue_changed", doc
code, doc = unchanged_by(lambda: queue(move="gamma", before="beta", queue_version="2"))
assert code == 1 and doc["error"]["code"] == "not_eligible" and "waits on alpha" in doc["error"]["message"], doc
code, doc = unchanged_by(lambda: queue(move="beta", queue_version="2"))
assert code == 1 and doc["error"]["code"] == "usage", doc

# The roadmap changes after adoption: a recorded conflict bumps its version and keeps the queue value.
code, doc = call(m.console_roadmap_command, SimpleNamespace(conflict_action="add", a="alpha", b="beta", reason="one router"))
assert code == 0 and doc["data"]["version"] == 1, doc
rows = json.load(open(beads))
assert set(next(r for r in rows if r["id"] == "SPEC-plan")["metadata"]) == {"nogg_queue", "nogg_roadmap"}, rows
state = read()
assert state["version"] == 2 and not state["revision"]["current"] and state["revision"]["roadmap_version"] == 1, state["revision"]
assert [i["change"] for i in state["groups"][1]["items"]] == ["beta", "alpha"], "a cold read keeps the owner's order"
code, doc = queue(adopt="1", queue_version="2")
assert code == 0 and doc["data"]["result"] == "adopted" and doc["data"]["version"] == 3, doc
assert read()["revision"]["current"]
PY
  echo "ok   - nogg ticket queue: adopt, move, stale versions, a changed roadmap and a cold read"
)
