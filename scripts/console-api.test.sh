#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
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

# `nogg api insights` reads Beads read-only and writes only the private root-date cache.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT|XDG_CACHE_HOME) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cinsights.XXXXXX)"
  cache="$(mktemp -d /tmp/cinsights-cache.XXXXXX)"
  trap 'rm -r -- "$work" "$cache"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin"
  cp "$here/nogg" "$work/scripts/nogg"
  cp "$here/../package.json" "$work/package.json"
  ln -s "$here/lib" "$work/scripts/lib"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  cat >"$work/bin/bd" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >>"$BD_CALLS"
case "$*" in
  *--readonly*--sandbox*list*) cat "$BEADS_FIXTURE" ;;
  *) exit 2 ;;
esac
SH
  chmod +x "$work/bin/bd"
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
work = Path(sys.argv[1])
config = json.loads((work / ".nogging/config.json").read_text())
config["beads_command"] = str(work / "bin/bd")
(work / ".nogging/config.json").write_text(json.dumps(config))
(work / "beads.json").write_text(json.dumps([{
    "id": "SPEC-ab12", "status": "closed", "labels": ["openspec:change:sample"],
    "created_at": "2026-12-10T09:00:00Z", "started_at": "2026-12-11T09:00:00Z",
    "closed_at": "2026-12-12T09:00:00Z", "owner": "Must not escape"}]))
PY
  git -C "$work" init -q
  git -C "$work" -c user.name=Tester -c user.email=test@example.org commit --allow-empty -qm seed
  mkdir -p "$work/src"
  printf 'one\ntwo\n' >"$work/src/sample.py"
  git -C "$work" add src/sample.py
  git -C "$work" -c user.name=Tester -c user.email=test@example.org commit -qm 'feat: sample [SPEC-ab12]'
  export PATH="$work/bin:$PATH" NOGGING_ROOT="$work" XDG_CACHE_HOME="$cache"
  export BEADS_FIXTURE="$work/beads.json" BD_CALLS="$cache/bd-calls.txt"
  before="$(git -C "$work" status --porcelain --untracked-files=all)"
  out="$(cd "$work" && ./scripts/nogg api insights </dev/null)"
  again="$(cd "$work" && ./scripts/nogg api insights </dev/null)"
  after="$(git -C "$work" status --porcelain --untracked-files=all)"
  [[ "$before" == "$after" ]]
  python3 - "$out" "$again" "$BD_CALLS" <<'PY'
import json, sys
doc = json.loads(sys.argv[1]); data = doc["data"]
again = json.loads(sys.argv[2]); history = again["data"]["usage_history"]
assert doc["api_version"] == 1
assert set(data["work"]["ranges"]) == {"30d", "90d", "all"}
assert data["work"]["ranges"]["all"]["by_change"]["rows"] == [{"change": "sample", "closed": 1}]
assert "Must not escape" not in json.dumps(data)
assert history["commits"]["state"] == "fresh" and history["commits"]["counted"] == 2, history["commits"]
assert any(row["beads"] == ["SPEC-ab12"] for row in history["commits"]["rows"])
calls = open(sys.argv[3]).read().splitlines()
assert len(calls) == 2 and all("--readonly" in call and "--sandbox" in call for call in calls), calls
PY
  cache_file="$(find "$cache/nogging/console-insights" -type f -name root.json -print -quit)"
  [[ -n "$cache_file" ]]
  [[ "$(stat -c '%a' "$cache_file")" == 600 ]]
  git_cache="$(find "$cache/nogging/console-insights" -type f -name git.json -print -quit)"
  [[ -n "$git_cache" ]]
  [[ "$(stat -c '%a' "$git_cache")" == 600 ]]
  ! rg -q 'Tester|test@example.org|author' "$git_cache"
)
echo "ok   - nogg api insights: two reads resume cached history, allow-listed facts, private-only cache writes"

# `nogg api work-record <id>` lists a Bead's commits with their lines; a malformed id starts nothing.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT|XDG_CACHE_HOME) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cworkrec.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/bin" "$work/src"
  cp "$here/nogg" "$work/scripts/nogg"
  cp "$here/../package.json" "$work/package.json"
  ln -s "$here/lib" "$work/scripts/lib"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  mkdir -p "$work/.nogging"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"$BD_CALLS"\nexit 2\n' >"$work/bin/bd"
  chmod +x "$work/bin/bd"
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
work = Path(sys.argv[1])
config = json.loads((work / ".nogging/config.json").read_text())
config["beads_command"] = str(work / "bin/bd")
(work / ".nogging/config.json").write_text(json.dumps(config))
PY
  git -C "$work" init -q
  printf 'a\nb\n' >"$work/src/one.py"
  git -C "$work" add src/one.py
  GIT_AUTHOR_DATE=2026-12-13T10:00:00Z GIT_COMMITTER_DATE=2026-12-13T10:00:00Z git -C "$work" -c user.name=Tester -c user.email=test@example.org commit -qm "feat: one [SPEC-ab12]"
  printf 'c\n' >"$work/src/two.py"
  git -C "$work" add src/two.py
  GIT_AUTHOR_DATE=2026-12-13T11:00:00Z GIT_COMMITTER_DATE=2026-12-13T11:00:00Z git -C "$work" -c user.name=Tester -c user.email=test@example.org commit -qm "fix: two by test@example.org [SPEC-ab12]"
  export PATH="$work/bin:$PATH" NOGGING_ROOT="$work" XDG_CACHE_HOME="$work/.cache" BD_CALLS="$work/bd-calls.txt"
  out="$(cd "$work" && ./scripts/nogg api work-record SPEC-ab12 </dev/null)"
  code=0
  bad="$(cd "$work" && ./scripts/nogg api work-record '../x' </dev/null)" || code=$?
  [[ "$code" == 1 ]]
  [[ ! -e "$BD_CALLS" ]]
  python3 - "$out" "$bad" "$here/lib" "$here/../schemas/console-api/v1/work-record.schema.json" <<'PY'
