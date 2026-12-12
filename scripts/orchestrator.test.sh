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
# The pure recovery decisions: resume, adoption and legacy reading (TASK-DRO-004; likewise).
if [[ -f "$here/lib/orchestrator_recovery_test.py" ]]; then
  python3 "$here/lib/orchestrator_recovery_test.py"
fi
# The pure Happier adapter: environment, attribution, readiness, stop verdict (TASK-DRO-005).
if [[ -f "$here/lib/orchestrator_happier_test.py" ]]; then
  python3 "$here/lib/orchestrator_happier_test.py"
fi
# The pure status document, its schema and example (TASK-DRO-006; source-only likewise).
if [[ -f "$here/lib/orchestrator_status_test.py" ]]; then
  python3 "$here/lib/orchestrator_status_test.py"
fi
# The pure authority per runtime and role (TASK-DRO-003; source-only likewise).
if [[ -f "$here/lib/orchestrator_authority_test.py" ]]; then
  python3 "$here/lib/orchestrator_authority_test.py"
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
  has-session)
    if [[ -n "${TMUX_STUB_UNREACHABLE:-}" ]]; then echo "error connecting to the server (Permission denied)" >&2; exit 1; fi
    n="$(arg_after -t "$@")"
    [[ -f "$d/sess-$n" ]] || { echo "can't find session: $n" >&2; exit 1; } ;;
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
if [[ -n "${SYSTEMCTL_FAIL:-}" && "$sub" == "$SYSTEMCTL_FAIL" ]]; then
  echo "Job for $unit failed because the control process exited with error code." >&2
  exit 1
fi
case "$sub" in
  is-enabled) cat "${d}/enabled" 2>/dev/null || { echo "not-found"; exit 1; } ;;
  is-active)  cat "${d}/active"  2>/dev/null || { echo "inactive"; exit 3; } ;;
  stop|disable)
    [[ -n "$d" ]] && { echo "disabled" >"${d}/enabled"; echo "inactive" >"${d}/active"; } ;;
  enable)
    [[ -n "$d" ]] && echo "enabled" >"${d}/enabled" ;;
  start)
    if [[ -n "${SYSTEMCTL_HOLD_START:-}" ]]; then   # hold until the test releases it
      touch "$d/start-entered"
      for _ in $(seq 1 200); do [[ -f "$d/start-release" ]] && break; sleep 0.05; done
    fi
    [[ -n "$d" ]] && { echo "enabled" >"${d}/enabled"; echo "active" >"${d}/active"; } ;;
  restart)
    [[ -n "$d" ]] && { echo "enabled" >"${d}/enabled"; echo "active" >"${d}/active"; } ;;
  *) : ;;
esac
STUB

# Codex and Happier must never run during a start: their stubs only record a call.
for runtime in codex happier; do
  cat >"$work/bin/$runtime" <<STUB
#!/usr/bin/env bash
printf '$runtime %s\\n' "\$*" >>"\${RUNTIME_CALLS:?}"
STUB
done

cat >"$work/bin/loginctl" <<'STUB'
#!/usr/bin/env bash
printf 'loginctl %s\n' "$*" >>"${LOGINCTL_CALLS:-/dev/null}"
echo "Linger=${LINGER_STATE:-no}"
STUB

chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"
export RUNTIME_CALLS="$work/runtime-calls.log"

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
python3 - "$root/.nogging/state/sessions/$name.json" <<'PY' \
  && echo "ok   - run: the Claude orchestrator alone records FULL-ACCESS with the floor lifted" \
  || { echo "FAIL - run: the Claude authority block"; fail=1; }
import json, sys
auth = json.load(open(sys.argv[1]))["authority"]
assert (auth["label"], auth["command_floor"], auth["host_access"]) == ("FULL-ACCESS", "lifted", False), auth
assert auth["provenance"]["path"].endswith("orchestrator.json"), auth
PY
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

# A live Codex orchestrator shows its host access with the floor retained, never
# FULL-ACCESS, even when a record claims floor_lifted (TASK-DRO-003).
mkdir -p "$root/.nogging/state/sessions"
touch "$TMUX_STUB_DIR/sess-nogg-orchestrator-status"
cat >"$root/.nogging/state/sessions/nogg-orchestrator-status.json" <<'JSON'
{"name":"nogg-orchestrator-status","role":"orchestrator","agent":"codex","bead_id":null,"state":"running",
 "floor_lifted":true,"profile":"orchestrator","backend":"tmux","backend_ref":"nogg-orchestrator-status",
 "log_path":"/nonexistent/nogg-orchestrator-status.log","requested_model":"gpt-6-luna","model_source":"profile","reasoning_effort":"medium",
 "reasoning_effort_source":"profile","authority":{"label":"HOST-ACCESS (command floor retained)","host_access":true,
 "rules":{"loaded":"verified"}}}
