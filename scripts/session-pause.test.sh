#!/usr/bin/env bash
# TASK-SWK-009: the user pause (feature frozen).
# Runs the in-process unit file only (source-only; an installed consumer skips).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$here/lib/session_pause_test.py" ]]; then
  python3 "$here/lib/session_pause_test.py"
else
  echo "ok   - session_pause_test.py skipped (installed consumer copy)"
fi

# Decision 3 (architecture-improvements-2) through the real CLI, in a temporary main checkout.
# A live host launch (a keeper process its record verifies) vouches for this namespace: the
# operator passes pause, resume and loop add; the orchestrator caller class passes and is
# named; in a foreign PID namespace (unshare, where the host allows it) pause, resume and loop
# add refuse before writing, loop list answers and the timer's loop tick is not refused.
[[ -f "$here/nogg" && -f "$here/lib/test-fixture-config.sh" ]] || exit 0
source "$here/lib/test-fixture-config.sh"
work=$(mktemp -d)
sleep 600 & keeper=$!
trap 'kill "$keeper" 2>/dev/null; rm -r "$work"' EXIT
root="$work/repo"
state="$root/.nogging/state"
mkdir -p "$state/sessions" "$root/scripts"
cp "$here/nogg" "$root/scripts/"; cp -r "$here/lib" "$root/scripts/lib"
copy_host_config "$here/../.nogging/config.json" "$root/.nogging/config.json"
git init -q -b develop "$root"
git -C "$root" -c user.name=Test -c user.email=test@example.org commit -q --allow-empty -m init
record() {  # record <name> <role> <pid>: a live launch record verified against <pid>
  python3 - "$state/sessions/$1.json" "$1" "$2" "$3" <<'PY'
import json, os, sys
path, name, role, pid = sys.argv[1:5]
start = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[19]
ns = os.readlink(f"/proc/{pid}/ns/pid")
json.dump({"name": name, "role": role, "agent": "claude", "state": "running", "profile": "trusted",
           "session_pid": int(pid), "session_pid_start": start, "session_pid_ns": ns,
           "launcher_pid_ns": os.readlink("/proc/self/ns/pid"),
           "started_at": "2026-12-15T10:00:00+00:00", "working_dir": "/nonexistent"}, open(path, "w"))
os.chmod(path, 0o644)  # a host-owned record nobody else may write
PY
}
record sf-host lead "$keeper"
unset NOGG_SESSION_NAME NOGG_SESSION_ROLE NOGG_SESSION_AGENT NOGG_SESSION_ROOT NOGG_OPENSPEC_FENCED
export NOGGING_ROOT="$root"
nogg="$root/scripts/nogg"
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$work/out"; fail=1; }

# --- the operator and the orchestrator keep their authority --------------------------------
# Only a runner in the initial user namespace is the host operator; a runner inside a fence
# (a supervised session running this file) is refused by design (SPEC-u2xgj).
host_runner=false
[[ "$(tr -s ' \n' ' ' </proc/self/uid_map 2>/dev/null)" == " 0 0 4294967295 " ]] && host_runner=true
if $host_runner; then
"$nogg" pause --days 1 >"$work/out" 2>&1 && [[ -f "$state/pause.json" ]] && ok "operator: pause" || bad "operator: pause"
"$nogg" resume >"$work/out" 2>&1 && [[ ! -f "$state/pause.json" ]] && ok "operator: resume" || bad "operator: resume"
"$nogg" loop add night --every 30m --prompt hi >"$work/out" 2>&1 && ok "operator: loop add" || bad "operator: loop add"
"$nogg" loop remove night >"$work/out" 2>&1 || bad "operator: loop remove"
else
  "$nogg" pause --days 1 >"$work/out" 2>&1 && bad "a fenced runner was taken for the operator" \
    || { grep -qF "nested user namespace" "$work/out" && ok "fenced runner: not the operator" || bad "fenced runner refusal text"; }
fi
record sf-orch orchestrator $$   # this shell plays the orchestrator's process
if $host_runner; then
"$nogg" pause --days 1 >"$work/out" 2>&1 \
  && grep -qF '"set_by": "sf-orch"' "$state/pause.json" && ok "orchestrator: pause, named as setter" || bad "orchestrator: pause"
"$nogg" resume >"$work/out" 2>&1 && ok "orchestrator: resume" || bad "orchestrator: resume"
else  # no orchestrator runs fenced, so a fenced runner's orchestrator record is a forgery
  "$nogg" pause --days 1 >"$work/out" 2>&1 && bad "a fenced orchestrator record was trusted" \
    || { grep -qF "claims orchestrator authority" "$work/out" && ok "fenced runner: orchestrator record refused" || bad "fenced orchestrator text"; }
