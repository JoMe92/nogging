#!/usr/bin/env bash
# `nogg roadmap conflict` (console-flow-and-graph TASK-CFG-002, medium): in a temporary repository with
# a stateful stub `bd` on PATH, an operator's `add` writes one plan record, the same pair again writes
# nothing, `list` and `remove` read and change that record, a caller that is neither the operator nor a
# planning session is refused with `not_allowed` and writes nothing, and `nogg api roadmap` keeps the plan
# record out of its changes. The operator-terminal test needs a login terminal, so the one in-process case
# loads scripts/nogg and answers the caller facts.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/croadmap.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/bin" "$work/.nogging/state/sessions" "$work/openspec/changes/alpha"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$root/package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
  printf '## Why\n\nAlpha.\n' >"$work/openspec/changes/alpha/proposal.md"
  printf -- '- [ ] TASK-A-001 [standard] Alpha one.\n' >"$work/openspec/changes/alpha/tasks.md"
  printf '[]\n' >"$work/beads.json"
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
    print("[]")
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
  git init -q "$work"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH" NOGGING_ROOT="$work"
  : >"$STUB_LOG"
  nogg() { (cd "$work" && ./scripts/nogg "$@" </dev/null); }

  # Not the operator and not a planning session: refused, nothing written, `list` still reads.
  set +e
  out="$(nogg roadmap conflict add alpha beta --reason x)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]]
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "not_allowed", e' "$out"
  python3 -c 'import json; assert json.load(open("'"$STUB_BEADS"'")) == []'
  out="$(nogg roadmap conflict list)"
  python3 -c 'import json,sys; d=json.loads(sys.argv[1])["data"]; assert d == {"version": 0, "conflicts": []}, d' "$out"
  echo "ok   - nogg roadmap conflict: a caller without the operator terminal is refused, list reads"

  # The operator: the caller facts are answered in-process (a login terminal cannot be faked).
  python3 - "$work" "$here/nogg" <<'PY'
import contextlib, io, json, sys
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch

work, nogg = sys.argv[1], sys.argv[2]
m = SourceFileLoader("nogg_roadmap_cli", nogg).load_module()
beads = work + "/beads.json"

def run(action, **fields):
    out = io.StringIO()
    args = SimpleNamespace(**{"conflict_action": action, "a": None, "b": None, "reason": None, **fields})
    with patch.object(m, "console_caller_facts", lambda records: (None, None, False)), contextlib.redirect_stdout(out):
        code = m.console_roadmap_command(args)
    return code, json.loads(out.getvalue())

code, doc = run("add", a="beta", b="alpha", reason="both rewrite the router")
assert code == 0 and doc["data"]["result"] == "added" and doc["data"]["version"] == 1, doc
rows = json.load(open(beads))
assert len(rows) == 1 and rows[0]["labels"] == ["nogging:roadmap-plan"] and rows[0]["issue_type"] == "chore", rows
assert rows[0]["status"] == "deferred", rows
log = open(work + "/bd.log").read()
code, doc = run("add", a="alpha", b="beta", reason="a different reason")
assert code == 0 and doc["data"]["result"] == "unchanged" and doc["data"]["conflict"]["reason"] == "both rewrite the router", doc
assert json.load(open(beads)) == rows, "a second add of the same pair changes nothing"
after = open(work + "/bd.log").read()[len(log):]
assert "create" not in after and "update" not in after, after
code, doc = run("add", a="alpha", b="gamma", reason="x" * 300)
assert code == 0 and len(doc["data"]["conflict"]["reason"]) == 200 and doc["data"]["version"] == 2, doc
assert len(json.load(open(beads))) == 1, "the plan record is created once"
code, doc = run("list")
assert [c["changes"] for c in doc["data"]["conflicts"]] == [["alpha", "beta"], ["alpha", "gamma"]], doc
code, doc = run("remove", a="gamma", b="alpha")
assert code == 0 and doc["data"]["result"] == "removed" and doc["data"]["version"] == 3, doc
code, doc = run("add", a="alpha", b="alpha", reason="x")
assert code == 1 and doc["error"]["code"] == "usage", doc
PY
  echo "ok   - nogg roadmap conflict: add creates one plan record once, a repeat changes nothing, remove and list"

  # The plan record is not a change or a count on the Roadmap, and the conflict shows in `order`.
  api_out="$(nogg api roadmap)"
  python3 - "$api_out" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert [c["name"] for c in data["changes"]] == ["alpha"], data["changes"]
order = data["order"]
assert order["version"] == 3 and order["steps"] == [{"step": 1, "changes": [{"name": "alpha", "placement": "suggested"}]}], order
assert order["conflicts"] == [], "a conflict with a change that is not open is kept but not shown"
PY
  echo "ok   - nogg api roadmap: the plan record is no change, order is present"

  # TASK-WDT-001: the Roadmap and a linked ticket count the same exact pairs from one tracker read.
  # One exact closed task, one foreign match and one duplicate mapping show one of three closed.
  printf -- '- [x] TASK-A-001 [standard] Exact.\n- [x] TASK-A-002 [standard] Foreign.\n- [ ] TASK-A-003 [standard] Duplicate.\n' \
    >"$work/openspec/changes/alpha/tasks.md"
  python3 - "$STUB_BEADS" <<'PY'