JSON
"$nogg" orchestrator status >"$out" 2>&1
check "status: a Codex orchestrator shows HOST-ACCESS with the floor retained" "codex HOST-ACCESS (command floor retained)"
check "status: the Codex orchestrator's model and effort" "gpt-6-luna effort=medium (profile)"
refute "status: a Codex orchestrator never shows FULL-ACCESS" "FULL-ACCESS"
"$nogg" doctor >"$out" 2>&1 || true
check "doctor: the live Codex orchestrator's label" "a HOST-ACCESS (command floor retained) session is live"
refute "doctor: a Codex orchestrator never shows FULL-ACCESS" "FULL-ACCESS session is live"

# The same selection reads the same on every surface (TASK-DRO-006, design Decision 6): the
# status text and its versioned JSON, `session list`, `doctor` and `recover` name the
# selection, its trust preflight, authority, retained floor and exact-resume state.
"$nogg" orchestrator status >"$out" 2>&1
check "status: the selection of a live Codex record" "selection: codex/native (none saved)"
check "status: the exact-trust preflight" "  trust:   "
check "status: the authority with its retained floor" "authority: HOST-ACCESS (command floor retained), floor retained"
check "status: exact resume is verified for Codex/native" "exact resume: verified"
"$nogg" session list >"$out" 2>&1
check "list: the orchestrator line names selection, trust and floor" \
  "  orchestrator: selection codex/native; trust "
check "list: the retained floor" "floor retained; exact resume verified"
"$nogg" doctor >"$out" 2>&1 || true
check "doctor: the orchestrator note names the selection and floor" \
  "orchestrator: selection codex/native; trust "
"$nogg" orchestrator status --json >"$out" 2>&1
python3 - "$out" <<'PY' && echo "ok   - status --json: versioned, with the floor and an honest unknown usage" \
  || { echo "FAIL - status --json"; cat "$out"; fail=1; }
import json, sys
d = json.load(open(sys.argv[1]))
assert d["schema_version"] == 1, d
assert (d["selection"]["agent"], d["selection"]["control"]) == ("codex", "native"), d["selection"]
assert d["authority"]["floor"] == "retained" and d["resume"]["exact_verified"] is True, d
assert d["usage"]["state"] == "unknown" and "source_id" not in d["usage"], d["usage"]
assert d["trust"]["status"] and isinstance(d["prerequisites"]["problems"], list), d
PY
rm -f "$TMUX_STUB_DIR/sess-nogg-orchestrator-status" "$root/.nogging/state/sessions/nogg-orchestrator-status.json"

# Codex/happier: exact resume is not verified, shown on every surface, with the IDs it holds
# and the readiness it has not observed.
touch "$TMUX_STUB_DIR/sess-nogg-orchestrator-status"
cat >"$root/.nogging/state/sessions/nogg-orchestrator-status.json" <<'JSON'
{"name":"nogg-orchestrator-status","role":"orchestrator","agent":"codex","control":"happier","state":"running",
 "profile":"orchestrator","backend":"tmux","backend_ref":"nogg-orchestrator-status","log_path":"/nonexistent/x.log",
 "happier_session_id":"remote-7","codex_thread_id":"00000000-0000-4000-8000-0000000000c7","exit_reason":null,
 "authority":{"host_access":true,"rules":{"loaded":"unverified"}}}
JSON
"$nogg" session list >"$out" 2>&1
check "list: Codex/happier exact resume is not verified" "exact resume not verified for codex/happier"
check "list: Codex/happier names its remote and Codex IDs" "conversation 00000000-0000-4000-8000-0000000000c7; remote remote-7"
check "list: Codex/happier readiness is unobserved, not guessed" "ready unobserved"
check "list: an unverified floor is never shown as retained" "floor unverified"
refute "list: Codex/happier is not floor retained" "floor retained"
"$nogg" doctor >"$out" 2>&1 || true
check "doctor: Codex/happier exact resume is not verified" "exact resume not verified for codex/happier"
check "doctor: usage is attributed to the exact thread" "usage attributed"
rm -f "$TMUX_STUB_DIR/sess-nogg-orchestrator-status" "$root/.nogging/state/sessions/nogg-orchestrator-status.json"