import json, sys
sys.path.insert(0, sys.argv[3])
from console_api_test import validate_subset
schema = json.load(open(sys.argv[4]))
doc = json.loads(sys.argv[1])
assert validate_subset(doc, schema, schema), doc
commits = doc["data"]["commits"]
assert [c["subject"] for c in commits["items"]] == ["feat: one [SPEC-ab12]", "fix: two by <address> [SPEC-ab12]"], commits
assert commits["totals"]["commits"] == 2 and commits["totals"]["production_lines"] == 3, commits
assert json.loads(sys.argv[2])["error"]["code"] == "unknown_ticket"
PY
)
echo "ok   - nogg api work-record: two commits with lines, valid document; a malformed id starts nothing"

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
  # A stub tmux that logs each call and knows no session (TASK-AIN-001).
  printf '#!/bin/sh\necho "$*" >>%q\nexit 1\n' "$work/tmux.log" >"$work/bin/tmux"
  chmod +x "$work/bin/tmux"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
work = Path(sys.argv[1])
config = json.loads((work / ".nogging/config.json").read_text())
for name in ("lead-b", "lead-c"):
    (work / ".nogging/state/sessions" / f"{name}.json").write_text(json.dumps({
        "name": name, "role": "lead", "bead_id": "SPEC-2", "state": "running",
        "started_at": "2026-12-08T10:00:00Z", "agent": "claude"}))
config.update({"session_herdr_command": str(work / "bin/herdr"), "session_tmux_command": str(work / "bin/tmux"),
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
assert sorted(s["name"] for s in data["groups"]["execution"]) == ["lead-a", "lead-b", "lead-c"], data
PY
  # One snapshot, one liveness read: tmux lists its sessions once, not once per session.
  [[ "$(grep -c 'list-sessions' "$work/tmux.log")" == 1 ]] || { cat "$work/tmux.log"; exit 1; }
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
  python3 - "$work/.nogging/config.json" <<'CFG'
import json, sys
path = sys.argv[1]
config = json.load(open(path))
config["agent_routing_file"] = ".nogging/agent-routing.json"
json.dump(config, open(path, "w"))
CFG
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

# `nogg api capabilities` in a temporary repository: every agent's version-2 answer under the
# default profile, valid against its schema; a broken profile is that agent's error, exit 0.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/ccaps.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/.pi/extensions"
  cp "$here/nogg" "$here/nogg_usage.py" "$here/openspec-sandbox" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  cp -r "$here/../.nogging/launch-profiles" "$here/../.nogging/launch-prompts" "$work/.nogging/"
  cp "$here/../.pi/extensions/nogging-guard.ts" "$work/.pi/extensions/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  python3 - "$work/.nogging/config.json" <<'CFG'
import json, sys
cfg = json.load(open(sys.argv[1]))
for key in ("session_launch_profile", "session_launch_prompt", "session_agent"):
    cfg.pop(key, None)
json.dump(cfg, open(sys.argv[1], "w"))
CFG
  git init -q "$work"
  printf 'sandbox = "workspace-write"\n' >"$work/.nogging/launch-profiles/restricted.codex.toml"
  before="$(cd "$work" && git status --porcelain --untracked-files=all | sort)"
  out="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api capabilities)"
  python3 - "$out" "$here" <<'CHECK'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[2])
spec = importlib.util.spec_from_file_location("helpers", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec); spec.loader.exec_module(helpers)
doc = json.loads(sys.argv[1])
schema = json.loads((here.parent / "schemas/console-api/v1/capabilities.schema.json").read_text())
assert helpers.validate_subset(doc, schema, schema), doc
agents = {entry["agent"]: entry for entry in doc["data"]["agents"]}
assert list(agents) == ["claude", "codex", "pi", "antigravity"], list(agents)
assert doc["data"]["default_agent"] == "claude"
pi, claude, codex = agents["pi"], agents["claude"], agents["codex"]
assert pi["profile"] == "restricted" and pi["capabilities"]["push"]["enforced_by"] == "guard", pi
assert (pi["capabilities"]["isolation"]["answer"], pi["capabilities"]["isolation"]["enforced_by"]) == ("no", "none")
assert claude["capabilities"]["isolation"]["answer"] == "no" and claude["profile"] == "restricted", claude
assert codex["capabilities"] is None and "missing key" in codex["error"], codex
assert "/tmp/ccaps." not in codex["error"] and ".nogging/launch-profiles/restricted.codex.toml" in codex["error"], codex
CHECK
  [[ "$(cd "$work" && git status --porcelain --untracked-files=all | sort)" == "$before" ]]
)
echo "ok   - nogg api capabilities: every agent, schema, a broken profile is that agent's error, nothing written"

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
flow = json.loads(sys.argv[4])["data"]["flow"]
assert set(flow) == {"stages", "closed_7d", "oldest_in_progress"}, flow
PY
  # TASK-AIN-004: the characters the old sets missed come back from neither read.
  cat >"$work/beads-hidden.json" <<'JSON'
[{"id":"SPEC-hc01","title":"Ti\u00adt\u180el\u2060e\ufeff\ufff9\udb40\udc41!","status":"open","priority":2,"issue_type":"task","notes":"no\u00ad\u180e\u2060\ufeff\ufff9\udb40\udc41te\nline two","labels":[]}]
JSON
  python3 - "$(STUB_BEADS="$work/beads-hidden.json" api tickets)" "$(STUB_BEADS="$work/beads-hidden.json" api ticket SPEC-hc01)" <<'PY'
