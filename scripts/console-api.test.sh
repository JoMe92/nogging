#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_watch_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_detail_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_routing_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_tickets_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_evidence_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_attention_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_usage_test.py"
out="$(./scripts/nogg api version)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["api_version"] == 1; assert 1 in d["data"]["supported"]; assert d["data"]["console_state_dir"].endswith("/.nogging/state/console")' "$out"
set +e
output="$(./scripts/nogg api frobnicate 2>&1)"
code=$?
set -e
[[ "$code" -eq 2 ]]
[[ -z "$output" ]]
# A session name claimed in the environment, without the ancestry proof, makes no class.
claimed="$(NOGG_SESSION_NAME=nogg-orchestrator-claimed ./scripts/nogg api caller </dev/null)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1])["data"]; assert d["class"] == "unknown", d; assert d["supervised"] is False, d' "$claimed"
echo "ok   - console API CLI contract"

# `nogg api watch` end to end in a temporary repository: with no herdr server it
# prints a herdr-down snapshot, starts no server, and exits 0 when stdin closes.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cwatch.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/stub" "$work/bin"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  printf '#!/bin/sh\nexport HERDR_STUB_DIR=%q\nexec %q "$@"\n' "$work/stub" "$here/fixtures/herdr/bin/herdr" >"$work/bin/herdr"
  chmod +x "$work/bin/herdr"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
work = Path(sys.argv[1])
config = json.loads((work / ".nogging/config.json").read_text())
config.update({"session_herdr_command": str(work / "bin/herdr"),
               "session_herdr_session": "cwatch", "session_repository_root": str(work),
               "session_state_dir": ".nogging/state/sessions"})
(work / ".nogging/config.json").write_text(json.dumps(config))
(work / ".nogging/state/sessions/lead-a.json").write_text(json.dumps({
    "name": "lead-a", "role": "lead", "bead_id": "SPEC-1", "state": "stopped",
    "started_at": "2026-12-08T10:00:00Z", "ended_at": "2099-01-01T00:00:00Z", "agent": "claude"}))
PY
  git init -q "$work"
  watch_out="$(cd "$work" && NOGGING_ROOT="$work" timeout 30 ./scripts/nogg api watch </dev/null)"
  python3 - "$watch_out" <<'PY'
import json, sys
events = [json.loads(line) for line in sys.argv[1].splitlines()]
assert [e["type"] for e in events] == ["snapshot"], events
data = events[0]["data"]
assert data["herdr_down"] is True, data
assert [s["name"] for s in data["groups"]["execution"]] == ["lead-a"], data
PY
  [[ ! -e "$work/stub/calls.log" ]] || ! grep -q ' server' "$work/stub/calls.log"
  [[ ! -e "$work/.nogging/state/herdr" ]]
)
echo "ok   - nogg api watch: herdr-down snapshot, no server started, exits on closed stdin"

# `nogg api sessions` with a large store of old terminal records (SPEC-oir9): only the recent
# record is listed and the call stays far inside the Console's 20 s limit, because an old
# record is dropped before any backend query and the liveness query runs once.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/csessions.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  git init -q "$work"
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
store = Path(sys.argv[1], ".nogging/state/sessions")
for i in range(1500):
    (store / f"old-{i}.json").write_text(json.dumps({
        "name": f"old-{i}", "role": "lead", "bead_id": f"SPEC-{i}", "state": "stopped",
        "backend": "tmux", "started_at": "2026-10-01T00:00:00Z", "ended_at": "2026-10-01T01:00:00Z"}))
(store / "recent.json").write_text(json.dumps({
    "name": "recent", "role": "lead", "bead_id": "SPEC-r", "state": "stopped", "backend": "tmux",
    "started_at": "2026-12-08T10:00:00Z", "ended_at": "2099-01-01T00:00:00Z"}))
PY
  start=$SECONDS
  out="$(cd "$work" && NOGGING_ROOT="$work" timeout 60 ./scripts/nogg api sessions </dev/null)"
  elapsed=$((SECONDS - start))
  (( elapsed < 10 )) || { echo "FAIL - nogg api sessions took ${elapsed}s with 1501 records"; exit 1; }
  python3 -c 'import json,sys; d=json.loads(sys.argv[1])["data"]; names=[s["name"] for g in d["groups"].values() for s in g]; assert names == ["recent"], names' "$out"
)
echo "ok   - nogg api sessions: 1501 records, only the recent one listed, inside the time budget"