# A wrapped record without any attributable thread: usage unknown, never zero.
touch "$TMUX_STUB_DIR/sess-nogg-orchestrator-status"
cat >"$root/.nogging/state/sessions/nogg-orchestrator-status.json" <<'JSON'
{"name":"nogg-orchestrator-status","role":"orchestrator","agent":"codex","control":"happier","state":"running",
 "backend":"tmux","backend_ref":"nogg-orchestrator-status","log_path":"/nonexistent/x.log"}
JSON
"$nogg" doctor >"$out" 2>&1 || true
check "doctor: a wrapped record with no usage source reports unknown usage" "usage unknown"
refute "doctor: unknown usage is not reported as a total" "tokens"
rm -f "$TMUX_STUB_DIR/sess-nogg-orchestrator-status" "$root/.nogging/state/sessions/nogg-orchestrator-status.json"

# A legacy record (no agent field) with verified Claude identity is Claude/native with its own
# ID; one without verified identity is unknown, never a guessed Claude.
legacy_id=00000000-0000-4000-8000-0000000000d6
touch "$TMUX_STUB_DIR/sess-nogg-orchestrator-status"
cat >"$root/.nogging/state/sessions/nogg-orchestrator-status.json" <<JSON
{"name":"nogg-orchestrator-status","role":"orchestrator","state":"running","floor_lifted":true,
 "backend":"tmux","backend_ref":"nogg-orchestrator-status","log_path":"/nonexistent/x.log",
 "claude_session_id":"$legacy_id","command":["claude","--session-id","$legacy_id"]}
JSON
"$nogg" orchestrator status >"$out" 2>&1
check "legacy: a verified legacy record is Claude/native" "selection: claude/native"
check "legacy: its own exact conversation is kept" "conversation: $legacy_id"
check "legacy: it keeps FULL-ACCESS with the floor lifted" "authority: FULL-ACCESS, floor lifted"
"$nogg" session list >"$out" 2>&1
check "legacy: the list line reads it as Claude/native" "  orchestrator: selection claude/native; "
cat >"$root/.nogging/state/sessions/nogg-orchestrator-status.json" <<JSON
{"name":"nogg-orchestrator-status","role":"orchestrator","state":"running",
 "backend":"tmux","backend_ref":"nogg-orchestrator-status","log_path":"/nonexistent/x.log",
 "claude_session_id":"$legacy_id"}
JSON
"$nogg" session list >"$out" 2>&1
check "legacy: an unverified legacy record is not read as Claude" "selection unknown"
rm -f "$TMUX_STUB_DIR/sess-nogg-orchestrator-status" "$root/.nogging/state/sessions/nogg-orchestrator-status.json"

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
# The record is this orchestrator's own: role, name, main checkout, runtime and its ID.
cat >"$root/.nogging/state/sessions/$name.json" <<JSON
{"name":"$name","role":"orchestrator","bead_id":null,"state":"running","floor_lifted":true,"backend_ref":"$name",
 "agent":"claude","control":"native","working_dir":"$(cd "$root" && pwd -P)",
 "claude_session_id":"00000000-0000-4000-8000-0000000000aa"}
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