import json, sys
hidden = "\u00ad\u180e\u2060\ufeff\ufff9\U000e0041"
listed = [t for t in json.loads(sys.argv[1])["data"]["tickets"] if t["id"] == "SPEC-hc01"]
ticket = json.loads(sys.argv[2])["data"]
assert listed and listed[0]["title"] == "Title!", listed
assert ticket["title"] == "Title!" and ticket["notes"].startswith("note\nline two"), ticket
for raw in sys.argv[1:]:
    assert not any(ch in json.loads(raw).__repr__() for ch in hidden), raw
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
# `nogg api delivery` in a temporary repository with a stub `gh` and a stub `git` that refuses a fetch
# (TASK-CKP-004): one valid document, two reads inside a minute make one `gh pr list`, the attention
# read after them lists the failing pull request and calls no `gh`, and with no `gh` at all the page
# still answers with its pull request sections unavailable. Nothing in the repository changes.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cdelivery.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin" "$work/cache"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  real_git="$(command -v git)"
  cat >"$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
case "$1 $2" in
  "pr list") cat "$STUB_PULLS" ;;
  "run list") cat "$STUB_RUNS" ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
  printf '#!/usr/bin/env bash\ncase "$*" in *fetch*|*pull*|*push*|*clone*) echo "refused: $*" >>"$STUB_LOG"; exit 9 ;; esac\nexec %q "$@"\n' "$real_git" >"$work/bin/git"
  chmod +x "$work/bin/gh" "$work/bin/git"
  cat >"$work/pulls.json" <<'JSON'
[{"number":7,"title":"fix(loop): keep the slot [SPEC-ab12]","headRefName":"fix/loop","baseRefName":"develop","isDraft":false,"state":"OPEN","url":"https://github.com/o/r/pull/7","updatedAt":"2026-12-11T09:00:00Z","mergedAt":null,"author":{"login":"someone","name":"Some Person"},"statusCheckRollup":[{"status":"COMPLETED","conclusion":"FAILURE"}]},
 {"number":6,"title":"<img src=x onerror=alert(1)> [SPEC-cd34]","headRefName":"feat/x","baseRefName":"develop","isDraft":false,"state":"MERGED","url":"https://evil.example/o/r/pull/6","updatedAt":"2026-12-10T09:00:00Z","mergedAt":"2026-12-10T09:30:00Z","statusCheckRollup":[]}]
JSON
  printf '[{"status":"completed","conclusion":"success","createdAt":"2026-12-10T10:00:00Z","headSha":"1a2b3c4d5e6f"}]\n' >"$work/runs.json"
  "$real_git" init -q "$work"
  export STUB_LOG="$work/gh.log" STUB_PULLS="$work/pulls.json" STUB_RUNS="$work/runs.json" XDG_CACHE_HOME="$work/cache" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -path ./cache -prune -o -path ./bin -prune -o -type f ! -name gh.log -print | sort | xargs sha256sum)"
  first="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api delivery)"
  second="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api delivery)"
  python3 - "$here" "$first" "$second" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/delivery.schema.json").read_text())
for raw in sys.argv[2:]:
    doc = json.loads(raw)
    assert "error" not in doc and helpers.validate_subset(doc, schema, schema), raw
    sections = doc["data"]["sections"]
    assert [i["number"] for i in sections["pulls"]["items"]] == [7], sections["pulls"]
    assert sections["pulls"]["items"][0]["bead"] == "SPEC-ab12" and sections["pulls"]["items"][0]["ci"] == "failing"
    merged = sections["merged"]["items"][0]
    assert merged["title"].startswith("<img") and merged["url"] is None, merged
    assert sections["develop_ci"]["ci"] == "passing" and sections["tests"]["state"] == "ok", sections
    assert sections["sync"]["state"] == "unavailable", sections["sync"]
    assert "someone" not in raw and "Some Person" not in raw
PY
  [[ "$(grep -c '^pr list ' "$work/gh.log")" -eq 1 && "$(grep -c '^run list ' "$work/gh.log")" -eq 1 ]]
  ! grep -q '^refused' "$work/gh.log"
  attention="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api attention)"
  python3 - "$attention" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
failing = [i for i in data["items"] if i["kind"] == "ci-failing"]
assert [i["ref"] for i in failing] == ["pr-7"], data["items"]
assert failing[0]["target"] == {"kind": "pull_request", "href": "https://github.com/o/r/pull/7"}
assert data["sections"]["ci"] == {"state": "ok"}, data["sections"]
PY
  [[ "$(grep -c '^pr list ' "$work/gh.log")" -eq 1 ]]
  # No `gh` on PATH: the pull request sections are unavailable, the rest answers, exit 0.
  rm -r -- "$work/cache" "$work/bin/gh"
  mkdir "$work/cache"
  down="$(cd "$work" && PATH="$work/bin:/usr/bin:/bin" NOGGING_ROOT="$work" ./scripts/nogg api delivery)"
  python3 - "$down" <<'PY'
import json, sys
sections = json.loads(sys.argv[1])["data"]["sections"]
for name in ("pulls", "merged", "develop_ci"):
    assert sections[name] == {"state": "unavailable", "error": "gh_unavailable"}, sections[name]
assert sections["tests"]["state"] == "ok", sections
PY
  [[ "$(cd "$work" && find . -path ./.git -prune -o -path ./cache -prune -o -path ./bin -prune -o -type f ! -name gh.log -print | sort | xargs sha256sum)" == "$before" ]]
)
echo "ok   - nogg api delivery: schema, one gh call for many reads, no fetch, attention from the cache, gh missing, repository unchanged"
# `nogg api discoveries` in a temporary repository with a stub `bd` (TASK-CKP-005): one valid document,
# the counts equal to those of `nogg discoveries` on the same Beads (an acknowledged one is left out
# of both), every `bd` call of the verb read-only, no owner in the answer, and nothing in the
# repository or in Beads changed.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cdiscoveries.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
args=("$@")
[[ "${args[0]}" == "--readonly" ]] && args=("${args[@]:2}")
case "${args[0]}" in
  list) cat "$STUB_BEADS" ;;
  show) printf '[{"id":"%s","notes":"a note"}]\n' "${args[1]}" ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
  chmod +x "$work/bin/bd"
  cat >"$work/beads.json" <<'JSON'
