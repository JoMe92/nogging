#!/usr/bin/env bash
# The write side of the Console tickets (console-tickets design Decision 11): every
# scripts/lib/console_ticket*_test.py by glob, so a later task adds a test file with no
# wiring, plus the CLI contract of `nogg ticket`. Offline: no agent, Dolt, tmux or network.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

shopt -s nullglob
for test in "$here"/lib/console_ticket*_test.py; do
  PYTHONDONTWRITEBYTECODE=1 python3 "$test"
done
echo "ok   - console ticket unit tests"

# A process that is neither the operator at a login terminal nor a proven session is class
# `unknown`: without a grant it is refused, and a grant that does not exist is refused too.
cd "$root"
for args in "plan SPEC-ab12" "release SPEC-ab12 --plan-commit abc1234"; do
  set +e
  # shellcheck disable=SC2086
  out="$(NOGG_SESSION_NAME=nogg-orchestrator-claimed ./scripts/nogg ticket $args </dev/null)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]] || { echo "FAIL - nogg ticket $args exited $code"; exit 1; }
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "not_allowed", e; assert e["class"] == "unknown", e' "$out"
done
# Class `unknown` with a grant that was never written: the claim refuses it.
set +e
out="$(NOGG_SESSION_NAME=nogg-orchestrator-claimed ./scripts/nogg ticket plan SPEC-ab12 --grant 0123456789abcdef0123456789abcdef </dev/null)"
set -e
python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "bad_grant", e' "$out"
set +e
./scripts/nogg ticket frobnicate SPEC-ab12 >/dev/null 2>&1
code=$?
set -e
[[ "$code" -eq 2 ]] || { echo "FAIL - an unknown ticket verb exited $code"; exit 1; }
echo "ok   - nogg ticket refuses a caller without the operator or a grant"

# TASK-TKT-004, medium: `nogg ticket plan` and `nogg ticket link` in a temporary repository with
# a stub `bd` on PATH and a stub `scripts/nogg` in that repository standing in for `session
# launch|kickoff`; the real scripts/nogg runs with NOGGING_ROOT pointing at the repository.
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cticket.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/bin" "$work/.nogging/state/sessions" "$work/openspec/changes/board-filters"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
work = Path(sys.argv[1])
config = json.loads((work / ".nogging/config.json").read_text())
config.update({"beads_command": "bd", "session_repository_root": str(work),
               "session_state_dir": ".nogging/state/sessions", "console": {"planning_access": "default"}})
(work / ".nogging/config.json").write_text(json.dumps(config))
PY
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
[[ "$1" == --readonly ]] && shift 2
case "$1" in
  show) printf '[{"id":"SPEC-ab12","title":"Board filters: priority!","status":"open","labels":["area:board"]}]\n' ;;
  update) ;;
  *) exit 1 ;;
esac
STUB
  cat >"$work/scripts/nogg" <<'STUB'
#!/usr/bin/env bash
printf 'nogg %s\n' "$*" >>"$STUB_LOG"
case "$1 $2" in
  "session launch") printf 'launched sf-planning-ticket-spec-ab12-tmux\n  bead=SPEC-ab12 role=planning\n' ;;
  "session kickoff") ;;
  *) exit 3 ;;
esac
STUB
  chmod +x "$work/bin/bd" "$work/scripts/nogg"
  git init -q "$work"
  export STUB_LOG="$work/calls.log" PATH="$work/bin:$PATH"
  grants="$work/.nogging/state/console/grants"
  mkdir -p "$grants"
  chmod 700 "$work/.nogging/state/console" "$grants"
  grant=0123456789abcdef0123456789abcdef
  python3 - "$grants/$grant.json" <<'PY'
import json, os, sys
from datetime import datetime, timedelta, timezone
now = datetime.now(timezone.utc)
fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
os.write(fd, json.dumps({"action": "ticket.plan", "ticket": "SPEC-ab12", "created_at": now.isoformat(),
                         "expires_at": (now + timedelta(seconds=120)).isoformat(), "action_id": "a" * 32,
                         "session_hash": "b" * 16}).encode())
os.close(fd)
PY
  out="$(cd "$work" && NOGGING_ROOT="$work" "$here/nogg" ticket plan SPEC-ab12 --grant "$grant" </dev/null)"
  python3 - "$out" "$STUB_LOG" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert data["outcome"] == "launched" and data["launched"] == ["sf-planning-ticket-spec-ab12-tmux"], data
calls = open(sys.argv[2]).read().splitlines()
launches = [c for c in calls if c.startswith("nogg session launch")]
assert launches == ["nogg session launch --role planning --planning-id ticket-spec-ab12 --description "
                    "board-filters-priority --bead SPEC-ab12"], calls
assert sum(c.startswith("nogg session kickoff sf-planning-ticket-spec-ab12-tmux --message ") for c in calls) == 1, calls
notes = [c for c in calls if c.startswith("update SPEC-ab12 --append-notes handed to planner sf-planning-ticket-spec-ab12-tmux from the Console at ")]
assert len(notes) == 1, calls
PY
  [[ ! -e "$grants/$grant.json" ]] || { echo "FAIL - the grant was not used up"; exit 1; }
  # A process that is not the ticket's planner (here class `unknown`) cannot link, and nothing is written.
  : >"$STUB_LOG"
  set +e
  out="$(cd "$work" && NOGGING_ROOT="$work" NOGG_SESSION_NAME=sf-planning-ticket-spec-ab12-tmux "$here/nogg" ticket link SPEC-ab12 --change board-filters </dev/null)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]] || { echo "FAIL - nogg ticket link from a non-planner exited $code"; exit 1; }
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "not_allowed", e' "$out"
  ! grep -q '^update' "$STUB_LOG" || { echo "FAIL - a refused link wrote to Beads"; exit 1; }
)
echo "ok   - nogg ticket plan launches once and notes; a non-planner cannot link"
