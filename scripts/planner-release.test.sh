#!/usr/bin/env bash
# TASK-NCW-022: release only an explicitly reviewed implementation scope.
# Small: scope documents, a changed SHA, capacity, access and non-task Beads in release_scope_test.py.
# Medium: the real `nogg ticket release` in a temporary repository with stub `bd`, `tmux` and
# `session launch`: a Console grant without its scope, a denied grant, an ineligible partial plan,
# a changed access profile, a manual release holding the release lock, then a bounded release that
# starts only its tasks and records the versioned scope the ticket read shows.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$here/lib" python3 "$here/lib/release_scope_test.py"
echo "ok   - release scope unit tests"

while IFS='=' read -r name _; do
  case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
done < <(env)
work="$(mktemp -d /tmp/nogg-planner-release.XXXXXX)"
holder=""
trap '[[ -z "$holder" ]] || kill "$holder" 2>/dev/null || true; rm -r -- "$work"' EXIT
mkdir -p "$work/scripts" "$work/bin" "$work/.nogging/state/sessions" "$work/openspec/changes/board-filters"
# shellcheck source=scripts/lib/test-fixture-config.sh
source "$here/lib/test-fixture-config.sh"
copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
path = Path(sys.argv[1]) / ".nogging/config.json"
config = json.loads(path.read_text())
config.update({"beads_command": "bd", "session_repository_root": sys.argv[1], "session_tmux_command": "tmux",
               "session_state_dir": ".nogging/state/sessions", "console": {"max_leads": 3}})
path.write_text(json.dumps(config))
PY
# Three mapped tasks (002 and 003 need 001) and one follow-up Bead with the change label but no task.
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
[[ "$1" == --readonly ]] && shift 2
member() {
  local dependencies='[]'
  [[ "$1" == 1 ]] || dependencies="[{\"issue_id\":\"SPEC-e00$1\",\"depends_on_id\":\"SPEC-e001\",\"type\":\"blocks\"}]"
  printf '{"id":"SPEC-e00%s","status":"open","issue_type":"task","labels":["openspec:change:board-filters","openspec:task:TASK-BF-00%s"],"dependencies":%s}' \
    "$1" "$1" "$dependencies"
}
follow='{"id":"SPEC-f001","status":"open","issue_type":"task","labels":["openspec:change:board-filters"]}'
meta="$(cat "$STUB_META" 2>/dev/null || printf '{}')"
ticket="{\"id\":\"SPEC-ab12\",\"title\":\"Board filters\",\"status\":\"open\",\"issue_type\":\"feature\",\"labels\":[\"nogg:change:board-filters\"],\"metadata\":$meta}"
case "$1" in
  show) printf '[%s]\n' "$ticket" ;;
  list) if [[ " $* " == *" --label "* ]]; then printf '[%s,%s,%s,%s]\n' "$(member 1)" "$(member 2)" "$(member 3)" "$follow"
        else printf '[%s,%s,%s,%s,%s]\n' "$ticket" "$(member 1)" "$(member 2)" "$(member 3)" "$follow"; fi ;;
  ready) printf '[%s,%s]\n' "$(member 1)" "$follow" ;;
  update) if [[ "$3" == --set-metadata ]]; then
            python3 -c 'import json,sys; k,v=sys.argv[1].split("=",1); print(json.dumps({k: json.loads(v)}))' "$4" >"$STUB_META"
          fi ;;
  *) exit 1 ;;
esac
STUB
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
for arg in "$@"; do [[ "$arg" == list-sessions ]] && { cat "$STUB_LIVE" 2>/dev/null; exit 0; }; done
exit 1
STUB
cat >"$work/scripts/nogg" <<'STUB'
#!/usr/bin/env bash
printf 'nogg %s\n' "$*" >>"$STUB_LOG"
case "$1 $2" in
  "session launch") bead="${6:?}"; name="lead-$(printf '%s' "$bead" | tr 'A-Z' 'a-z')"
    printf '{"name":"%s","role":"lead","bead_id":"%s","state":"running","backend":"tmux"}\n' "$name" "$bead" \
      >"$STUB_SESSIONS/$name.json"
    printf '%s\n' "$name" >>"$STUB_LIVE"
    printf 'launched %s\n' "$name" ;;
  "session kickoff") ;;
  *) exit 3 ;;
esac
STUB
chmod +x "$work/bin/bd" "$work/bin/tmux" "$work/scripts/nogg"
printf -- '- [ ] TASK-BF-001 [standard] One.\n- [ ] TASK-BF-002 [standard] Two.\n- [ ] TASK-BF-003 [standard] Three.\n' \
  >"$work/openspec/changes/board-filters/tasks.md"