[{"id":"SPEC-bb01","title":"A blocking discovery","status":"blocked","owner":"someone@example.org","created_by":"Some Person","updated_at":"2026-12-09T08:00:00Z","labels":["discovery","openspec:change:board-filters"],"notes":"first\nthe latest finding"},
 {"id":"SPEC-bb02","title":"An open discovery","status":"open","owner":"someone@example.org","updated_at":"2026-12-10T08:00:00Z","labels":["discovery"]},
 {"id":"SPEC-bb03","title":"A closed discovery","status":"closed","owner":"someone@example.org","updated_at":"2026-12-08T08:00:00Z","labels":["discovery"]},
 {"id":"SPEC-bb04","title":"A reviewed discovery","status":"closed","updated_at":"2026-12-07T08:00:00Z","labels":["discovery"]},
 {"id":"SPEC-bb05","title":"Not a discovery","status":"open","labels":[]}]
JSON
  git init -q "$work"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH"
  mkdir -p "$work/.nogging/state"
  printf '{"SPEC-bb04": "2026-12-09T00:00:00+00:00"}\n' >"$work/.nogging/state/acknowledged-discoveries.json"
  before="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)"
  out="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api discoveries)"
  # Only the verb must leave the repository as it was: `nogg discoveries` itself takes a lock file.
  after="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)"
  ! grep -v -e '^--readonly --sandbox list ' "$work/bd.log"
  cli="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg discoveries)"
  python3 - "$here" "$out" "$cli" <<'PY'
import importlib.util, json, re, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/discoveries.schema.json").read_text())
doc = json.loads(sys.argv[2])
assert "error" not in doc, doc
assert helpers.validate_subset(doc, schema, schema), sys.argv[2]
data = doc["data"]
assert [i["id"] for i in data["items"]] == ["SPEC-bb01", "SPEC-bb02", "SPEC-bb03"], data["items"]
assert data["items"][0]["change"] == "board-filters" and data["items"][0]["note"].endswith("the latest finding"), data["items"][0]
assert data["sections"]["discoveries"]["state"] == "ok", data["sections"]
cli = re.search(r"(\d+) pending discoveries? \((\d+) blocking\)", sys.argv[3])
closed = re.search(r"\((\d+) already closed", sys.argv[3])
counts = data["counts"]
assert (int(cli.group(1)), int(cli.group(2)), int(closed.group(1))) == (data["total"], counts["blocked"], counts["closed"]), (sys.argv[3], counts)
assert "someone@example.org" not in sys.argv[2] and "Some Person" not in sys.argv[2] and "owner" not in sys.argv[2]
PY
  [[ "$after" == "$before" ]]
)
echo "ok   - nogg api discoveries: schema, counts agree with nogg discoveries, no owner, repository unchanged"
# `nogg api release` in a temporary repository with a version tag, commits since it, a changelog, two
# active changes (one with every Bead closed) and acceptance reports, a stub `bd` that accepts only
# read-only calls and a stub `gh` (TASK-CKP-007): one valid document with the facts of every check,
# the tag's commits counted by type, a change ready to archive, the newest report deciding, no fetch,
# one `gh` call pair for two reads, and nothing in the repository changed.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/crelease.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin" "$work/cache" "$work/docs/acceptance" \
           "$work/openspec/changes/done-change" "$work/openspec/changes/open-change"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  real_git="$(command -v git)"
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
args=("$@")
[[ "${args[0]}" == "--readonly" ]] && args=("${args[@]:2}")
case "${args[0]}" in
  list) cat "$STUB_BEADS" ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
  cat >"$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
case "$1 $2" in
  "pr list") echo '[]' ;;
  "run list") echo '[{"status":"completed","conclusion":"failure","createdAt":"2026-12-10T10:00:00Z","headSha":"1a2b3c4d5e6f"}]' ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
  printf '#!/usr/bin/env bash\ncase "$*" in *fetch*|*pull*|*push*|*clone*) echo "refused: $*" >>"$STUB_LOG"; exit 9 ;; esac\nexec %q "$@"\n' "$real_git" >"$work/bin/git"
  chmod +x "$work/bin/bd" "$work/bin/gh" "$work/bin/git"
  printf -- '- [x] TASK-DC-001 [standard] done\n' >"$work/openspec/changes/done-change/tasks.md"
  printf -- '- [ ] TASK-OC-001 [standard] open\n' >"$work/openspec/changes/open-change/tasks.md"
  cat >"$work/beads.json" <<'JSON'
[{"id":"SPEC-dc01","title":"done","status":"closed","labels":["openspec:change:done-change","openspec:task:TASK-DC-001"]},
 {"id":"SPEC-oc01","title":"open","status":"open","labels":["openspec:change:open-change","openspec:task:TASK-OC-001"]}]
JSON
  printf '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- A wrapped entry that\n  continues here <b>x</b>. Ask someone@example.org.\n\n## [1.0.0] - 2026-01-01\n\n- Old.\n' >"$work/CHANGELOG.md"
  printf 'Signed-off-by:\n' >"$work/docs/acceptance/2026-12-01-open-change.md"
  printf 'Signed-off-by:\n' >"$work/docs/acceptance/2026-12-02-gone-change.md"
  printf 'Signed-off-by: The Product Owner\n' >"$work/docs/acceptance/2026-12-03-done-change.md"
  export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
  "$real_git" init -q -b develop "$work"
  "$real_git" -C "$work" add -A
  "$real_git" -C "$work" commit -q -m "chore: start"
  "$real_git" -C "$work" tag -a v1.0.0 -m v1.0.0
  for subject in "feat(x): one [SPEC-aa01]" "fix: two" "docs: three" "fix(y): four"; do
    "$real_git" -C "$work" commit -q --allow-empty -m "$subject"
  done
  export STUB_LOG="$work/log" STUB_BEADS="$work/beads.json" XDG_CACHE_HOME="$work/cache" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -path ./cache -prune -o -path ./bin -prune -o -type f ! -name log -print | sort | xargs sha256sum)"
  first="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api release)"
  second="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api release)"
  python3 - "$here" "$first" "$second" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/release.schema.json").read_text())
