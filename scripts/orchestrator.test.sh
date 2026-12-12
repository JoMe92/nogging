#!/usr/bin/env bash
# Regression checks for `scripts/nogg orchestrator ...` (TASK-ORC-012).
#
# tmux, claude, systemctl and loginctl are all STUBBED (PATH-injected, the same
# technique as scripts/session.test.sh): no real service, tmux server or Claude
# process is ever started. The tmux stub is stateful over $TMUX_STUB_DIR so the
# supervisor's "block until the session exits" poll is observable — the test
# removes the marker file to stand in for the session ending.
#
# Covered:
#   - `run` cold start: acquires the lock, creates the singleton session, blocks
#     on the poll, then releases the lock and exits non-zero when it ends;
#   - `status` is read-only; `stop` stops and disables the unit;
#   - `restart` is refused inside the session and otherwise stops, then starts.
# The lock primitive is owned by orchestrator-lock.test.sh.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
# The pure selection, state and trust decisions (source-only; an installed consumer skips).
if [[ -f "$here/lib/orchestrator_selection_test.py" ]]; then
  python3 "$here/lib/orchestrator_selection_test.py"
fi
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

fail=0
check()  { if grep -qF -- "$2" "$out"; then echo "ok   - $1"; else echo "FAIL - $1 (missing: $2)"; cat "$out"; fail=1; fi; }
refute() { if grep -qF -- "$2" "$out"; then echo "FAIL - $1 (present: $2)"; cat "$out"; fail=1; else echo "ok   - $1"; fi; }

# --- stubs ---------------------------------------------------------------
mkdir -p "$work/bin"

cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
arg_after(){ local f="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$f" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session)  touch "$d/sess-$(arg_after -s "$@")" ;;
  has-session)  [[ -f "$d/sess-$(arg_after -t "$@")" ]] ;;
  list-sessions) for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  kill-session)
    n="$(arg_after -t "$@")"
    rm -f "$d/sess-$n" ;;
  send-keys)
    n="$(arg_after -t "$@")"
    [[ -z "${TMUX_STUB_IGNORE_SIGINT:-}" ]] && rm -f "$d/sess-$n" ;;
  pipe-pane|kill-server|attach) : ;;
  *) : ;;
esac
STUB

cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "show" ]] && { printf '[{"id":"%s","title":"x"}]\n' "${2:-}"; exit 0; }
exit 1
STUB

cat >"$work/bin/claude" <<'STUB'
#!/usr/bin/env bash
printf 'claude %s\n' "$*" >>"${CLAUDE_LOG:?}"
STUB

cat >"$work/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
d="${SYSTEMCTL_STATE_DIR:-}"
if [[ -n "$d" ]]; then
  mkdir -p "$d"
  printf '%s\n' "$*" >>"$d/calls.log"
fi
[[ "${1:-}" == "--user" ]] && shift || true
sub="${1:-}"; unit="${2:-}"
case "$sub" in
  is-enabled) cat "${d}/enabled" 2>/dev/null || { echo "not-found"; exit 1; } ;;
  is-active)  cat "${d}/active"  2>/dev/null || { echo "inactive"; exit 3; } ;;
  stop|disable)
    [[ -n "$d" ]] && { echo "disabled" >"${d}/enabled"; echo "inactive" >"${d}/active"; } ;;
  start)
    [[ -n "$d" ]] && { echo "enabled" >"${d}/enabled"; echo "active" >"${d}/active"; } ;;
  restart)
    [[ -n "$d" ]] && { echo "enabled" >"${d}/enabled"; echo "active" >"${d}/active"; } ;;
  *) : ;;
esac
STUB

cat >"$work/bin/loginctl" <<'STUB'
#!/usr/bin/env bash
echo "Linger=${LINGER_STATE:-no}"
STUB

chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"

# make_root <dir> — a minimal Nogging checkout with a low poll interval
make_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/scripts"
  cp -r "$repo_root/.nogging/launch-profiles" "$r/.nogging/"
  cp -r "$repo_root/.nogging/launch-prompts" "$r/.nogging/"
  ln -sf "$repo_root/scripts/session-launch" "$r/scripts/session-launch"
  ln -sf "$repo_root/scripts/session-log-writer" "$r/scripts/session-log-writer"
  ln -sf "$repo_root/scripts/openspec-sandbox" "$r/scripts/openspec-sandbox"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  python3 - "$r/.nogging/config.json" "$r/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg["orchestrator_poll_seconds"] = 0.2