# `nogg api routing` in a temporary repository without, with, and with an invalid routing file:
# each exits 0 with a data document; a missing model table leaves the rest of the document.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/crouting.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  cp "$here/../.nogging/model-selection.json" "$work/.nogging/"
  git init -q "$work"
  routing() { (cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api routing); }
  check() {  # status, expected role list or "-"
    python3 - "$1" "$2" "$3" <<'PY'
import json, sys
doc = json.loads(sys.argv[1])
data = doc["data"]
assert data["routing_file"]["status"] == sys.argv[2], data["routing_file"]
roles = sorted(data["roles"])
assert roles == ([] if sys.argv[3] == "-" else sys.argv[3].split(",")), roles
assert data["default_backend"], data
assert data["models"]["claude"]["standard"]["model"], data["models"]
PY
  }
  check "$(routing)" absent -
  printf '{"schema_version":1,"roles":{"lead":[{"agent":"codex"},{"agent":"claude"}]}}' >"$work/.nogging/agent-routing.json"
  check "$(routing)" present lead
  printf '{"schema_version":1,"roles":{"lead":[]}}' >"$work/.nogging/agent-routing.json"
  out="$(routing)"
  check "$out" invalid -
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["data"]["routing_file"]["error"]; assert ".nogging/agent-routing.json" in e and "/crouting." not in e, e' "$out"
  rm -- "$work/.nogging/model-selection.json"
  python3 -c 'import json,sys; d=json.loads(sys.argv[1])["data"]; assert d["models"] == {} and d["routing_file"]["status"] == "invalid", d' "$(routing)"
)
echo "ok   - nogg api routing: absent, present and invalid routing files, missing model table"