cat >"$work/openspec/changes/board-filters/design.md" <<'MD'
## Implementation dependencies
| Task | Requires |
| --- | --- |
| TASK-BF-001 | None |
| TASK-BF-002 | TASK-BF-001 |
| TASK-BF-003 | TASK-BF-001 |
MD
git -C "$work" init -q -b develop
git -C "$work" add openspec
git -C "$work" -c user.name=t -c user.email=t@invalid commit -q -m "plan"
plan="$(git -C "$work" rev-parse HEAD)"
git -C "$work" update-ref refs/remotes/origin/develop "$plan"
export STUB_LOG="$work/calls.log" STUB_META="$work/meta.json" STUB_LIVE="$work/live" \
  STUB_SESSIONS="$work/.nogging/state/sessions" PATH="$work/bin:$PATH"
grants="$work/.nogging/state/console/grants"
mkdir -p "$grants"
chmod 700 "$work/.nogging/state/console" "$grants"

grant() {   # grant <id> <plan commit> <params JSON or "">
  python3 - "$grants/$1.json" "$2" "$3" <<'PY'
import json, os, sys
from datetime import datetime, timedelta, timezone
now = datetime.now(timezone.utc)
doc = {"action": "ticket.release", "ticket": "SPEC-ab12", "plan_commit": sys.argv[2],
       "created_at": now.isoformat(), "expires_at": (now + timedelta(seconds=120)).isoformat(),
       "action_id": "a" * 32, "session_hash": "b" * 16}
if sys.argv[3]:
    doc["params"] = json.loads(sys.argv[3])
fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
os.write(fd, json.dumps(doc).encode())
os.close(fd)
PY
}
release() {   # release <grant id> [extra arguments]: the Console's call, exit status ignored
  local id="$1"; shift
  (cd "$work" && NOGGING_ROOT="$work" "$here/nogg" ticket release SPEC-ab12 --plan-commit "$plan" --grant "$id" "$@" </dev/null) || true
}
nothing_happened() {   # nothing_happened <label>: no release record, no note and no launch
  if grep -q -e '--set-metadata' -e '--append-notes' -e '^nogg session' "$STUB_LOG" 2>/dev/null; then
    echo "FAIL - $1 wrote or launched:"; cat "$STUB_LOG"; exit 1
  fi
  [[ -z "$(ls -A "$grants")" ]] || { echo "FAIL - $1 left its grant"; exit 1; }
}
refused() {   # refused <answer> <code> [python condition on e]
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == sys.argv[2], e; assert eval(sys.argv[3]), e' \
    "$1" "$2" "${3:-True}"
}
scope() {   # scope <tasks JSON> [access] [cap]
  printf '{"tasks":%s,"access":"%s","max_leads":%s}' "$1" "${2:-default}" "${3:-3}"
}

# A Console grant must hold the reviewed scope: the plan commit alone releases nothing.
grant 10000000000000000000000000000000 "$plan" ""
refused "$(release 10000000000000000000000000000000)" scope_required
nothing_happened "a grant without its scope"
# A grant without a plan commit matches a call without --plan-commit in the grant check: the scope
# would bind no plan, so the release is refused before anything is read.
python3 - "$grants/11000000000000000000000000000000.json" "$(scope '["TASK-BF-001"]')" <<'PY'
import json, os, sys
from datetime import datetime, timedelta, timezone
now = datetime.now(timezone.utc)
doc = {"action": "ticket.release", "ticket": "SPEC-ab12", "params": json.loads(sys.argv[2]),
       "created_at": now.isoformat(), "expires_at": (now + timedelta(seconds=120)).isoformat(),
       "action_id": "a" * 32, "session_hash": "b" * 16}
fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
os.write(fd, json.dumps(doc).encode())
os.close(fd)
PY
out="$(cd "$work" && NOGGING_ROOT="$work" "$here/nogg" ticket release SPEC-ab12 --grant 11000000000000000000000000000000 </dev/null || true)"
refused "$out" plan_commit_required
# The refusal comes before the claim: the grant is not used up (the Console removes its own grant).
[[ -e "$grants/11000000000000000000000000000000.json" ]] || { echo "FAIL - the refusal claimed the grant"; exit 1; }
rm -- "$grants/11000000000000000000000000000000.json"
nothing_happened "a grant without a plan commit"
echo "ok   - a Console release without its reviewed scope or plan commit is refused"

# Denied grants: the command line names another scope than the grant, or another plan commit.
grant 20000000000000000000000000000000 "$plan" "$(scope '["TASK-BF-001"]')"
refused "$(release 20000000000000000000000000000000 --tasks TASK-BF-003)" bad_grant
grant 21000000000000000000000000000000 "$(printf 'f%.0s' {1..40})" "$(scope '["TASK-BF-001"]')"
refused "$(release 21000000000000000000000000000000)" bad_grant
nothing_happened "a denied grant"
echo "ok   - a grant cannot be replayed for another scope or plan commit"