for raw in sys.argv[2:]:
    doc = json.loads(raw)
    assert "error" not in doc and helpers.validate_subset(doc, schema, schema), raw
    s = doc["data"]["sections"]
    tag = s["tag"]
    assert (tag["tag"], tag["commits"], tag["feat"], tag["fix"], tag["other"]) == ("v1.0.0", 4, 1, 2, 1), tag
    assert [l["text"] for l in s["changelog"]["lines"]][1] == "A wrapped entry that continues here <b>x</b>. Ask [address].", s["changelog"]
    assert s["archive"]["ready"] == ["done-change"], s["archive"]
    items = {i["change"]: i["state"] for i in s["acceptance"]["items"]}
    assert items == {"done-change": "signed", "open-change": "unsigned"}, items
    assert s["develop_ci"]["ci"] == "failing" and s["sync"]["state"] == "unavailable", s
    assert "someone@example.org" not in raw
PY
  [[ "$(grep -c '^pr list ' "$work/log")" -eq 1 && "$(grep -c '^run list ' "$work/log")" -eq 1 ]]
  ! grep -q '^refused' "$work/log"
  ! grep -v -e '^--readonly --sandbox list ' -e '^pr list ' -e '^run list ' "$work/log"
  [[ "$(cd "$work" && find . -path ./.git -prune -o -path ./cache -prune -o -path ./bin -prune -o -type f ! -name log -print | sort | xargs sha256sum)" == "$before" ]]
)
echo "ok   - nogg api release: schema, tag commits by type, archive rule, newest report, one gh call pair, no fetch, repository unchanged"
# `nogg api plan` in a temporary repository whose change has an uncommitted edit (TASK-CAX-004): the
# answer holds develop's objects and names its commit, a malformed name is `unknown_change` with
# exit 1, Git never fetches, and nothing in the repository changes.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cplan.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin" "$work/openspec/changes/board-filters/specs/board"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  real_git="$(command -v git)"
  printf '#!/usr/bin/env bash\ncase "$*" in *fetch*|*pull*|*push*|*clone*) echo "refused: $*" >>"$STUB_LOG"; exit 9 ;; esac\nexec %q "$@"\n' "$real_git" >"$work/bin/git"
  chmod +x "$work/bin/git"
  printf '## Why\n\nCommitted <img src=x onerror=alert(1)>.\n' >"$work/openspec/changes/board-filters/proposal.md"
  printf '### Requirement: Filters\n' >"$work/openspec/changes/board-filters/specs/board/spec.md"
  # A design far over the read bound (TASK-AIL-006): the answer cuts and marks it, as before.
  mkdir -p "$work/openspec/changes/big-design"
  python3 -c 'import sys; sys.stdout.write("design line\n" * 300000)' >"$work/openspec/changes/big-design/design.md"
  export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
  "$real_git" init -q -b develop "$work"
  "$real_git" -C "$work" add -A
  "$real_git" -C "$work" commit -q -m "chore: plan"
  head="$("$real_git" -C "$work" rev-parse develop)"
  printf 'An unfinished edit.\n' >"$work/openspec/changes/board-filters/proposal.md"
  printf 'Not committed.\n' >"$work/openspec/changes/board-filters/design.md"
  export STUB_LOG="$work/log" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -path ./bin -prune -o -type f ! -name log -print | sort | xargs sha256sum)"
  doc="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api plan board-filters)"
  big="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api plan big-design)"
  set +e
  bad="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api plan ../x)"; code=$?
  set -e
  [[ "$code" -eq 1 ]]
  # The big answer goes through stdin: one argument is capped at 128 KiB.
  printf '%s' "$big" | python3 -c '
import json, sys
big = json.load(sys.stdin)["data"]
assert big["truncated"] and [(d["kind"], d["truncated"]) for d in big["documents"]] == [("design", True)], big["truncated"]
text = big["documents"][0]["text"]
assert 0 < len(text.encode()) <= 256 * 1024 and text.startswith("design line\n")
'
  python3 - "$here" "$head" "$doc" "$bad" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here, head, raw, bad = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/plan.schema.json").read_text())
doc = json.loads(raw)
assert "error" not in doc and helpers.validate_subset(doc, schema, schema), raw
data = doc["data"]
assert data["commit"] == head, data
assert [(d["kind"], d["text"]) for d in data["documents"]] == [
    ("proposal", "## Why\n\nCommitted <img src=x onerror=alert(1)>.\n"), ("spec", "### Requirement: Filters\n")], data
