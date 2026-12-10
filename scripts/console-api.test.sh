#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_watch_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_detail_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_routing_test.py"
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