# An ineligible partial plan: TASK-BF-002 needs the open TASK-BF-001 outside the scope.
grant 30000000000000000000000000000000 "$plan" "$(scope '["TASK-BF-002"]')"
refused "$(release 30000000000000000000000000000000)" scope_incomplete 'e["missing"] == [["TASK-BF-002", "TASK-BF-001"]]'
# The access profile changed after the confirmation was opened: an inspectable diff.
grant 31000000000000000000000000000000 "$plan" "$(scope '["TASK-BF-001"]' full-access)"
refused "$(release 31000000000000000000000000000000)" scope_changed \
  'e["diff"] == [{"field": "access", "confirmed": "full-access", "current": "default"}]'
nothing_happened "an ineligible scope"
echo "ok   - an ineligible partial plan or a changed access profile releases nothing"

# A manual release holds the checkout-wide release lock: a concurrent Console release starts nothing.
mkdir -p "$work/.nogging/locks/tickets"
ready_flag="$work/holder.ready"
python3 - "$work/.nogging/locks/tickets/release.lock" "$ready_flag" <<'PY' &
import fcntl, os, sys, time
fd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT, 0o600)
fcntl.flock(fd, fcntl.LOCK_EX)
open(sys.argv[2], "w").close()
time.sleep(60)
PY
holder=$!
for _ in $(seq 1 100); do [[ -e "$ready_flag" ]] && break; python3 -c 'import time; time.sleep(0.05)'; done
[[ -e "$ready_flag" ]] || { echo "FAIL - the lock holder did not start"; exit 1; }
grant 40000000000000000000000000000000 "$plan" "$(scope '["TASK-BF-001"]')"
out="$(release 40000000000000000000000000000000)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1])["data"]; assert d["outcome"] == "busy" and d["launched"] == [], d' "$out"
nothing_happened "a release during a manual release"
kill "$holder"; wait "$holder" 2>/dev/null || true; holder=""
echo "ok   - a release while a manual release holds the lock starts nothing"

# The bounded release: only TASK-BF-001 starts; the follow-up Bead is no task; the scope is recorded.
grant 50000000000000000000000000000000 "$plan" "$(scope '["TASK-BF-001"]')"
out="$(release 50000000000000000000000000000000)"
python3 - "$out" "$STUB_META" "$plan" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert [e["bead"] for e in data["launched"]] == ["SPEC-e001"], data
assert {(s["bead"], s["reason"]) for s in data["skipped"]} == {("SPEC-f001", "not_mapped")}, data
record = json.load(open(sys.argv[2]))["nogg_release"]
scope = record["scope"]
assert scope["version"] == 1 and scope["tasks"] == ["TASK-BF-001"] and scope["plan_commit"] == sys.argv[3], record
assert scope["access"] == "default" and scope["max_leads"] == 3 and len(scope["digest"]) == 64, record
assert data["scope"] == scope, data
PY
grep -q -- '--append-notes plan of change board-filters released at commit .* for tasks TASK-BF-001' "$STUB_LOG" \
  || { echo "FAIL - the release note does not name its scope"; cat "$STUB_LOG"; exit 1; }
echo "ok   - a bounded release starts only its tasks and records the versioned scope"

# The ticket read previews the reviewed scope (tasks, parallel groups, unavailable cost) and shows the
# recorded scope, valid against the published schema.
out="$(cd "$work" && NOGGING_ROOT="$work" "$here/nogg" api ticket SPEC-ab12 </dev/null)"
PYTHONPATH="$here/lib" python3 - "$out" "$root/schemas/console-api/v1/ticket.schema.json" "$here/lib/console_api_test.py" <<'PY'
import importlib.util, json, sys
doc = json.loads(sys.argv[1])
plan = doc["data"]["plan"]
preview = plan["release_scope"]
assert [row["id"] for row in preview["tasks"]] == ["TASK-BF-001", "TASK-BF-002", "TASK-BF-003"], preview
assert [row["bead"] for row in preview["tasks"]] == ["SPEC-e001", "SPEC-e002", "SPEC-e003"], preview
assert preview["groups"] == [["TASK-BF-001"], ["TASK-BF-002", "TASK-BF-003"]], preview
assert preview["dependencies"] == [["TASK-BF-002", "TASK-BF-001"], ["TASK-BF-003", "TASK-BF-001"]], preview
assert preview["cost"]["status"] == "unavailable", preview
assert plan["release"]["scope"]["tasks"] == ["TASK-BF-001"], plan["release"]
spec = importlib.util.spec_from_file_location("helpers", sys.argv[3])
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.load(open(sys.argv[2]))
assert helpers.validate_subset(doc, schema, schema), "the ticket read breaks its schema"
PY
echo "ok   - the ticket read previews the scope and shows the recorded one"