assert json.loads(bad)["error"]["code"] == "unknown_change", bad
PY
  [[ ! -e "$work/log" ]] || ! grep -q '^refused' "$work/log"
  [[ "$(cd "$work" && find . -path ./.git -prune -o -path ./bin -prune -o -type f ! -name log -print | sort | xargs sha256sum)" == "$before" ]]
)
echo "ok   - nogg api plan: develop's objects and commit, not the working tree, unknown_change, a huge design cut, no fetch, repository unchanged"
# `nogg api diff` in a temporary repository whose Bead has a worktree record and branch (TASK-CAX-005):
# the answer is the branch against its merge base with develop, a malformed id is `invalid_bead` and
# a Bead without work `no_work`, both with exit 1, Git never fetches, and nothing changes.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cdiff.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/worktrees" "$work/bin"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  real_git="$(command -v git)"
  printf '#!/usr/bin/env bash\ncase "$*" in *fetch*|*pull*|*push*|*clone*) echo "refused: $*" >>"$STUB_LOG"; exit 9 ;; esac\nexec %q "$@"\n' "$real_git" >"$work/bin/git"
  chmod +x "$work/bin/git"
  printf '.nogging/\nbin/\nlog\n' >"$work/.gitignore"
  printf 'one\n' >"$work/a.txt"
  export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
  "$real_git" init -q -b develop "$work"
  "$real_git" -C "$work" add -A
  "$real_git" -C "$work" commit -q -m "chore: start"
  "$real_git" -C "$work" checkout -q -b feat/x
  printf 'one\n<b>two</b>\n' >"$work/a.txt"
  "$real_git" -C "$work" commit -q -am "feat: two [SPEC-ab12]"
  printf 'password=hunter2-not-a-pattern\n' >"$work/credentials.json"
  "$real_git" -C "$work" add credentials.json
  "$real_git" -C "$work" commit -q -m "feat: creds [SPEC-ab12]"
  "$real_git" -C "$work" mv credentials.json settings.json
  "$real_git" -C "$work" commit -q -m "feat: rename creds [SPEC-ab12]"
  # A 30 MB text file (TASK-AID-002): read only to the bound, cut and marked as before.
  python3 -c 'import sys; sys.stdout.write("".join("line of text %08d\n" % i for i in range(1500000)))' >"$work/big.txt"
  "$real_git" -C "$work" add big.txt
  "$real_git" -C "$work" commit -q -m "feat: big [SPEC-ab12]"
  head="$("$real_git" -C "$work" rev-parse HEAD)"
  "$real_git" -C "$work" checkout -q develop
  printf '{"bead_id": "SPEC-ab12", "branch": "feat/x", "path": "%s/gone"}\n' "$work" >"$work/.nogging/state/worktrees/implementation--spec-ab12.json"
  export STUB_LOG="$work/log" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -path ./bin -prune -o -type f ! -name log -print | sort | xargs sha256sum)"
  doc="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api diff SPEC-ab12)"
  set +e
  bad="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api diff ../x)"; code=$?
  none="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api diff SPEC-none)"; code2=$?
  set -e
  [[ "$code" -eq 1 && "$code2" -eq 1 ]]
  [[ "$(cd "$work" && find . -path ./.git -prune -o -path ./bin -prune -o -type f ! -name log -print | sort | xargs sha256sum)" == "$before" ]]
  # After a fast-forward merge with the branch deleted, the token-commit read hides the file too.
  "$real_git" -C "$work" merge -q --ff-only feat/x
  "$real_git" -C "$work" branch -q -D feat/x
  merged="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api diff SPEC-ab12)"
  python3 - "$here" "$head" "$doc" "$bad" "$none" "$merged" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here, head, raw, bad, none, merged = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6]
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/diff.schema.json").read_text())
doc = json.loads(raw)
assert "error" not in doc and helpers.validate_subset(doc, schema, schema), raw
data = doc["data"]
assert (data["source"]["kind"], data["source"]["branch"], data["source"]["head"]) == ("branch", "feat/x", head), data
assert [(f["path"], f["added"], f["removed"], f["hidden"]) for f in data["files"]] == [
    ("a.txt", 1, 0, False), ("big.txt", 1500000, 0, False), ("settings.json", 1, 0, True)], data
big = data["files"][1]
assert big["truncated"] and data["truncated"] and 0 < len(big["text"]) <= 4 << 20, big["lines"]
assert "+<b>two</b>\n" in data["files"][0]["text"], data
for answer in (raw, merged):
    assert "hunter2" not in answer, answer
after = json.loads(merged)["data"]
assert after["source"]["kind"] == "commits", after
assert {f["path"]: f["hidden"] for f in after["files"]}.get("settings.json") is True, after
assert json.loads(bad)["error"]["code"] == "invalid_bead", bad
assert json.loads(none)["error"]["code"] == "no_work", none
PY
  [[ ! -e "$work/log" ]] || ! grep -q '^refused' "$work/log"
)
echo "ok   - nogg api diff: worktree branch against the merge base, a renamed credential file hidden before and after the merge, invalid_bead, no_work, no fetch, repository unchanged"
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
  before="$(cd "$work" && find . \( -path ./.git -o -path ./cache/nogging/bytecode \) -prune -o -type f ! -name probe.log -print | sort | xargs sha256sum)"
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
  [[ "$(cd "$work" && find . \( -path ./.git -o -path ./cache/nogging/bytecode \) -prune -o -type f ! -name probe.log -print | sort | xargs sha256sum)" == "$before" ]]
)
echo "ok   - nogg api usage: schema, unknown is not zero, nothing probed, repository unchanged"
# `nogg api graph` in a temporary repository with a stub `bd` (TASK-CFG-004): one valid document,
# every `bd` call read-only, no person in the answer, and nothing in the repository or in Beads changed.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cgraph.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/bin"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
args=("$@")
[[ "${args[0]}" == "--readonly" ]] && args=("${args[@]:2}")
case "${args[0]}" in
  list) cat "$STUB_BEADS" ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
  chmod +x "$work/bin/bd"
  cat >"$work/beads.json" <<'JSON'
[{"id":"SPEC-gg01","title":"Read the filter from the address","status":"closed","owner":"someone@example.org","created_by":"Some Person","created_at":"2026-12-01T08:00:00Z","closed_at":"2026-12-02T08:00:00Z","labels":["openspec:change:board-filters","openspec:task:TASK-BRF-001"],"description":"private text","notes":"a private note"},
 {"id":"SPEC-gg02","title":"Keep a saved filter","status":"open","owner":"someone@example.org","created_at":"2026-12-03T08:00:00Z","labels":["openspec:change:board-filters","openspec:task:TASK-BRF-002"],"dependencies":[{"issue_id":"SPEC-gg02","depends_on_id":"SPEC-gg01","type":"blocks"}]},
 {"id":"SPEC-gg03","title":"A human ticket","status":"open","created_at":"2026-12-04T08:00:00Z","labels":[]},
 {"id":"SPEC-gg04","title":"The order of work","status":"open","issue_type":"chore","created_at":"2026-12-05T08:00:00Z","labels":["nogging:roadmap-plan"]}]