cfg["orchestrator_lock_ttl_seconds"] = 3600
cfg["session_stop_grace_seconds"] = 0.5
json.dump(cfg, open(sys.argv[2], "w"), indent=2)
PY
  # `orchestrator run` sets its own commit identity on the shared checkout
  # (TASK-ACI-003), so the fixture needs to actually be a git repository.
  git -C "$r" init -q
  git -C "$r" config user.email operator@example.invalid
  git -C "$r" config user.name 'Operator'
  git -C "$r" add -A && git -C "$r" commit -q -m 'chore: seed orchestrator fixture [SPEC-000]'
}
record() { python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get(sys.argv[2]))" "$1" "$2"; }

# ===========================================================================
# run: cold start acquires the lock, creates the session, then releases on exit
# ===========================================================================
root="$work/run"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/run-tmux"; mkdir -p "$TMUX_STUB_DIR"
export CLAUDE_LOG="$work/run-claude.log"; : >"$CLAUDE_LOG"
name="nogg-orchestrator-run"

( set +e; "$nogg" orchestrator run >"$work/run.out" 2>&1; echo "$?" >"$work/run.rc" ) &
for _ in $(seq 1 80); do [[ -f "$TMUX_STUB_DIR/sess-$name" ]] && break; sleep 0.1; done
[[ -f "$TMUX_STUB_DIR/sess-$name" ]] \
  && echo "ok   - run: created the singleton tmux session" \
  || { echo "FAIL - run: no session created"; fail=1; }
[[ -f "$root/.nogging/locks/orchestrator.lock" ]] \
  && echo "ok   - run: holds the orchestrator lock while supervising" \
  || { echo "FAIL - run: lock not held"; fail=1; }
[[ "$(record "$root/.nogging/state/sessions/$name.json" floor_lifted)" == "True" ]] \
  && echo "ok   - run: the session record is FULL-ACCESS (floor_lifted)" \
  || { echo "FAIL - run: floor_lifted not set"; fail=1; }