# `nogg api caller` on the real ancestry path: a session record whose PID and start time are
# this test's own wrapper shell, and `nogg api caller` started as its child. The orchestrator
# class needs role, profile, the lifted floor and this checkout's orchestrator name; a session
# started inside another session's process tree is ambiguous and makes no class.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  base="$(mktemp -d /tmp/ccaller.XXXXXX)"
  trap 'rm -r -- "$base"' EXIT
  work="$base/orchrepo"
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  git init -q "$work"
  export CALLER_WORK="$work"
  # record <file> <pid> <name> <role> <profile> <floor_lifted>: a running tmux session record
  # proven by <pid> and its start time.
  record() {
    python3 - "$@" <<'PY'
import json, os, sys
from pathlib import Path
file, pid, name, role, profile, lifted = sys.argv[1:]
start = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[19]
Path(os.environ["CALLER_WORK"], ".nogging/state/sessions", file).write_text(json.dumps({
    "name": name, "role": role, "profile": profile, "floor_lifted": lifted == "true",
    "state": "running", "backend": "tmux", "session_pid": int(pid), "session_pid_start": start,
    "started_at": "2026-12-10T12:00:00Z"}))
PY
  }
  export -f record
  caller_class() {  # the class `nogg api caller` reports, run as a child of the calling shell
    (cd "$CALLER_WORK" && NOGGING_ROOT="$CALLER_WORK" ./scripts/nogg api caller </dev/null) \
      | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print(d["class"], d["supervised"])'
  }
  export -f caller_class
  clear() { rm -f -- "$work"/.nogging/state/sessions/*.json; }

  got="$(bash -c 'record a.json $$ nogg-orchestrator-orchrepo orchestrator orchestrator true; caller_class')"
  [[ "$got" == "orchestrator True" ]] || { echo "FAIL - orchestrator class: $got"; exit 1; }
  clear
  got="$(bash -c 'record a.json $$ nogg-orchestrator-orchrepo orchestrator restricted false; caller_class')"
  [[ "$got" == "session True" ]] || { echo "FAIL - orchestrator role without its profile: $got"; exit 1; }
  clear
  got="$(bash -c 'record a.json $$ nogg-orchestrator-otherrepo orchestrator orchestrator true; caller_class')"
  [[ "$got" == "session True" ]] || { echo "FAIL - another checkout's orchestrator name: $got"; exit 1; }
  clear
  got="$(bash -c 'record a.json $$ sf-lead-spec-x-1 lead restricted false; caller_class')"
  [[ "$got" == "session True" ]] || { echo "FAIL - a Lead: $got"; exit 1; }
  clear
  # A Lead inside the orchestrator's process tree: both records are proven; the orchestrator's
  # sorts first in the store, and still no class is made.
  got="$(bash -c 'record a-orch.json $$ nogg-orchestrator-orchrepo orchestrator orchestrator true
                  bash -c "record b-lead.json \$\$ sf-lead-spec-x-1 lead restricted false; caller_class"')"
  [[ "$got" == "unknown False" ]] || { echo "FAIL - a Lead under the orchestrator: $got"; exit 1; }
  clear
  # A record of a process that is not an ancestor proves nothing.
  tail -f /dev/null & other=$!
  record a.json "$other" nogg-orchestrator-orchrepo orchestrator orchestrator true
  got="$(caller_class)"
  kill "$other"
  [[ "$got" == "unknown False" ]] || { echo "FAIL - a record of a foreign process: $got"; exit 1; }
)
echo "ok   - nogg api caller: orchestrator, session and ambiguous classes on the real ancestry path"
# `nogg api tickets|ticket|roadmap` in a temporary repository with a stub `bd` (TASK-TKT-001): the
# documents satisfy their schemas, every `bd` call is read-only with Dolt auto-start off, a Dolt that is
# down is `beads_unavailable` and changes nothing, and an unknown ticket is an error.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/ctickets.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin" "$work/openspec/changes/board-filters"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  printf '## Why\n\nThe board needs filters. More.\n' >"$work/openspec/changes/board-filters/proposal.md"
  printf -- '- [ ] TASK-BF-001 [standard] Filters narrow the board.\n' >"$work/openspec/changes/board-filters/tasks.md"
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s|%s\n' "${BEADS_DOLT_AUTO_START-unset}" "$*" >>"$STUB_LOG"
[[ -z "${STUB_DOWN-}" ]] || { echo "dial tcp 127.0.0.1:3307: connect: connection refused" >&2; exit 1; }
[[ "$1" == "--readonly" && "$2" == "--sandbox" ]] || { echo "unexpected: $*" >&2; exit 3; }
case "$3" in
  list) cat "$STUB_BEADS" ;;
  ready) echo '[{"id":"SPEC-ab12"}]' ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
  chmod +x "$work/bin/bd"
  cat >"$work/beads.json" <<'JSON'
[{"id":"SPEC-ab12","title":"A human ticket","status":"open","priority":2,"issue_type":"feature","owner":"someone@example.org","created_by":"Some Person","notes":"mail someone@example.org","labels":["nogg:change:board-filters"]},
 {"id":"SPEC-e001","title":"TASK-BF-001: first","status":"in_progress","priority":2,"issue_type":"task","assignee":"Some Person","labels":["openspec:change:board-filters","openspec:task:TASK-BF-001"]}]
JSON
  git init -q "$work"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH"
  api() { (cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api "$@"); }
  python3 - "$here" "$(api tickets)" "$(api ticket SPEC-ab12)" "$(api roadmap)" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
for verb, raw in zip(("tickets", "ticket", "roadmap"), sys.argv[2:]):
    schema = json.loads((here.parent / f"schemas/console-api/v1/{verb}.schema.json").read_text())
    doc = json.loads(raw)
    assert "error" not in doc, doc
    assert helpers.validate_subset(doc, schema, schema), (verb, raw)
    assert "someone@example.org" not in raw and "Some Person" not in raw, raw
ticket = json.loads(sys.argv[3])["data"]
assert ticket["stage"] == "none" and "<address>" in ticket["notes"], ticket
assert [c["name"] for c in json.loads(sys.argv[4])["data"]["changes"]] == ["board-filters"]
PY
  grep -q . "$work/bd.log"
  ! grep -v '^0|--readonly --sandbox ' "$work/bd.log"
  : >"$work/bd.log"
  before="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)"
  set +e
  out="$(STUB_DOWN=1 api tickets)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]]
  python3 -c 'import json,sys; assert json.loads(sys.argv[1])["error"]["code"] == "beads_unavailable", sys.argv[1]' "$out"
  [[ "$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)" == "$before" ]]
  ! grep -q -e 'dolt' "$work/bd.log"
  set +e
  out="$(api ticket SPEC-nope)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]]
  python3 -c 'import json,sys; assert json.loads(sys.argv[1])["error"]["code"] == "unknown_ticket", sys.argv[1]' "$out"
  set +e
  out="$(api ticket 2>&1)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]]
  python3 -c 'import json,sys; assert "error" in json.loads(sys.argv[1]), sys.argv[1]' "$out"
)
echo "ok   - nogg api tickets, ticket, roadmap: schemas, read-only bd, beads_unavailable, unknown ticket"
# `nogg api attention` in a temporary repository with a stub `bd` (TASK-CKP-001): one valid document, a
# blocked Bead and an unsigned report listed, every `bd` call read-only, and nothing in the repository
# or in Beads changed. With no `origin/develop` the sync section is unavailable and the rest answers.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cattention.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin" "$work/openspec/changes/board-filters" "$work/docs/acceptance"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  printf '## Why\n\nThe board needs filters.\n' >"$work/openspec/changes/board-filters/proposal.md"
  printf -- '- [ ] TASK-BF-001 [standard] Filters narrow the board.\n' >"$work/openspec/changes/board-filters/tasks.md"
  printf '# Acceptance\n\nSigned-off-by:\n' >"$work/docs/acceptance/2026-12-12-board-filters.md"
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s|%s\n' "${BEADS_DOLT_AUTO_START-unset}" "$*" >>"$STUB_LOG"
[[ "$1" == "--readonly" && "$2" == "--sandbox" && "$3" == "list" ]] || { echo "unexpected: $*" >&2; exit 3; }
cat "$STUB_BEADS"
STUB
  chmod +x "$work/bin/bd"
  cat >"$work/beads.json" <<'JSON'
[{"id":"SPEC-bb01","title":"A blocked Bead","status":"blocked","owner":"someone@example.org","created_by":"Some Person","labels":["discovery"]}]
JSON
  git init -q "$work"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)"
  out="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api attention)"
  python3 - "$here" "$out" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/attention.schema.json").read_text())
doc = json.loads(sys.argv[2])
assert "error" not in doc, doc
assert helpers.validate_subset(doc, schema, schema), sys.argv[2]
data = doc["data"]
assert [(i["kind"], i["ref"]) for i in data["items"]] == [
    ("discovery-blocking", "SPEC-bb01"), ("acceptance-unsigned", "2026-12-12-board-filters.md")], data["items"]
assert data["sections"]["sync"]["state"] == "unavailable" and data["sections"]["beads"]["state"] == "ok", data["sections"]
assert "someone@example.org" not in sys.argv[2] and "Some Person" not in sys.argv[2]
PY
  ! grep -v '^0|--readonly --sandbox ' "$work/bd.log"
  [[ "$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)" == "$before" ]]
)
echo "ok   - nogg api attention: schema, listed items, read-only bd, repository unchanged"
# `nogg api usage` in a temporary repository with empty provider caches (TASK-CKP-003): one valid
# document, every harness said as it is (never zero), no provider started (`agy`, `pi` and `curl`
# are stubs that record a call and fail), and nothing in the repository changed.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cusage.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin" "$work/cache" "$work/codex" "$work/home"
  cp "$here/nogg" "$here/nogg_usage.py" "$here/nogg_usage_zai.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  for tool in agy pi curl; do
    printf '#!/bin/sh\necho "%s $*" >>"$STUB_LOG"\nexit 9\n' "$tool" >"$work/bin/$tool"
    chmod +x "$work/bin/$tool"
  done
  git init -q "$work"
  export STUB_LOG="$work/probe.log" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name probe.log -print | sort | xargs sha256sum)"
  out="$(cd "$work" && HOME="$work/home" XDG_CACHE_HOME="$work/cache" CODEX_HOME="$work/codex" NOGGING_ROOT="$work" ./scripts/nogg api usage)"
  python3 - "$here" "$out" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/usage.schema.json").read_text())
doc = json.loads(sys.argv[2])
assert "error" not in doc, doc
assert helpers.validate_subset(doc, schema, schema), sys.argv[2]
states = {h["harness"]: h["state"] for h in doc["data"]["quota"]["harnesses"]}
assert states["claude"] == "unknown" and states["codex"] == "unknown", states
assert states["pi"] == "not_sampled" and states["antigravity"] == "not_sampled", states
for h in doc["data"]["quota"]["harnesses"]:
    assert all(w["used_percent"] is None for w in h["windows"]), h
assert doc["data"]["tokens"]["state"] == "unavailable", doc["data"]["tokens"]
PY
  [[ ! -e "$work/probe.log" ]]
  [[ "$(cd "$work" && find . -path ./.git -prune -o -type f ! -name probe.log -print | sort | xargs sha256sum)" == "$before" ]]
)
echo "ok   - nogg api usage: schema, unknown is not zero, nothing probed, repository unchanged"