import json, sys
def row(identifier, status, labels):
    return {"id": identifier, "title": identifier, "status": status, "issue_type": "task", "labels": labels,
            "created_at": "2026-12-11T10:00:00Z", "updated_at": "2026-12-11T10:00:00Z"}
rows = json.load(open(sys.argv[1]))
rows += [row("SPEC-lnk", "open", ["nogg:change:alpha"]),
         row("SPEC-a1", "closed", ["openspec:change:alpha", "openspec:task:TASK-A-001"]),
         row("SPEC-a2", "closed", ["openspec:change:beta", "openspec:task:TASK-A-002"]),
         row("SPEC-a3", "open", ["openspec:change:alpha", "openspec:task:TASK-A-003"]),
         row("SPEC-a4", "closed", ["openspec:change:alpha", "openspec:task:TASK-A-003"])]
json.dump(rows, open(sys.argv[1], "w"))
PY
  before="$(sha256sum "$STUB_BEADS")"
  roadmap_out="$(nogg api roadmap)"
  ticket_out="$(nogg api ticket SPEC-lnk)"
  [[ "$before" == "$(sha256sum "$STUB_BEADS")" ]] || { echo "FAIL - progress read changed the tracker"; exit 1; }
  python3 - "$roadmap_out" "$ticket_out" <<'PY'
import json, sys
change = next(c for c in json.loads(sys.argv[1])["data"]["changes"] if c["name"] == "alpha")
plan = json.loads(sys.argv[2])["data"]["plan"]
assert (change["tasks_done"], change["tasks_total"], change["tasks_unresolved"], change["state"]) == (1, 3, 2, "open"), change
assert [t["unresolved"] for t in change["tasks"]] == [None, "foreign", "duplicate"], change["tasks"]
assert all(t["bead_id"] is None for t in change["tasks"][1:]), "no candidate is picked"
for key in ("tasks_done", "tasks_total", "tasks_unresolved"):
    assert plan[key] == change[key], (key, plan, change)
assert [t["unresolved"] for t in plan["tasks"]] == [t["unresolved"] for t in change["tasks"]]
PY
  echo "ok   - nogg api roadmap and ticket: one of three closed, two unresolved, same count, no write"

  # architecture-improvements-2 Decision 5: one Roadmap call reads every change's planning time from
  # one history process, with the answer `git log -1` gives per change (a merge and a change without
  # history included).
  for name in beta gamma delta; do
    mkdir -p "$work/openspec/changes/$name"
    printf '## Why\n\n%s.\n' "$name" >"$work/openspec/changes/$name/proposal.md"
    printf -- '- [ ] TASK-%s-001 [standard] One.\n' "${name^^}" >"$work/openspec/changes/$name/tasks.md"
  done
  g() { git -C "$work" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false "$@"; }
  g add openspec/changes/alpha openspec/changes/beta
  GIT_COMMITTER_DATE="2026-12-01T10:00:00Z" g commit -q -m alpha-beta
  g checkout -q -b side
  printf 'side\n' >>"$work/openspec/changes/beta/proposal.md"
  g add openspec/changes/beta
  GIT_COMMITTER_DATE="2026-12-03T10:00:00Z" g commit -q -m side-beta
  g checkout -q -
  g add openspec/changes/gamma
  GIT_COMMITTER_DATE="2026-12-02T10:00:00Z" g commit -q -m gamma
  GIT_COMMITTER_DATE="2026-12-04T10:00:00Z" g merge -q --no-ff -m merge side
  real_git="$(command -v git)"
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >>"%s"\nexec "%s" "$@"\n' "$work/git.log" "$real_git" >"$work/bin/git"
  chmod +x "$work/bin/git"
  : >"$work/git.log"
  roadmap_out="$(nogg api roadmap)"
  rm "$work/bin/git"
  python3 - "$roadmap_out" "$work" <<'PY'
import json, subprocess, sys
data, work = json.loads(sys.argv[1])["data"], sys.argv[2]
calls = [row for row in open(work + "/git.log").read().splitlines() if " log " in f" {row} "]
assert len(calls) == 1 and "openspec/changes" in calls[0], calls
for change in data["changes"]:
    one = subprocess.run(["git", "-C", work, "log", "-1", "--format=%cI", "--", f"openspec/changes/{change['name']}"],
                         capture_output=True, text=True, check=True).stdout.strip() or None
    assert (change["planned_at"] is None) == (one is None), (change["name"], change["planned_at"], one)
    if one:
        from datetime import datetime
        assert datetime.fromisoformat(change["planned_at"].replace("Z", "+00:00")) == datetime.fromisoformat(one), (change, one)
names = {c["name"]: c["planned_at"] for c in data["changes"]}
assert names["delta"] is None and names["beta"] == "2026-12-03T10:00:00Z", names
PY
  echo "ok   - nogg api roadmap: one history process, the same planning time per change"
)
