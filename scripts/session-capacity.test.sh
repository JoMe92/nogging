#!/usr/bin/env bash
# Per-agent concurrent-session ceilings (TASK-HCP-003, design §3).
#
# Covered:
#   - the small checks in scripts/lib/session_capacity_test.py: schema, role
#     scope, counting, unknown liveness and the ledger lifecycle;
#   - real `session launch` commands against a stubbed tmux: a ceiling admits,
#     refuses the next launch of that agent with its scope and remedy and
#     creates nothing for it, even with --ignore-usage-gate;
#   - another agent and an excluded role still launch; test slots and the usage
#     reservation ledger are untouched by the ceiling;
#   - `session list` and `doctor` show the count and scope;
#   - two racing launches for the last slot admit exactly one;
#   - a failed launch and a crashed launcher give their slot back;
#   - an exact resume of a stopped session needs, and takes, one free slot;
#   - a lowered ceiling refuses new starts and stops nothing;
#   - unknown tmux liveness counts as live;
#   - a bad block refuses before any side effect.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -f "$here/lib/session_capacity_test.py" ]]; then
  python3 "$here/lib/session_capacity_test.py"
else
  echo "ok   - session_capacity_test.py skipped (installed consumer copy)"
fi

nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then printf '[{"id":"%s","title":"stub","labels":[]}]\n' "${2:-}"; exit 0; fi
if [[ "${1:-}" == "dep" && "${2:-}" == "list" ]]; then echo '[]'; exit 0; fi
echo "stub bd: refusing $*" >&2; exit 1
STUB
# tmux: stateful over $TMUX_STUB_DIR; TMUX_STUB_BROKEN makes every query fail
# without saying the session is gone, as a server tmux cannot reach does.
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
while [[ "${1:-}" == -L || "${1:-}" == -S || "${1:-}" == -N ]]; do
  if [[ $1 == -N ]]; then shift; else shift 2; fi
done
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
arg_after() { local flag="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$flag" ]] && { printf '%s' "$2"; return; }; shift; done; }
if [[ -n "${TMUX_STUB_BROKEN:-}" && "$cmd" != new-session ]]; then echo "error connecting to server" >&2; exit 1; fi
case "$cmd" in
  new-session) name="$(arg_after -s "$@")"; touch "$d/sess-$name" ;;
  has-session)
    name="$(arg_after -t "$@")"
    [[ -f "$d/sess-$name" ]] && exit 0
    echo "can't find session: $name" >&2; exit 1 ;;
  list-sessions) for f in "$d"/sess-*; do [[ -e "$f" ]] && echo "${f##*/sess-}"; done; exit 0 ;;
  send-keys|kill-session) name="$(arg_after -t "$@")"; rm -f "$d/sess-$name" ;;
  pipe-pane) [[ -n "${TMUX_STUB_FAIL_PIPE:-}" ]] && { echo 'injected pipe-pane failure' >&2; exit 42; } ;;
  *) : ;;
esac
exit 0
STUB
chmod +x "$work/bin/bd" "$work/bin/tmux"
export PATH="$work/bin:$PATH"
export HOME="$work/home" XDG_CACHE_HOME="$work/cache" NOGG_TEST_SLOT_ROOT="$work/test-slots"
mkdir -p "$HOME"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out"; fail=1; }

make_root() {  # make_root <dir> <session_limits JSON>
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/scripts" "$r/openspec"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" \
     "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  git init -q "$r"
  cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$r/.nogging/"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  set_limits "$r" "$2"
}
set_limits() {  # set_limits <dir> <session_limits JSON>
  python3 - "$1/.nogging/config.json" "$2" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
for key in ("session_launch_profile", "session_launch_prompt", "agent_routing_file"):
    cfg.pop(key, None)
cfg["session_stop_grace_seconds"] = 0
cfg["usage_gate"] = {"enabled": False}
cfg["session_limits"] = json.loads(sys.argv[2])
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
}