JSON
  git init -q "$work"
  export STUB_LOG="$work/bd.log" STUB_BEADS="$work/beads.json" PATH="$work/bin:$PATH"
  before="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)"
  out="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api graph)"
  after="$(cd "$work" && find . -path ./.git -prune -o -type f ! -name bd.log -print | sort | xargs sha256sum)"
  [[ -s "$work/bd.log" ]]
  ! grep -v -e '^--readonly --sandbox list ' "$work/bd.log"
  python3 - "$here" "$out" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/graph.schema.json").read_text())
assert len(sys.argv[2].strip().splitlines()) == 1, "one document"
doc = json.loads(sys.argv[2])
assert "error" not in doc, doc
assert helpers.validate_subset(doc, schema, schema), sys.argv[2]
data = doc["data"]
nodes = {node["id"]: node for node in data["nodes"]}
assert sorted(nodes) == ["SPEC-gg01", "SPEC-gg02", "SPEC-gg03"], sorted(nodes)
assert nodes["SPEC-gg02"]["layer"] == nodes["SPEC-gg01"]["layer"] + 1, nodes
assert data["edges"] == [{"from": "SPEC-gg01", "to": "SPEC-gg02", "type": "blocks"}], data["edges"]
assert [cluster["id"] for cluster in data["clusters"]] == ["change:board-filters", "tickets"], data["clusters"]
for private in ("someone@example.org", "Some Person", "private text", "a private note", "owner"):
    assert private not in sys.argv[2], private
PY
  [[ "$after" == "$before" ]]
)
echo "ok   - nogg api graph: one valid document, read-only bd, no person, no plan record, repository unchanged"
# `nogg api health` in a temporary repository (TASK-CKP-002): one valid document whose sections
# answer from local state (a failed nightly run, a pause, a diverged develop, the time of the last
# fetch), with a stub `git` that refuses any fetch. No test-slot directory is created, no network
# is used and nothing in the repository, its Git directory included, changes.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/chealth.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions" "$work/.nogging/state/testing" "$work/bin"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  real_git="$(command -v git)"
  printf '#!/usr/bin/env bash\necho "$*" >>"$STUB_LOG"\ncase "$*" in *fetch*|*pull*|*push*|*clone*) echo "refused: $*" >>"$STUB_LOG"; exit 9 ;; esac\nexec %q "$@"\n' "$real_git" >"$work/bin/git"
  chmod +x "$work/bin/git"
  g() { "$real_git" -C "$work" -c user.name=t -c user.email=t@example.invalid "$@"; }
  g init -q -b develop
  g commit -q --allow-empty -m base
  g commit -q --allow-empty -m mine
  g checkout -q -b other HEAD~1
  g commit -q --allow-empty -m theirs
  g update-ref refs/remotes/origin/develop HEAD
  g checkout -q develop
  : >"$work/.git/FETCH_HEAD"
  touch -d '2026-12-11T10:30:00Z' "$work/.git/FETCH_HEAD"
  python3 -B - "$here/lib" "$work" <<'PY'
import json, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import session_pause, testing_nightly
work, now = Path(sys.argv[2]), datetime.now(timezone.utc)
session_pause.write(work / ".nogging/state/pause.json",
                    session_pause.begin(None, now + timedelta(days=2), [], "operator", now - timedelta(hours=1)))
record = testing_nightly.build_record(run_id="n1", at="2026-12-11T05:00:00Z", status="failed",
                                      head="0123456789abcdef0123", seconds=60)
(work / ".nogging/state/testing" / testing_nightly.RECORD_FILE).write_text(json.dumps(record))
PY
  export STUB_LOG="$work/bin/git.log" NOGG_TEST_SLOT_ROOT="$work/slots" PATH="$work/bin:$PATH"
  state() { (cd "$work" && find . -path ./bin -prune -o -type f -print | sort | xargs sha256sum); }
  before="$(state)"
  out="$(cd "$work" && NOGGING_ROOT="$work" ./scripts/nogg api health)"
  python3 - "$here" "$out" <<'PY'
import importlib.util, json, sys
from pathlib import Path
here = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("console_api_test", here / "lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((here.parent / "schemas/console-api/v1/health.schema.json").read_text())
doc = json.loads(sys.argv[2])
assert "error" not in doc and helpers.validate_subset(doc, schema, schema), sys.argv[2]
sections = doc["data"]["sections"]
assert all(section["state"] == "ok" for section in sections.values()), sections
tests = sections["tests"]
assert (tests["held"], tests["queue"], tests["slots"]) == ([], 0, 2), tests
assert tests["nightly"] == {"status": "failed", "at": "2026-12-11T05:00:00Z", "head": "0123456789ab"}, tests
assert tests["level"] == "watch", tests
assert sections["pause"]["paused"] is True and sections["pause"]["until"], sections["pause"]
assert "operator" not in sys.argv[2], "who set the pause is left out"
sync = sections["sync"]
assert (sync["ahead"], sync["behind"], sync["level"], sync["fetched_at"]) == (1, 1, "watch", "2026-12-11T10:30:00Z"), sync
assert sections["sessions"]["running"] == 0 and sections["loops"]["total"] == 0, sections
PY
  ! grep -q '^refused' "$work/bin/git.log"
  [[ ! -e "$work/slots" ]]
  [[ "$(state)" == "$before" ]]
)
echo "ok   - nogg api health: schema, sections from local state, no fetch, no slot directory, repository unchanged"

# `nogg api version` opens no file in the session store (architecture-improvements-3 Decision 3):
# a FIFO record that blocks any reader would hang the call past the timeout.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cversion.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  store="$work/.nogging/state/sessions"
  mkdir -p "$work/scripts" "$store"
  cp "$here/nogg" "$work/scripts/nogg"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  git init -q "$work"
  mkfifo "$store/blocking.json"
  out="$(cd "$work" && NOGGING_ROOT="$work" timeout 30 ./scripts/nogg api version </dev/null)"
  python3 -c 'import json,sys; assert json.loads(sys.argv[1])["api_version"] == 1' "$out"
)
echo "ok   - nogg api version: no session-store file opened"