# ===========================================================================
# start: selection, preflight and service (dual-runtime-orchestrator TASK-DRO-002)
# A temporary HOME holds every user-global file; its hashes must never change.
# ===========================================================================
home="$work/home"; mkdir -p "$home"
export HOME="$home" CODEX_HOME="$home/.codex"
unset HAPPIER_HOME_DIR XDG_CONFIG_HOME
mkdir -p "$CODEX_HOME" "$home/.happier/servers/local"
: >"$CODEX_HOME/auth.json"
printf '{"activeServerId": "local"}\n' >"$home/.happier/settings.json"
printf 'redacted\n' >"$home/.happier/servers/local/access.key"
global_hashes() { (cd "$home" && find . -type f -print0 | sort -z | xargs -0 sha256sum); }
# baseline / globals_kept <label>: the hashes after the operator's preparation, then compared
baseline() { hashes_before="$(global_hashes)"; }
globals_kept() {
  if [[ "$(global_hashes)" == "$hashes_before" ]]; then echo "ok   - $1: every user-global file hash is unchanged"
  else echo "FAIL - $1: user-global files changed"; diff <(echo "$hashes_before") <(global_hashes); fail=1; fi
}
# trust_codex <repo> — the operator's own prior preparation, written by the test
trust_codex() { printf '[projects."%s"]\ntrust_level = "trusted"\n' "$1" >"$CODEX_HOME/config.toml"; }
state_of() { python3 -c '
import json, sys
s = json.load(open(sys.argv[1]))
print(s["version"], (s["selection"] or {}).get("agent"), (s["selection"] or {}).get("control"),
      ",".join(sorted(s["checkpoints"])))' "$1"; }
# start_root <name> — a fresh checkout with its rendered unit and empty service state
start_root() {
  root="$work/$1"; make_root "$root"; root="$(cd "$root" && pwd -P)"
  mkdir -p "$root/systemd"
  printf '[Service]\nExecStart=%s/scripts/nogg orchestrator run\n' "$root" >"$root/systemd/nogg-orchestrator-$1.service"
  export NOGGING_ROOT="$root"
  export TMUX_STUB_DIR="$work/$1-tmux"; mkdir -p "$TMUX_STUB_DIR"
  export SYSTEMCTL_STATE_DIR="$work/$1-sysd"; mkdir -p "$SYSTEMCTL_STATE_DIR"
  export CLAUDE_LOG="$work/$1-claude.log"; : >"$CLAUDE_LOG"
  state="$root/.nogging/state/orchestrator.json"
  unit="nogg-orchestrator-$1.service"
}
: >"$RUNTIME_CALLS"
export LOGINCTL_CALLS="$work/loginctl-calls.log"

# --- Legacy installation starts Claude --------------------------------------
start_root legacy; baseline
"$nogg" orchestrator start >"$out" 2>&1 || { echo "FAIL - legacy start: errored"; cat "$out"; fail=1; }
check "legacy start: starts Claude/native" "started claude/native ($unit)"
[[ "$(state_of "$state")" == "1 claude native claude/native,codex/happier,codex/native" ]] \
  && echo "ok   - legacy start: records version-1 Claude/native with one slot per selection" \
  || { echo "FAIL - legacy start: state is $(state_of "$state" 2>&1)"; fail=1; }
grep -qxF -- "--user enable $root/systemd/$unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && grep -qxF -- "--user daemon-reload" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && grep -qxF -- "--user start $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && echo "ok   - legacy start: installs the rendered unit, reloads and starts it" \
  || { echo "FAIL - legacy start: systemctl calls"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
[[ ! -s "$CLAUDE_LOG" ]] && ! grep -q '^new-session' "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
  && echo "ok   - legacy start: spawns no agent itself (the service runs it)" \
  || { echo "FAIL - legacy start: an agent or tmux session was started directly"; fail=1; }
check "legacy start: names lingering without enabling it" "loginctl enable-linger"
! grep -q 'enable-linger' "$LOGINCTL_CALLS" 2>/dev/null \
  && echo "ok   - legacy start: never runs loginctl enable-linger" \
  || { echo "FAIL - legacy start: enabled lingering"; cat "$LOGINCTL_CALLS"; fail=1; }
calls_before="$(wc -l <"$SYSTEMCTL_STATE_DIR/calls.log")"
"$nogg" orchestrator start --agent claude >"$out" 2>&1 || { echo "FAIL - repeat start errored"; cat "$out"; fail=1; }
check "repeat start: the same healthy selection is idempotent" "already running"
! tail -n +"$((calls_before + 1))" "$SYSTEMCTL_STATE_DIR/calls.log" | grep -qE ' (enable|start|daemon-reload)' \
  && echo "ok   - repeat start: no further enable or start" \
  || { echo "FAIL - repeat start: changed the service"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
echo "disabled" >"$SYSTEMCTL_STATE_DIR/enabled"     # running, but would not come back
"$nogg" orchestrator start >"$out" 2>&1 || { echo "FAIL - repeat start of a disabled unit errored"; cat "$out"; fail=1; }
check "repeat start: re-enables a running but disabled unit" "re-enabled the unit"
grep -qxF -- "--user enable $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && [[ "$(grep -c -- '--user start ' "$SYSTEMCTL_STATE_DIR/calls.log")" == "1" ]] \
  && echo "ok   - repeat start: enables without a second start" \
  || { echo "FAIL - repeat start: systemctl calls"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
"$nogg" orchestrator status >"$out" 2>&1
check "status: shows the saved selection" "selection: claude/native"
globals_kept "legacy start"

# --- Unprepared repository is refused before Happier can auto-trust it ------
start_root unprepared
printf '[projects."%s"]\ntrust_level = "trusted"\n' "$(dirname "$root")" >"$CODEX_HOME/config.toml"
baseline
for control in happier native; do
  "$nogg" orchestrator start --agent codex --control "$control" >"$out" 2>&1 \
    && { echo "FAIL - unprepared $control: start succeeded"; cat "$out"; fail=1; } \
    || echo "ok   - unprepared $control: start is refused"
  check "unprepared $control: a trusted parent is not trust" "is ancestor-only"
  check "unprepared $control: names the operator's own preparation" "run \`codex\` in $root"
done
globals_kept "unprepared"
rm "$CODEX_HOME/config.toml"; baseline
"$nogg" orchestrator start --agent codex >"$out" 2>&1 && { echo "FAIL - no Codex config: started"; fail=1; }
globals_kept "no Codex configuration"
check "unprepared: missing Codex configuration is not trust" "Codex trust for $root is missing"
[[ ! -s "$RUNTIME_CALLS" ]] \
  && echo "ok   - unprepared: neither codex nor happier was run" \
  || { echo "FAIL - unprepared: a runtime ran"; cat "$RUNTIME_CALLS"; fail=1; }
[[ ! -e "$state" ]] && ! grep -qE ' (enable|daemon-reload|start)( |$)' "$SYSTEMCTL_STATE_DIR/calls.log" 2>/dev/null \
  && echo "ok   - unprepared: no selection recorded and the service untouched" \
  || { echo "FAIL - unprepared: state or service changed"; fail=1; }

# --- Unsupported remote control refuses before mutation --------------------
start_root unsupported
trust_codex "$root"; baseline
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 \
  && { echo "FAIL - unsupported: a Codex/happier without a verified Happier version started"; fail=1; }
# This stub answers no version (the adapter's own checks: scripts/orchestrator-happier.test.sh).
check "unsupported: an unverifiable Happier refuses with no native fallback" "Nogging never falls back to it"
"$nogg" orchestrator start --agent claude --control happier >"$out" 2>&1 \
  && { echo "FAIL - unsupported: Claude/happier started"; fail=1; }
check "unsupported: Claude/happier is refused" "claude/happier is not a supported orchestrator selection"
# A PATH without any `happier`, the stub's included.
no_happier_path=""
IFS=: read -r -a path_dirs <<<"$PATH"
for dir in "${path_dirs[@]}"; do
  [[ "$dir" == "$work/bin" || ! -x "$dir/happier" ]] && no_happier_path="${no_happier_path:+$no_happier_path:}$dir"
done
mv "$work/bin/happier" "$work/happier.off"
PATH="$no_happier_path" "$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 \
  && { echo "FAIL - unsupported: Codex/happier without happier started"; fail=1; }
check "unsupported: names the missing Happier CLI" "the \`happier\` CLI is not on PATH"
mv "$work/happier.off" "$work/bin/happier"
mv "$home/.happier/servers/local/access.key" "$work/access.key.off"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 \
  && { echo "FAIL - unsupported: signed-out Happier started"; fail=1; }
check "unsupported: names the missing Happier sign-in" "happier auth login"
mv "$work/access.key.off" "$home/.happier/servers/local/access.key"
[[ ! -e "$state" ]] && ! grep -qE ' (enable|daemon-reload|start)( |$)' "$SYSTEMCTL_STATE_DIR/calls.log" 2>/dev/null \
  && echo "ok   - unsupported: no selection recorded and the service untouched" \
  || { echo "FAIL - unsupported: state written"; fail=1; }
globals_kept "unsupported"

# --- A live Claude orchestrator cannot be replaced implicitly --------------
start_root live
trust_codex "$root"; baseline
"$nogg" orchestrator start >/dev/null 2>&1 || { echo "FAIL - live: Claude start errored"; fail=1; }
mkdir -p "$root/.nogging/state/sessions"
touch "$TMUX_STUB_DIR/sess-nogg-orchestrator-live"
printf '{"name":"nogg-orchestrator-live","role":"orchestrator","agent":"claude","state":"running"}\n' \
  >"$root/.nogging/state/sessions/nogg-orchestrator-live.json"
state_bytes="$(sha256sum <"$state")"; record_bytes="$(sha256sum <"$root/.nogging/state/sessions/nogg-orchestrator-live.json")"
calls_before="$(wc -l <"$SYSTEMCTL_STATE_DIR/calls.log")"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 \
  && { echo "FAIL - live: Codex replaced a live Claude"; cat "$out"; fail=1; } \
  || echo "ok   - live: requesting Codex while Claude is live is refused"
check "live: names the live runtime" "runs a claude orchestrator"
check "live: gives stop guidance" "scripts/nogg orchestrator stop"
[[ "$(sha256sum <"$state")" == "$state_bytes" \
   && "$(sha256sum <"$root/.nogging/state/sessions/nogg-orchestrator-live.json")" == "$record_bytes" \
   && -f "$TMUX_STUB_DIR/sess-nogg-orchestrator-live" ]] \
  && ! tail -n +"$((calls_before + 1))" "$SYSTEMCTL_STATE_DIR/calls.log" | grep -qE ' (enable|start|stop|disable|daemon-reload)' \
  && echo "ok   - live: no selection, checkpoint, record, process or service changed" \
  || { echo "FAIL - live: something changed"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
globals_kept "live"

# --- Corrupt or unknown-version state is preserved and refused -------------
start_root corrupt
mkdir -p "$(dirname "$state")"
for text in '{"version": 1, "selection": ' '{"version": 9, "selection": null, "checkpoints": {}}'; do
  printf '%s' "$text" >"$state"
  "$nogg" orchestrator start >"$out" 2>&1 && { echo "FAIL - corrupt: start succeeded"; fail=1; }
  check "corrupt: start names the kept state" "left untouched"
  [[ "$(cat "$state")" == "$text" ]] && echo "ok   - corrupt: the state file is kept byte for byte" \
    || { echo "FAIL - corrupt: state rewritten"; fail=1; }
  "$nogg" orchestrator run >"$out" 2>&1 && { echo "FAIL - corrupt: run succeeded"; fail=1; }
  check "corrupt: run refuses rather than guess Claude" "left untouched"
done
check "corrupt: an unknown version points to its Nogging version" "another Nogging version"
[[ ! -f "$root/.nogging/locks/orchestrator.lock" ]] && ! grep -q '^new-session' "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
  && echo "ok   - corrupt: run took no lock and created no session" \
  || { echo "FAIL - corrupt: run had side effects"; fail=1; }

# --- An untrusted Claude workspace refuses run before the lock -------------
start_root untrusted
printf '{"projects": {"%s": {"hasTrustDialogAccepted": false}}}\n' "$root" >"$home/.claude.json"
baseline
"$nogg" orchestrator run >"$out" 2>&1 && { echo "FAIL - untrusted: run succeeded"; fail=1; }
check "untrusted: run names the Claude trust dialog" "not a trusted Claude workspace"
[[ ! -f "$root/.nogging/locks/orchestrator.lock" ]] && ! grep -q '^new-session' "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
  && echo "ok   - untrusted: refused before any lock or session" \
  || { echo "FAIL - untrusted: run had side effects"; fail=1; }
"$nogg" orchestrator start >"$out" 2>&1 && { echo "FAIL - untrusted: start succeeded"; fail=1; }
[[ ! -e "$state" ]] && echo "ok   - untrusted: start records nothing" || { echo "FAIL - untrusted: state written"; fail=1; }
globals_kept "untrusted"
rm "$home/.claude.json"

# --- A failing systemctl fails with a remedy --------------------------------
start_root failing; baseline
SYSTEMCTL_FAIL=start "$nogg" orchestrator start >"$out" 2>&1 \
  && { echo "FAIL - failing systemctl: start succeeded"; fail=1; } \
  || echo "ok   - failing systemctl: start fails nonzero"
check "failing systemctl: names the failed step" "\`systemctl --user start $unit\` failed"
check "failing systemctl: names the remedy" "run \`scripts/nogg orchestrator start\` again"
[[ ! -s "$CLAUDE_LOG" ]] && echo "ok   - failing systemctl: no agent was started" || { echo "FAIL - failing systemctl: an agent ran"; fail=1; }

# --- Two concurrent starts: one starts, one refuses -------------------------
start_root concurrent
( set +e; SYSTEMCTL_HOLD_START=1 "$nogg" orchestrator start >"$work/first.out" 2>&1; echo "$?" >"$work/first.rc" ) &
for _ in $(seq 1 100); do [[ -f "$SYSTEMCTL_STATE_DIR/start-entered" ]] && break; sleep 0.1; done
"$nogg" orchestrator start >"$out" 2>&1 \
  && { echo "FAIL - concurrent: the second start succeeded"; cat "$out"; fail=1; } \
  || echo "ok   - concurrent: the second start refuses"
check "concurrent: names the start in progress" "another \`orchestrator start\` is running"
globals_kept "failing systemctl and concurrent starts"
touch "$SYSTEMCTL_STATE_DIR/start-release"
for _ in $(seq 1 100); do [[ -f "$work/first.rc" ]] && break; sleep 0.1; done
[[ "$(cat "$work/first.rc" 2>/dev/null)" == "0" ]] && grep -qF "started claude/native" "$work/first.out" \
  && echo "ok   - concurrent: the first start completes" \
  || { echo "FAIL - concurrent: first start rc $(cat "$work/first.rc" 2>/dev/null)"; cat "$work/first.out"; fail=1; }
[[ "$(grep -c -- '--user start ' "$SYSTEMCTL_STATE_DIR/calls.log")" == "1" ]] \
  && echo "ok   - concurrent: the service was started once" \
  || { echo "FAIL - concurrent: start calls"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }

# --- Codex hook trust is read from the exact hooks.json paths --------------
start_root hooks
mkdir -p "$root/.codex" && cp "$repo_root/.codex/hooks.json" "$root/.codex/hooks.json"
trust_codex "$root"; baseline
"$nogg" orchestrator start --agent codex --control native >"$out" 2>&1 && { echo "FAIL - hooks: started"; fail=1; }
check "hooks: an untrusted repository hook handler refuses" "hook handler(s): $root/.codex/hooks.json:"
globals_kept "hooks, untrusted"
python3 -c '
import json, re, sys
path = sys.argv[1]
for event, groups in json.load(open(path))["hooks"].items():
    for g, group in enumerate(groups):
        for h, _ in enumerate(group["hooks"]):
            key = f"{path}:{re.sub(r"(?<!^)(?=[A-Z])", "_", event).lower()}:{g}:{h}"
            print(f"\n[hooks.state.\"{key}\"]\ntrusted_hash = \"sha256:00\"")
' "$root/.codex/hooks.json" >>"$CODEX_HOME/config.toml"
baseline
"$nogg" orchestrator start --agent codex --control native >"$out" 2>&1 || { echo "FAIL - hooks: refused"; fail=1; }
check "hooks: every handler trusted passes the trust preflight" "started codex/native ($unit)"
refute "hooks: no trust problem remains" "Codex trust for"
globals_kept "hooks, trusted"
[[ "$(state_of "$state")" == "1 codex native claude/native,codex/happier,codex/native" ]] \
  && echo "ok   - hooks: Codex/native is recorded" || { echo "FAIL - hooks: state is $(state_of "$state" 2>&1)"; fail=1; }

# --- A unit that cannot be enabled, or unobservable tmux, refuses first ----
start_root unitless
rm "$root/systemd/nogg-orchestrator-unitless.service"
"$nogg" orchestrator start >"$out" 2>&1 && { echo "FAIL - unitless: started"; fail=1; }
check "unitless: names the missing rendered unit" "neither installed nor rendered"
echo "masked" >"$SYSTEMCTL_STATE_DIR/enabled"
"$nogg" orchestrator start >"$out" 2>&1 && { echo "FAIL - masked: started"; fail=1; }
check "masked: leaves unmasking to the operator" "systemctl --user unmask $unit"
echo "disabled" >"$SYSTEMCTL_STATE_DIR/enabled"
TMUX_STUB_UNREACHABLE=1 "$nogg" orchestrator start >"$out" 2>&1 && { echo "FAIL - unobservable tmux: started"; fail=1; }
check "unobservable tmux: is no proof the session is gone" "tmux could not show whether the session"
[[ ! -e "$state" ]] && ! grep -qE ' (enable|daemon-reload|start)( |$)' "$SYSTEMCTL_STATE_DIR/calls.log" \
  && echo "ok   - unitless, masked, unobservable: nothing recorded or started" \
  || { echo "FAIL - unitless, masked, unobservable: changed something"; fail=1; }

# --- A full restart refuses missing trust before anything stops ------------
start_root restarttrust
name="nogg-orchestrator-restarttrust"
printf '{"projects": {"%s": {"hasTrustDialogAccepted": false}}}\n' "$root" >"$home/.claude.json"
echo "enabled" >"$SYSTEMCTL_STATE_DIR/enabled"; echo "active" >"$SYSTEMCTL_STATE_DIR/active"
touch "$TMUX_STUB_DIR/sess-$name"
"$nogg" orchestrator restart >"$out" 2>&1 && { echo "FAIL - restart trust: restarted"; fail=1; }
check "restart trust: names the Claude trust dialog" "not a trusted Claude workspace"
! grep -qE ' (stop|start|restart)( |$)' "$SYSTEMCTL_STATE_DIR/calls.log" 2>/dev/null \
  && [[ -f "$TMUX_STUB_DIR/sess-$name" ]] \
  && echo "ok   - restart trust: the running orchestrator was not stopped" \
  || { echo "FAIL - restart trust: something stopped"; cat "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }

# --- An ambiguous live session is not adopted -------------------------------
# The singleton exists without any record: unknown ownership, neither adopted nor ended.
"$nogg" orchestrator run >"$out" 2>&1 && { echo "FAIL - ambiguous: run adopted"; fail=1; }
check "ambiguous: reports unknown ownership" "exists with unknown ownership: it has no orchestrator record"
check "ambiguous: neither adopted nor terminated" "neither adopted nor terminated"
[[ -f "$TMUX_STUB_DIR/sess-$name" && ! -f "$root/.nogging/locks/orchestrator.lock" ]] \
  && ! grep -qE '^(new-session|kill-session|send-keys)' "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - ambiguous: the session is kept, no lock taken, nothing started or killed" \
  || { echo "FAIL - ambiguous: side effects"; cat "$TMUX_STUB_DIR/calls.log"; fail=1; }

# --- Adoption of the live session checks no trust ---------------------------
mkdir -p "$root/.nogging/state/sessions"
cat >"$root/.nogging/state/sessions/$name.json" <<JSON
{"name":"$name","role":"orchestrator","state":"running","backend_ref":"$name","agent":"claude",
 "control":"native","working_dir":"$root","claude_session_id":"00000000-0000-4000-8000-0000000000ab"}
JSON
( set +e; "$nogg" orchestrator run >"$work/adopt.out" 2>&1; echo "$?" >"$work/adopt.rc" ) &
for _ in $(seq 1 100); do
  # the record turns adopted only after adoption, so the session may end then
  grep -q adopted_at "$root/.nogging/state/sessions/$name.json" 2>/dev/null && break
  [[ -f "$work/adopt.rc" ]] && break; sleep 0.1
done
rm -f "$TMUX_STUB_DIR/sess-$name"     # the session ends
for _ in $(seq 1 100); do [[ -f "$work/adopt.rc" ]] && break; sleep 0.1; done
grep -qF "adopting the live session $name" "$work/adopt.out" \
  && echo "ok   - adopt: a live session is adopted although Claude trust is refused" \
  || { echo "FAIL - adopt: not adopted"; cat "$work/adopt.out"; fail=1; }
[[ "$(cat "$work/adopt.rc" 2>/dev/null)" == "1" ]] && ! grep -q '^new-session' "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - adopt: supervised to the end without a new session" \
  || { echo "FAIL - adopt: rc $(cat "$work/adopt.rc" 2>/dev/null)"; cat "$work/adopt.out"; fail=1; }
rm "$home/.claude.json"

# --- Lifecycle from a linked checkout targets the main checkout -------------
start_root linkmain
linked="$work/linkmain-worktree"
git -C "$root" worktree add -q -b chore/linked "$linked"
NOGGING_ROOT="$linked" "$nogg" orchestrator start >"$out" 2>&1 \
  || { echo "FAIL - linked start: errored"; cat "$out"; fail=1; }
[[ -f "$state" && ! -e "$linked/.nogging/state/orchestrator.json" ]] \
  && grep -qxF -- "--user start $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && echo "ok   - linked start: records and starts the main checkout's orchestrator" \
  || { echo "FAIL - linked start: wrong target"; cat "$out" "$SYSTEMCTL_STATE_DIR/calls.log"; fail=1; }
NOGGING_ROOT="$linked" "$nogg" orchestrator run >"$out" 2>&1 && { echo "FAIL - linked run: ran"; fail=1; }
check "linked run: still refused" "main checkout"

[[ ! -s "$RUNTIME_CALLS" ]] && echo "ok   - start: codex and happier were never run" \
  || { echo "FAIL - start: a runtime ran"; cat "$RUNTIME_CALLS"; fail=1; }
unset NOGGING_ROOT

if [[ $fail -ne 0 ]]; then echo "orchestrator checks failed" >&2; exit 1; fi
echo "all orchestrator checks passed"