n=0
new_root() {
  n=$((n + 1)); root="$work/r$n"; make_root "$root" "$1"
  export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/t$n" CODEX_HOME="$work/codex$n"
  mkdir -p "$TMUX_STUB_DIR" "$CODEX_HOME"
}
rc=0
launch() {  # launch <bead> [args...]
  local bead="$1"; shift
  rc=0
  "$nogg" session launch --role "${ROLE:-lead}" --bead "$bead" --cwd "$root" "$@" >"$out" 2>&1 || rc=$?
}
records_for() {  # records_for <bead>: how many session records name it
  python3 - "$root/.nogging/state/sessions" "$1" <<'PY'
import json, sys
from pathlib import Path
d = Path(sys.argv[1])
print(sum(1 for p in d.glob('*.json') if not p.name.endswith('.settings.json')
          and json.loads(p.read_text()).get('bead_id') == sys.argv[2]) if d.is_dir() else 0)
PY
}
name_for() {  # name_for <bead>
  python3 - "$root/.nogging/state/sessions" "$1" <<'PY'
import json, sys
from pathlib import Path
for p in sorted(Path(sys.argv[1]).glob('*.json')):
    rec = json.loads(p.read_text())
    if not p.name.endswith('.settings.json') and rec.get('bead_id') == sys.argv[2]:
        print(rec['name'])
PY
}
pending_owners() { ls "$root/.nogging/state/session-capacity" 2>/dev/null | grep -c '\.owner$' || true; }

# --- a ceiling admits, then refuses the agent's next launch ---------------
new_root '{"max_sessions": {"claude": 1}, "exclude_roles": ["orchestrator", "specialist"]}'
launch SPEC-cap-a --agent claude
[[ $rc -eq 0 ]] && ok "first claude launch admitted under a ceiling of 1" || bad "first launch (rc=$rc)"
python3 - "$root/.nogging/state/sessions/$(name_for SPEC-cap-a).json" <<'PY' \
  && ok "record carries the admission without its reservation token" || bad "session_limit on the record"
import json, sys
gate = json.load(open(sys.argv[1]))["session_limit"]
assert gate == {"decision": "admitted", "agent": "claude", "max_sessions": 1, "in_use": 0}, gate
PY
[[ "$(pending_owners)" == 0 ]] && ok "a live session leaves no pending reservation" || bad "owner left after launch"
launch SPEC-cap-b --agent claude
[[ $rc -eq 1 ]] && grep -qF "session limit: 1 of 1 claude session(s) in use" "$out" \
  && grep -qF "not an account-wide or cross-host quota" "$out" && grep -qF "nothing is queued" "$out" \
  && ok "the next claude launch is refused naming count, scope and remedy" || bad "refusal at the ceiling (rc=$rc)"
[[ "$(records_for SPEC-cap-b)" == 0 ]] && ok "a refused launch writes no record" || bad "refused launch left a record"
launch SPEC-cap-b --agent claude --ignore-usage-gate
[[ $rc -eq 1 ]] && grep -qF "session limit:" "$out" && ok "--ignore-usage-gate does not bypass the ceiling" \
  || bad "usage override bypassed the ceiling (rc=$rc)"
launch SPEC-cap-c --agent codex
[[ $rc -eq 0 ]] && ok "codex, which has no ceiling, still launches" || bad "codex launch (rc=$rc)"
ROLE=specialist:architect launch SPEC-cap-d --agent claude
[[ $rc -eq 0 ]] && ok "an excluded role still launches claude at its ceiling" || bad "excluded role (rc=$rc)"
[[ ! -e "$NOGG_TEST_SLOT_ROOT" ]] && ok "launch admission takes no test slot" || bad "test slot root touched"
[[ ! -s "$XDG_CACHE_HOME/nogging/usage/reservations/ledger.json" ]] \
  || python3 -c "import json,sys; sys.exit(json.load(open(sys.argv[1])) != {})" \
       "$XDG_CACHE_HOME/nogging/usage/reservations/ledger.json" \
  && ok "the ceiling leaves the usage reservation ledger empty" || bad "usage ledger changed"
"$nogg" session list >"$out" 2>&1
grep -qF "session limits: claude 1/1: at its ceiling, new claude launches are refused" "$out" \
  && grep -qF "this project on this host" "$out" && grep -qF "roles not counted: orchestrator, specialist" "$out" \
  && ok "session list shows the count, ceiling and scope" || bad "session list limits line"
"$nogg" doctor >"$out" 2>&1 || true
grep -qF "NOTE  session limits (this project on this host; not an account-wide or cross-host quota" "$out" \
  && grep -qF "claude 1/1: at its ceiling" "$out" && ok "doctor notes the count and scope" || bad "doctor limits note"
! grep -qF "session-capacity (" "$out" && ok "doctor owns the ledger directory" || bad "ledger listed as unowned state"

# --- an exact resume of a stopped session takes the freed slot -------------
resume_id=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['claude_session_id'])" \
  "$root/.nogging/state/sessions/$(name_for SPEC-cap-a).json")
"$nogg" session stop "$(name_for SPEC-cap-a)" >/dev/null 2>&1
launch SPEC-cap-a --agent claude --resume "$resume_id"
[[ $rc -eq 0 ]] && ok "the exact resume of a stopped session is admitted into its freed slot" \
  || bad "exact resume after stop (rc=$rc)"