fi
rm "$state/sessions/sf-orch.json"

# --- a foreign PID namespace ----------------------------------------------------------------
fenced() { unshare --user --map-current-user --pid --fork "$@"; }
if ! fenced true 2>/dev/null; then
  ok "foreign-namespace cases skipped: this host allows no unprivileged PID namespace"
  exit "$fail"
fi
touch "$work/mark"; sleep 1
snap() { find "$root/.nogging" -type f -newer "$work/mark" | sort; }
before=$(snap)
for env_name in "" "NOGG_SESSION_NAME=sf-ghost"; do
  for cmd in "pause --days 1" "resume" "loop add night --every 30m --prompt hi"; do
    # shellcheck disable=SC2086
    if fenced env $env_name "$nogg" $cmd >"$work/out" 2>&1; then bad "$cmd (${env_name:-no name}) should be refused"
    elif grep -qE "not the host's|not a known supervised session" "$work/out"; then ok "foreign namespace: $cmd refused (${env_name:-no session name})"
    else bad "$cmd refusal text"; fi
  done
done
[[ "$(snap)" == "$before" ]] && ok "refusals wrote nothing" || { echo "  wrote: $(snap)" >"$work/out"; bad "a refusal wrote state"; }
fenced "$nogg" loop list >"$work/out" 2>&1 && ok "foreign namespace: loop list answers" || bad "loop list"
# A planted record: its session process is the caller itself, live and verifiable, and its
# launcher namespace the foreign one. Neither a world-writable file nor a same-uid 0644 one
# (SPEC-u2xgj: the fence can write the store) may vouch; the nested user namespace refuses.
plant="$state/sessions/sf-planted.json"
for plan in "666 lead" "644 lead" "644 orchestrator"; do
read -r mode role <<<"$plan"
if fenced python3 - "$plant" "$nogg" "$mode" "$role" >"$work/out" 2>&1 <<'PY'
import json, os, sys
path, nogg, mode, role = sys.argv[1:5]
pid = int(os.readlink("/proc/self"))  # the host-visible PID this process keeps across exec
start = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[19]
ns = os.readlink("/proc/self/ns/pid")
json.dump({"name": "sf-planted", "role": role, "agent": "claude", "state": "running",
           "openspec_readonly": True, "session_pid": pid, "session_pid_start": start, "session_pid_ns": ns,
           "launcher_pid_ns": ns, "started_at": "2026-12-15T10:00:00+00:00"}, open(path, "w"))
os.chmod(path, int(mode, 8))
os.execv(nogg, [nogg, "pause", "--days", "1"])
PY
then bad "a planted $mode $role record admitted a foreign-namespace caller"
elif grep -qE "not the host's|refused inside supervised session|claims orchestrator authority" "$work/out" \
    && [[ ! -f "$state/pause.json" ]]; then ok "a planted $mode $role record naming the caller is refused"
else bad "planted $mode $role record refusal text"; fi
rm -f "$plant"
done
if fenced timeout 120 "$nogg" loop tick >"$work/out" 2>&1; then ok "foreign namespace: the timer's loop tick succeeds"
else bad "loop tick failed (exit $?)"; fi
# The host's own timer tick (this runner, outside the unshare) keeps working while a fence has
# planted a 0644 orchestrator record naming its own process and namespace (SPEC-u2xgj review).
fenced python3 - "$plant" <<'PY'
import json, os, sys
pid = int(os.readlink("/proc/self"))
start = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[19]
ns = os.readlink("/proc/self/ns/pid")
json.dump({"name": "sf-planted", "role": "orchestrator", "agent": "claude", "state": "running",
           "session_pid": pid, "session_pid_start": start, "session_pid_ns": ns, "launcher_pid_ns": ns,
           "started_at": "2026-12-15T10:00:00+00:00"}, open(sys.argv[1], "w"))
os.chmod(sys.argv[1], 0o644)
PY
if [[ "$(stat -c %a "$plant")" != 644 ]]; then bad "the planted record is not 0644"
elif timeout 120 "$nogg" loop tick >"$work/out" 2>&1; then ok "host runner: loop tick succeeds beside a planted 0644 record"
else bad "host loop tick failed beside a planted record (exit $?)"; fi
rm "$plant"
exit "$fail"