budget=$(python3 -c '
import json, sys
env = json.load(open(sys.argv[1]))["env"]
print(env["CLAUDE_CODE_AUTO_COMPACT_WINDOW"], env["CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS"])' "$root/.nogging/state/sessions/$name.settings.json")
[[ "$budget" == "200000 100000" ]] \
  && echo "ok   - run: the context budget reaches the effective settings" \
  || { echo "FAIL - run: context budget: $budget"; fail=1; }
[[ "$(git -C "$root" config --worktree --get user.name)" == "Nogging Orchestrator" ]] \
  && echo "ok   - run: sets the Nogging Orchestrator identity on the shared checkout (TASK-ACI-003)" \
  || { echo "FAIL - run: user.name is $(git -C "$root" config --get user.name 2>/dev/null || echo unset)"; fail=1; }
[[ "$(git -C "$root" config --worktree --get user.email)" == "orchestrator@nogging.bot" ]] \
  && echo "ok   - run: sets the orchestrator@nogging.bot identity email" \
  || { echo "FAIL - run: user.email is $(git -C "$root" config --get user.email 2>/dev/null || echo unset)"; fail=1; }
# the launch settle window must pass (the record turns running) before the session ends
for _ in $(seq 1 100); do grep -q '^launched ' "$work/run.out" 2>/dev/null && break; sleep 0.1; done
rm -f "$TMUX_STUB_DIR/sess-$name"     # the session ends
for _ in $(seq 1 80); do [[ -f "$work/run.rc" ]] && break; sleep 0.1; done
[[ "$(cat "$work/run.rc" 2>/dev/null)" == "1" ]] \
  && echo "ok   - run: exits non-zero when the session ends (so the unit restarts it)" \
  || { echo "FAIL - run: exit code was $(cat "$work/run.rc" 2>/dev/null)"; fail=1; }
[[ ! -f "$root/.nogging/locks/orchestrator.lock" ]] \
  && echo "ok   - run: releases the lock on exit" \
  || { echo "FAIL - run: lock not released"; fail=1; }
[[ "$(record "$root/.nogging/state/sessions/$name.json" state)" == "stopped" ]] \
  && echo "ok   - run: marks the record terminal when the session ends" \
  || { echo "FAIL - run: record state is $(record "$root/.nogging/state/sessions/$name.json" state)"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# status is read-only; stop is idempotent
# ===========================================================================
root="$work/status"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/status-tmux"; mkdir -p "$TMUX_STUB_DIR"
export SYSTEMCTL_STATE_DIR="$work/status-sysd"; mkdir -p "$SYSTEMCTL_STATE_DIR"
echo "enabled" >"$SYSTEMCTL_STATE_DIR/enabled"
echo "active"  >"$SYSTEMCTL_STATE_DIR/active"
export LINGER_STATE="no"

"$nogg" orchestrator status >"$out" 2>&1
check "status: names the per-repo unit"      "nogg-orchestrator-status.service"
[[ -z "$(ls -A "$root/.nogging/state/sessions" 2>/dev/null)" ]] \
  && echo "ok   - status: wrote no session state (read-only)" \
  || { echo "FAIL - status: mutated session state"; fail=1; }

"$nogg" orchestrator stop >"$out" 2>&1 \
  || { echo "FAIL - stop: errored"; cat "$out"; fail=1; }
check "stop: reports stopped and disabled" "stopped and disabled"
[[ "$(cat "$SYSTEMCTL_STATE_DIR/enabled")" == "disabled" ]] \
  && echo "ok   - stop: the unit stays disabled" \
  || { echo "FAIL - stop: unit not disabled"; fail=1; }

# ===========================================================================
# restart: refused when invoked from within the orchestrator session itself
# ===========================================================================
NOGG_SESSION_NAME="nogg-orchestrator-status" "$nogg" orchestrator restart >"$out" 2>&1 \
  && { echo "FAIL - restart: inside-session restart should be refused"; cat "$out"; fail=1; } \
  || echo "ok   - restart: inside-session restart is refused"
check "restart: names refusal reason" "refusing to restart orchestrator from within its own session"
check "restart: hints at external shell" "external shell"

NOGG_SESSION_ROLE="orchestrator" "$nogg" orchestrator restart >"$out" 2>&1 \
  && { echo "FAIL - restart: inside-session role restart should be refused"; cat "$out"; fail=1; } \
  || echo "ok   - restart: inside-session role restart is refused"
check "restart: role names refusal reason" "refusing to restart orchestrator from within its own session"
unset NOGGING_ROOT

# ===========================================================================
# restart: terminates live session, stops/starts unit, records exit reason
# ===========================================================================
root="$work/restart"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/restart-tmux"; mkdir -p "$TMUX_STUB_DIR"
export SYSTEMCTL_STATE_DIR="$work/restart-sysd"; mkdir -p "$SYSTEMCTL_STATE_DIR"
echo "enabled" >"$SYSTEMCTL_STATE_DIR/enabled"
echo "active"  >"$SYSTEMCTL_STATE_DIR/active"
name="nogg-orchestrator-restart"
unit="$name.service"

mkdir -p "$root/.nogging/state/sessions"
touch "$TMUX_STUB_DIR/sess-$name"     # live orchestrator tmux session exists
cat >"$root/.nogging/state/sessions/$name.json" <<JSON
{"name":"$name","role":"orchestrator","bead_id":null,"state":"running","floor_lifted":true,"backend_ref":"$name"}
JSON

"$nogg" orchestrator restart >"$out" 2>&1 \
  || { echo "FAIL - restart: errored"; cat "$out"; fail=1; }
check "restart: reports restarted" "restarted ($unit)"

grep -qF " stop $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && echo "ok   - restart: calls systemctl stop" \
  || { echo "FAIL - restart: systemctl stop not called"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
grep -qF " start $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && echo "ok   - restart: calls systemctl start" \
  || { echo "FAIL - restart: systemctl start not called"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
grep -qF " restart $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && { echo "FAIL - restart: systemctl restart called unexpectedly"; fail=1; } \
  || echo "ok   - restart: does not call systemctl restart"

python3 -c '
import sys
calls = open(sys.argv[1]).read()
stop_pos = calls.find(" stop ")
start_pos = calls.find(" start ")
assert stop_pos != -1 and start_pos != -1 and stop_pos < start_pos, f"expected stop before start in {calls}"
' "$SYSTEMCTL_STATE_DIR/calls.log" \
  && echo "ok   - restart: stop precedes start" \
  || { echo "FAIL - restart: stop did not precede start"; fail=1; }

[[ ! -f "$TMUX_STUB_DIR/sess-$name" ]] \
  && echo "ok   - restart: live tmux session terminated" \
  || { echo "FAIL - restart: tmux session still exists"; fail=1; }

[[ "$(record "$root/.nogging/state/sessions/$name.json" state)" == "stopped" ]] \
  && echo "ok   - restart: session record transitioned to stopped" \
  || { echo "FAIL - restart: record state is $(record "$root/.nogging/state/sessions/$name.json" state)"; fail=1; }
[[ "$(record "$root/.nogging/state/sessions/$name.json" exit_reason)" == "restarted by operator" ]] \
  && echo "ok   - restart: session record exit_reason is 'restarted by operator'" \
  || { echo "FAIL - restart: record exit_reason is $(record "$root/.nogging/state/sessions/$name.json" exit_reason)"; fail=1; }
unset NOGGING_ROOT

if [[ $fail -ne 0 ]]; then echo "orchestrator checks failed" >&2; exit 1; fi
echo "all orchestrator checks passed"