launch SPEC-cap-b --agent claude
[[ $rc -eq 1 ]] && ok "the resumed session holds the slot as a new live process" || bad "resume did not count (rc=$rc)"

# --- a lowered ceiling refuses new starts and stops nothing ----------------
new_root '{"max_sessions": {"claude": 2}}'
launch SPEC-low-a --agent claude; launch SPEC-low-b --agent claude
set_limits "$root" '{"max_sessions": {"claude": 1}}'
launch SPEC-low-c --agent claude
live=$(ls "$TMUX_STUB_DIR" | grep -c '^sess-' || true)
[[ $rc -eq 1 ]] && grep -qF "2 of 1 claude" "$out" && [[ $live == 2 ]] \
  && ok "a lowered ceiling refuses a new start and both sessions keep running" || bad "lowered ceiling (rc=$rc live=$live)"
! grep -qE "^(kill-session|send-keys)" "$TMUX_STUB_DIR/calls.log" \
  && ok "nothing is stopped to satisfy the lower ceiling" || bad "a session was signalled"

# --- unknown tmux liveness counts as live ---------------------------------
TMUX_STUB_BROKEN=1 launch SPEC-low-c --agent claude
[[ $rc -eq 1 ]] && grep -qF "2 with unknown liveness counted as live" "$out" && ok "with tmux unreachable the sessions still count" \
  || bad "unknown liveness admitted a launch (rc=$rc)"
TMUX_STUB_BROKEN=1 "$nogg" session list >"$out" 2>&1
grep -qF "claude 2/1 (2 unknown liveness)" "$out" && ok "session list reports unknown liveness" \
  || bad "unknown liveness in session list"

# --- a failed launch gives its slot back -----------------------------------
new_root '{"max_sessions": {"claude": 1}}'
TMUX_STUB_FAIL_PIPE=1 launch SPEC-fail-a --agent claude
[[ $rc -ne 0 ]] && [[ "$(pending_owners)" == 0 ]] && ok "a failed launch leaves no reservation" \
  || bad "failed launch (rc=$rc owners=$(pending_owners))"
launch SPEC-fail-b --agent claude
[[ $rc -eq 0 ]] && ok "the slot of a failed launch is free again" || bad "slot after failure (rc=$rc)"

# --- a crashed launcher's reservation is reconciled -------------------------
new_root '{"max_sessions": {"claude": 1}}'
python3 - "$here/lib" "$root/.nogging/state/session-capacity" <<'PY'
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import session_capacity as sc
sc.Ledger(sys.argv[2]).admit("claude", "lead", 1, lambda: (set(), set()))
PY
[[ "$(pending_owners)" == 1 ]] || bad "crash fixture holds no reservation"
launch SPEC-crash-a --agent claude
[[ $rc -eq 0 ]] && [[ "$(pending_owners)" == 0 ]] \
  && ok "a crashed launcher's reservation is dropped once its owner lock is free" || bad "crash recovery (rc=$rc)"

# --- two racing launches for the last slot admit one -----------------------
new_root '{"max_sessions": {"claude": 1}}'
set +e
"$nogg" session launch --agent claude --role lead --bead SPEC-race-a --cwd "$root" >"$work/race-a.log" 2>&1 &
pid_a=$!
"$nogg" session launch --agent claude --role lead --bead SPEC-race-b --cwd "$root" >"$work/race-b.log" 2>&1 &
pid_b=$!
wait "$pid_a"; rc_a=$?
wait "$pid_b"; rc_b=$?
set -e
[[ "$rc_a:$rc_b" == 0:1 || "$rc_a:$rc_b" == 1:0 ]] && cat "$work/race-a.log" "$work/race-b.log" | grep -qF "session limit:" \
  && ok "two racing launches admit exactly one; the other gets the limit reason" \
  || { cat "$work/race-a.log" "$work/race-b.log" >"$out"; bad "race ($rc_a:$rc_b)"; }

# --- a bad block refuses before any side effect -----------------------------
new_root '{"max_sessions": {"claude": 0}}'
launch SPEC-bad-a --agent codex
[[ $rc -eq 1 ]] && grep -qF "invalid session_limits in .nogging/config.json" "$out" \
  && [[ "$(records_for SPEC-bad-a)" == 0 ]] && ! grep -qF new-session "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
  && ok "a bad session_limits block refuses every launch before any side effect" || bad "bad block (rc=$rc)"
"$nogg" doctor >"$out" 2>&1 || true
grep -qF "FAIL  session limits: invalid session_limits" "$out" && ok "doctor fails a bad block" || bad "doctor bad block"

exit $fail