# `nogg api version` reports `console.notifications_contact` when valid, else null (TASK-AIH-005;
# a contact without a host is refused, TASK-AIJ-003).
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/ccontact.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging"
  cp "$here/nogg" "$work/scripts/nogg"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  git init -q "$work"
  for contact in 'mailto:ops@example.org' 'http://example.org' 'mailto:@b' 'https://:443' '-'; do
    python3 - "$work/.nogging/config.json" "$contact" <<'PY'
import json, sys
path, contact = sys.argv[1], sys.argv[2]
config = json.load(open(path))
console = config.setdefault("console", {})
console.pop("notifications_contact", None)
if contact != "-":
    console["notifications_contact"] = contact
json.dump(config, open(path, "w"))
PY
    out="$(cd "$work" && NOGGING_ROOT="$work" timeout 30 ./scripts/nogg api version </dev/null)"
    python3 - "$out" "$contact" "$here/lib" "$here/../schemas/console-api/v1/version.schema.json" <<'PY'
import json, sys
sys.path.insert(0, sys.argv[3])
from console_api_test import validate_subset
schema = json.load(open(sys.argv[4]))
doc = json.loads(sys.argv[1])
assert validate_subset(doc, schema, schema), doc
want = "mailto:ops@example.org" if sys.argv[2] == "mailto:ops@example.org" else None
assert doc["data"]["notifications_contact"] == want, doc
PY
  done
)
echo "ok   - nogg api version: notifications_contact reported when valid, null when unset or invalid"

# The Console's reader (architecture-improvements-12 Decision 1): a real reader on a temporary
# repository answers as direct calls do, and a configuration edit between two reads is seen.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT|CODEX_SANDBOX) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/creader.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging"
  cp "$here/nogg" "$work/scripts/nogg"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$here/../package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/.nogging/config.json" tmux
  git init -q "$work"
  cd "$work"
  export NOGGING_ROOT="$work"
  python3 - "$work" <<'PY'
import json, os, re, subprocess, sys
work = sys.argv[1]
nogg = os.path.join(work, "scripts", "nogg")
reader = subprocess.Popen(["python3", "-I", "-B", os.path.join(work, "scripts", "lib", "nogg_launch.py"), "--reader", nogg],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE)
ident = 0
def via_reader(*argv):
    global ident
    ident += 1
    reader.stdin.write(json.dumps({"id": ident, "argv": ["api", *argv], "deadline_ms": 60000, "max_bytes": 4 << 20}).encode() + b"\n")
    reader.stdin.flush()
    header = json.loads(reader.stdout.readline())
    assert header["id"] == ident and header["error"] is None, header
    return header["status"], reader.stdout.read(header["length"])
def direct(*argv):
    done = subprocess.run([nogg, "api", *argv], stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
    return done.returncode, done.stdout
# generated_at is the moment of the call; everything else must match byte for byte.
stamp = lambda out: re.sub(rb'"generated_at": ?"[^"]*"', b'"generated_at":""', out)
for argv in (["version"], ["tickets"]):
    (s1, o1), (s2, o2) = via_reader(*argv), direct(*argv)
    assert s1 == s2 and stamp(o1) == stamp(o2), (argv, s1, s2, o1[:300], o2[:300])
cfg_path = os.path.join(work, ".nogging", "config.json")
cfg = json.load(open(cfg_path))
before = json.loads(via_reader("version")[1])["data"]["notifications"]
console = cfg.get("console") if isinstance(cfg.get("console"), dict) else {}
console["notifications"] = not before
cfg["console"] = console
with open(cfg_path, "w") as handle:
    json.dump(cfg, handle)
after = via_reader("version")[1]
assert json.loads(after)["data"]["notifications"] == (not before), after
assert stamp(after) == stamp(direct("version")[1]), after
reader.stdin.close()
assert reader.wait(timeout=30) == 0
PY
)
echo "ok   - nogg api through the Console reader: same bytes as direct calls, a config edit is seen"

# TASK-CPX-003: `nogg api chat` names a Nogging delivery `system` and the owner's own line `owner`.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT|XDG_CACHE_HOME) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cchat.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/repo/scripts" "$work/home"
  cp "$here/nogg" "$work/repo/scripts/nogg"
  cp "$here/../package.json" "$work/repo/package.json"
  ln -s "$here/lib" "$work/repo/scripts/lib"
  mkdir -p "$work/repo/.nogging"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$here/../.nogging/config.json" "$work/repo/.nogging/config.json" tmux
  python3 - "$work" <<'PY'
import json, re, sys
from pathlib import Path
work = Path(sys.argv[1]); repo = work / "repo"
ident = "123e4567-e89b-42d3-a456-426614174000"
record = {"name": "nogg-orchestrator-claude", "role": "orchestrator", "agent": "claude",
          "working_dir": str(repo), "claude_session_id": ident}
records = repo / ".nogging" / "state" / "sessions"
records.mkdir(parents=True)
(records / "nogg-orchestrator-claude.json").write_text(json.dumps(record))
project = work / "home" / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(repo))
project.mkdir(parents=True)
rows = [{"type": "user", "message": {"role": "user", "content": "[nogg wake] SPEC-abc is ready"}},
        {"type": "user", "message": {"role": "user", "content": "please check the build"}},
        {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}]}}]
(project / f"{ident}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
PY
  out="$(cd "$work/repo" && HOME="$work/home" NOGGING_ROOT="$work/repo" ./scripts/nogg api chat nogg-orchestrator-claude </dev/null)"
  python3 - "$out" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert [(m["sender"], m["text"]) for m in data["messages"]] == [
    ("system", "[nogg wake] SPEC-abc is ready"), ("owner", "please check the build"), ("agent", "ok")], data
PY
)
echo "ok   - nogg api chat: a delivery is system, the owner's line is owner"
