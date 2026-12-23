#!/usr/bin/env bash
# Regression checks for `scripts/nogg session ...` (TASK-SESSION-013).
#
# tmux is STUBBED (PATH-injected, same technique as the `bd` stub and the
# NOGGING_ROOT seam in scripts/nogg.test.sh): no real tmux server is
# ever started. The stub is stateful — `new-session` creates a marker file,
# `kill-session` / a C-c `send-keys` removes it, `has-session` / `list-sessions`
# read it — so lifecycle transitions are observable without a tty.
#
# Covered:
#   - launch writes the metadata record AND the log file before it execs tmux;
#   - a name collision is rejected and nothing existing is overwritten;
#   - `list` reports a vanished active session as `failed`;
#   - `stop` records a terminal state and is idempotent;
#   - `cleanup` refuses a running record and succeeds on a stopped one;
#   - `launch` performs no `bd` mutation;
#   - a seeded secret value reaches neither the recorded command nor the log;
#   - the append-only log writer rotates by size to the configured depth;
#   - without `session_limits` a launch is unlimited and the list adds no line.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

# --- stubs -----------------------------------------------------------------
mkdir -p "$work/bin"

# bd: `show <id> --json` returns a record for any id under $BD_KNOWN (space
# separated), with the JSON members in $BD_SHOW_EXTRA (e.g. `,"assignee":"x"`)
# appended; `dep list <id> --json` returns $BD_DEP_LIST_JSON (default `[]`,
# i.e. no recorded dependency) for any id; every other call is logged to
# $BD_MUTATION_LOG and fails.
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "show" ]]; then
  id="${2:-}"
  for k in ${BD_KNOWN:-}; do
    if [[ "$k" == "$id" ]]; then printf '[{"id":"%s","title":"stub bead"%s}]\n' "$id" "${BD_SHOW_EXTRA:-}"; exit 0; fi
  done
  echo '[]'; exit 1
fi
if [[ "${1:-}" == "dep" && "${2:-}" == "list" ]]; then
  printf '%s\n' "${BD_DEP_LIST_JSON:-[]}"
  exit 0
fi
printf 'bd %s\n' "$*" >>"${BD_MUTATION_LOG:-/dev/null}"
echo "stub bd: refusing mutation in session tests: $*" >&2
exit 1
STUB
chmod +x "$work/bin/bd"

# tmux: stateful stub over $TMUX_STUB_DIR.
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
# A host whose dedicated server runs fenced adds -N before the command.
while [[ "${1:-}" == -L || "${1:-}" == -N ]]; do
  if [[ $1 == -N ]]; then shift; else shift 2; fi
done
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?TMUX_STUB_DIR unset}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
arg_after() { local flag="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$flag" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session)
    name="$(arg_after -s "$@")"
    # metadata AND log must already exist on disk before the child is exec'd
    ls "$NOGGING_ROOT"/.nogging/state/sessions/*.json >/dev/null 2>&1 \
      || { echo "tmux stub: no metadata record before exec" >&2; exit 90; }
    ls "$NOGGING_ROOT"/.nogging/state/sessions/*.log  >/dev/null 2>&1 \
      || { echo "tmux stub: no log file before exec" >&2; exit 91; }
    touch "$d/sess-$name"
    if [[ -n "${TMUX_STUB_FAST_EXIT:-}" ]]; then
      env_args=()
      while [[ $# -gt 0 ]]; do
        if [[ "$1" == "--" ]]; then shift; break; fi
        if [[ "$1" == "-e" ]]; then env_args+=("$2"); shift; fi
        shift
      done
      env "${env_args[@]}" "$@" >/dev/null 2>/dev/null || true
      rm -f "$d/sess-$name"
    fi ;;
  has-session)
    [[ -n "${TMUX_STUB_ALL_COLLIDE:-}" ]] && exit 0
    name="$(arg_after -t "$@")"; [[ -f "$d/sess-$name" ]] ;;
  list-sessions)
    for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  send-keys)
    name="$(arg_after -t "$@")"
    [[ -z "${TMUX_STUB_IGNORE_SIGINT:-}" ]] && rm -f "$d/sess-$name" ;;
  kill-session)
    name="$(arg_after -t "$@")"; rm -f "$d/sess-$name" ;;
  kill-server) rm -f "$d"/sess-* ;;
  pipe-pane)
    if [[ -n "${TMUX_STUB_FAIL_PIPE:-}" ]]; then
      echo 'injected pipe-pane failure' >&2; exit 42
    fi
    if [[ -n "${TMUX_STUB_FAST_EXIT:-}" ]]; then
      echo 'cannot find pane' >&2; exit 1
    fi ;;
  attach) : ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/tmux"

export PATH="$work/bin:$PATH"

fail=0
check() { if grep -qF -- "$2" "$out"; then echo "ok   - $1"; else echo "FAIL - $1 (missing: $2)"; cat "$out"; fail=1; fi; }
refute() { if grep -qF -- "$2" "$out"; then echo "FAIL - $1 (present: $2)"; cat "$out"; fail=1; else echo "ok   - $1"; fi; }

# make_root <dir> [grace] — minimal Nogging checkout for the session layer.
make_root() {
  local r="$1" grace="${2:-10}"
  mkdir -p "$r/.nogging/state" "$r/scripts" "$r/openspec"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  # A bare, commit-less `git init` is enough for `git worktree list
  # --porcelain` to succeed — needed by doctor()'s persona_mismatch_notes(),
  # which this file's dal-doctor scenario exercises via a real `doctor` call.
  git init -q "$r"
  # the launch profile / prompt files the bridge resolves and now reads
  cp -r "$repo_root/.nogging/launch-profiles" "$r/.nogging/" 2>/dev/null || true
  cp -r "$repo_root/.nogging/launch-prompts" "$r/.nogging/" 2>/dev/null || true
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  python3 - "$r/.nogging/config.json" "$r/.nogging/config.json" "$grace" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
# Generic fixtures exercise shipped CLI defaults independently of owner opt-ins.
cfg.pop("session_launch_profile", None)
cfg.pop("session_launch_prompt", None)
cfg["session_stop_grace_seconds"] = float(sys.argv[3])
json.dump(cfg, open(sys.argv[2], "w"), indent=2)
PY
}
record() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" "$1" "$2"; }

# ===========================================================================
# Scenario: launch writes metadata + log before exec, and no bd mutation
# ===========================================================================
root="$work/launch"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/launch-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-aaa"
export BD_MUTATION_LOG="$work/launch-bd-mutations.log"; : >"$BD_MUTATION_LOG"

"$nogg" session launch --role lead --bead SPEC-aaa >"$out" 2>&1 \
  || { echo "FAIL - launch: errored"; cat "$out"; fail=1; }
check "launch: reports the created session" "launched sf-lead-spec-aaa-"
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
[[ -f "$root/.nogging/state/sessions/$name.json" ]] \
  && echo "ok   - launch: metadata record written" \
  || { echo "FAIL - launch: no metadata record"; fail=1; }
[[ -f "$root/.nogging/state/sessions/$name.log" ]] \
  && echo "ok   - launch: append-only log written" \
  || { echo "FAIL - launch: no log file"; fail=1; }
# the tmux stub's new-session aborts (exit 90/91) if either is missing at exec
grep -qF "new-session " "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - launch: tmux new-session reached with metadata+log already on disk" \
  || { echo "FAIL - launch: new-session not called"; cat "$TMUX_STUB_DIR/calls.log"; fail=1; }
grep -qF 'NOGG_SESSION_ROLE=lead' "$TMUX_STUB_DIR/calls.log" \
  && echo 'ok   - launch: explicit execution role reaches the runtime environment' \
  || { echo 'FAIL - launch: role context missing'; fail=1; }
grep -qF "pipe-pane " "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - launch: pipe-pane log stream started" \
  || { echo "FAIL - launch: pipe-pane not called"; fail=1; }
[[ "$(record "$root/.nogging/state/sessions/$name.json" state)" == "running" ]] \
  && echo "ok   - launch: record ends in running state" \
  || { echo "FAIL - launch: state not running"; fail=1; }
[[ "$(record "$root/.nogging/state/sessions/$name.json" backend)" == "tmux" ]] \
  && echo "ok   - launch: new record records its tmux backend" \
  || { echo "FAIL - launch: backend missing or wrong"; fail=1; }
python3 - "$root/.nogging/state/sessions/$name.json" <<'PY' \
  && echo "ok   - launch: backend reference records the tmux socket" \
  || { echo "FAIL - launch: tmux backend reference missing"; fail=1; }
import json, sys
record = json.load(open(sys.argv[1]))
assert record['backend_ref']['name'] == record['name']
assert record['backend_ref']['socket'] == 'nogging'
PY
[[ -s "$BD_MUTATION_LOG" ]] \
  && { echo "FAIL - launch: a bd mutation was attempted"; cat "$BD_MUTATION_LOG"; fail=1; } \
  || echo "ok   - launch: no bd mutation (only the read-only bd show)"
unset NOGGING_ROOT

# --- 1b. a failure after new-session rolls back and records failure --------
root="$work/launch-pipe-failure"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/launch-pipe-failure-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-pipe-failure"
export TMUX_STUB_FAIL_PIPE=1
if "$nogg" session launch --role lead --bead SPEC-pipe-failure >"$out" 2>&1; then
  echo 'FAIL - pipe failure: launch should fail'; fail=1
else
  grep -qF 'cleanup succeeded' "$out" \
    && echo 'ok   - pipe failure: launch reports successful rollback' \
    || { echo 'FAIL - pipe failure: rollback outcome missing'; cat "$out"; fail=1; }
  record_path=$(find "$root/.nogging/state/sessions" -maxdepth 1 -name '*.json' ! -name '*.settings.json' -print -quit)
  python3 - "$record_path" <<'PY' \
    && echo 'ok   - pipe failure: record is failed' \
    || { echo 'FAIL - pipe failure: record not failed'; fail=1; }
import json, sys
r = json.load(open(sys.argv[1]))
assert r['state'] == 'failed', r
assert 'cleanup succeeded' in r['exit_reason'], r
PY
  grep -qF 'kill-session -t ' "$TMUX_STUB_DIR/calls.log" \
    && echo 'ok   - pipe failure: only the created session was killed' \
    || { echo 'FAIL - pipe failure: session-specific cleanup missing'; cat "$TMUX_STUB_DIR/calls.log"; fail=1; }
  ! grep -qF 'kill-server' "$TMUX_STUB_DIR/calls.log" \
    && echo 'ok   - pipe failure: shared server was preserved' \
    || { echo 'FAIL - pipe failure: kill-server was used'; fail=1; }
  [[ ! -e "$TMUX_STUB_DIR"/sess-* ]] \
    && echo 'ok   - pipe failure: no orphan session remains' \
    || { echo 'FAIL - pipe failure: orphan marker remains'; fail=1; }
fi
unset TMUX_STUB_FAIL_PIPE NOGGING_ROOT

# ===========================================================================
# Scenario: a name collision is rejected without overwriting anything
# ===========================================================================
root="$work/collide"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/collide-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-bbb"
mkdir -p "$root/.nogging/state/sessions"
printf '{"name":"pre-existing","state":"running","bead_id":"SPEC-bbb"}\n' \
  >"$root/.nogging/state/sessions/keeper.json"
sum_before="$(cksum <"$root/.nogging/state/sessions/keeper.json")"
TMUX_STUB_ALL_COLLIDE=1 "$nogg" session launch --role lead --bead SPEC-bbb >"$out" 2>&1 \
  && { echo "FAIL - collide: launch should have failed"; fail=1; } \
  || echo "ok   - collide: launch refused when every candidate name collides"
check "collide: message says nothing was reused or overwritten" "reused or overwritten"
[[ "$(cksum <"$root/.nogging/state/sessions/keeper.json")" == "$sum_before" ]] \
  && echo "ok   - collide: the pre-existing record was not overwritten" \
  || { echo "FAIL - collide: pre-existing record changed"; fail=1; }
[[ "$(ls "$root/.nogging/state/sessions" | wc -l)" == "1" ]] \
  && echo "ok   - collide: no new record was created" \
  || { echo "FAIL - collide: extra records created"; ls "$root/.nogging/state/sessions"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: stop records a terminal state and is idempotent
# ===========================================================================
root="$work/stop"; make_root "$root" 0.2
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/stop-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-ddd"
"$nogg" session launch --role lead --bead SPEC-ddd >/dev/null 2>&1
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
# t3-remove-console (TASK-T3R-008): a stop no longer touches the chat-image folder of the Lead's worktree.
imgdir="$(record "$rec" working_dir)/.nogging/chat-images"
mkdir -p "$imgdir"; printf '*\n' >"$imgdir/.gitignore"
printf 'x' >"$imgdir/$(printf 'a%.0s' {1..32}).jpg"; printf 'y' >"$imgdir/keep.txt"

"$nogg" session stop "$name" --reason "operator asked" >"$out" 2>&1 \
  || { echo "FAIL - stop: errored"; cat "$out"; fail=1; }
[[ "$(ls -A "$imgdir" | LC_ALL=C sort | tr '\n' ' ')" == ".gitignore $(printf 'a%.0s' {1..32}).jpg keep.txt " ]] \
  && echo "ok   - stop: the image folder of the worktree is left alone" \
  || { echo "FAIL - stop: image folder now: $(ls -A "$imgdir")"; fail=1; }
[[ "$(record "$rec" state)" == "stopped" ]] \
  && echo "ok   - stop: record is in the stopped terminal state" \
  || { echo "FAIL - stop: state not stopped"; fail=1; }
[[ "$(record "$rec" exit_reason)" == "operator asked" ]] \
  && echo "ok   - stop: exit_reason recorded" || { echo "FAIL - stop: no exit_reason"; fail=1; }
[[ "$(record "$rec" ended_at)" != "None" ]] \
  && echo "ok   - stop: ended_at recorded" || { echo "FAIL - stop: no ended_at"; fail=1; }
ended_first="$(record "$rec" ended_at)"
"$nogg" session stop "$name" >"$out" 2>&1 \
  || { echo "FAIL - stop: second stop errored"; cat "$out"; fail=1; }
check "stop: second stop is a reported no-op" "nothing to do"
[[ "$(record "$rec" ended_at)" == "$ended_first" ]] \
  && echo "ok   - stop: idempotent — ended_at unchanged on the second call" \
  || { echo "FAIL - stop: ended_at moved on re-stop"; fail=1; }

# stop also drives the kill path when the child ignores the interrupt
root2="$work/stop-kill"; make_root "$root2" 0.2
export NOGGING_ROOT="$root2"
export TMUX_STUB_DIR="$work/stop-kill-tmux"; mkdir -p "$TMUX_STUB_DIR"
"$nogg" session launch --role lead --bead SPEC-ddd >/dev/null 2>&1
name2="$(ls "$root2/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
TMUX_STUB_IGNORE_SIGINT=1 "$nogg" session stop "$name2" >"$out" 2>&1
grep -qF "kill-session " "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - stop: escalates to kill-session after the grace period" \
  || { echo "FAIL - stop: no kill-session escalation"; cat "$TMUX_STUB_DIR/calls.log"; fail=1; }
[[ "$(record "$root2/.nogging/state/sessions/$name2.json" state)" == "stopped" ]] \
  && echo "ok   - stop: terminal state recorded even when the child ignored C-c" \
  || { echo "FAIL - stop: state not stopped after kill"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: cleanup refuses a running record, succeeds on a stopped one
# ===========================================================================
root="$work/cleanup"; make_root "$root" 0.2
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/cleanup-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-eee"
"$nogg" session launch --role lead --bead SPEC-eee >/dev/null 2>&1
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"

"$nogg" session cleanup "$name" >"$out" 2>&1 \
  && { echo "FAIL - cleanup: should refuse a running record"; fail=1; } \
  || echo "ok   - cleanup: refuses a running record"
check "cleanup: tells the operator to stop it first" "stop"
[[ "$(record "$rec" state)" == "running" ]] \
  && echo "ok   - cleanup: running record left untouched" \
  || { echo "FAIL - cleanup: running record changed"; fail=1; }

"$nogg" session stop "$name" >/dev/null 2>&1
"$nogg" session cleanup "$name" >"$out" 2>&1 \
  || { echo "FAIL - cleanup: errored on a stopped record"; cat "$out"; fail=1; }
check "cleanup: retires the stopped record" "retired $name"
[[ "$(record "$rec" state)" == "retired" ]] \
  && echo "ok   - cleanup: record marked retired" || { echo "FAIL - cleanup: not retired"; fail=1; }
ls "$root/.nogging/state/sessions/$name.log" >/dev/null 2>&1 \
  && { echo "FAIL - cleanup: active log not archived"; fail=1; } \
  || echo "ok   - cleanup: active log archive-rotated away"
ls "$root/.nogging/state/sessions/$name.log".archived-* >/dev/null 2>&1 \
  && echo "ok   - cleanup: archived log kept under an archived name" \
  || { echo "FAIL - cleanup: no archived log"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: session reap moves a vanished active record to failed (TASK-RIR-011)
# ===========================================================================
root="$work/reap"; make_root "$root" 0.2
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/reap-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-rp1"
"$nogg" session launch --role lead --bead SPEC-rp1 >/dev/null 2>&1
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
rm -f "$TMUX_STUB_DIR"/sess-*        # the tmux session vanishes behind nogg's back
"$nogg" session reap >"$out" 2>&1 \
  || { echo "FAIL - reap: errored"; cat "$out"; fail=1; }
check "reap: reports the vanished session" "reaped 1 vanished session"
[[ "$(record "$rec" state)" == "failed" ]] \
  && echo "ok   - reap: the vanished record is now failed" \
  || { echo "FAIL - reap: state is $(record "$rec" state)"; fail=1; }
[[ "$(record "$rec" exit_reason)" == "tmux session vanished during a reap" ]] \
  && echo "ok   - reap: exit_reason records the reap" \
  || { echo "FAIL - reap: exit_reason is $(record "$rec" exit_reason)"; fail=1; }
"$nogg" session reap >"$out" 2>&1 || true
check "reap: a second reap finds nothing" "no vanished active sessions to reap"
unset NOGGING_ROOT

# ===========================================================================
# Scenario: reap -> cleanup retires the crashed record; a live one is untouched
# (TASK-RIR-014)
# ===========================================================================
root="$work/reapclean"; make_root "$root" 0.2
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/reapclean-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-rc1 SPEC-rc2"
"$nogg" session launch --role lead --bead SPEC-rc1 >/dev/null 2>&1
"$nogg" session launch --role lead --bead SPEC-rc2 >/dev/null 2>&1
pick() { ls "$root/.nogging/state/sessions" | grep "^sf-lead-spec-$1-" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//'; }
dead="$(pick rc1)"
live="$(pick rc2)"
deadrec="$root/.nogging/state/sessions/$dead.json"
liverec="$root/.nogging/state/sessions/$live.json"

rm -f "$TMUX_STUB_DIR/sess-$dead"        # only the first session's tmux vanishes
"$nogg" session reap >"$out" 2>&1 || { echo "FAIL - reapclean: reap errored"; cat "$out"; fail=1; }
check "reapclean: reap names only the vanished session" "reaped 1 vanished session(s): $dead"
[[ "$(record "$deadrec" state)" == "failed" ]] \
  && echo "ok   - reapclean: the vanished record is failed" \
  || { echo "FAIL - reapclean: dead state is $(record "$deadrec" state)"; fail=1; }
[[ "$(record "$liverec" state)" == "running" ]] \
  && echo "ok   - reapclean: the live record is left running by reap" \
  || { echo "FAIL - reapclean: live state is $(record "$liverec" state)"; fail=1; }

"$nogg" session cleanup >"$out" 2>&1 || { echo "FAIL - reapclean: cleanup errored"; cat "$out"; fail=1; }
check "reapclean: cleanup retires the reaped record" "retired $dead"
[[ "$(record "$deadrec" state)" == "retired" ]] \
  && echo "ok   - reapclean: reaped record now retired" \
  || { echo "FAIL - reapclean: dead state is $(record "$deadrec" state)"; fail=1; }
[[ "$(record "$liverec" state)" == "running" ]] \
  && echo "ok   - reapclean: the live record is still running after cleanup" \
  || { echo "FAIL - reapclean: live state is $(record "$liverec" state)"; fail=1; }
[[ -f "$TMUX_STUB_DIR/sess-$live" ]] \
  && echo "ok   - reapclean: the live tmux session was not touched" \
  || { echo "FAIL - reapclean: live tmux session killed"; fail=1; }
ls "$root/.nogging/state/sessions/$live.log" >/dev/null 2>&1 \
  && echo "ok   - reapclean: the live session's active log is intact" \
  || { echo "FAIL - reapclean: live log archived away"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: a seeded secret reaches neither the recorded command nor the log
# ===========================================================================
root="$work/secret"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/secret-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-fff"
export ANTHROPIC_API_KEY="sk-secret-DO-NOT-LEAK-12345"
export GH_TOKEN="ghp-secret-DO-NOT-LEAK-67890"
"$nogg" session launch --role lead --bead SPEC-fff >/dev/null 2>&1
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
cp "$root/.nogging/state/sessions/$name.json" "$out"
refute "secret: ANTHROPIC_API_KEY value absent from the recorded command" "sk-secret-DO-NOT-LEAK-12345"
refute "secret: GH_TOKEN value absent from the recorded command" "ghp-secret-DO-NOT-LEAK-67890"
cp "$root/.nogging/state/sessions/$name.log" "$out"
refute "secret: ANTHROPIC_API_KEY value absent from the log" "sk-secret-DO-NOT-LEAK-12345"
refute "secret: GH_TOKEN value absent from the log" "ghp-secret-DO-NOT-LEAK-67890"
# the redactor genuinely scrubs a secret value that does land in the argv
out2=$(python3 - "$repo_root/scripts/nogg" <<'PY'
import os, sys
from importlib.machinery import SourceFileLoader
os.environ["EVIL_TOKEN"] = "zzz-super-secret-value"
m = SourceFileLoader("sf_under_test", sys.argv[1]).load_module()
print(m.redact("claude --key zzz-super-secret-value --go"))
PY
)
[[ "$out2" == "claude --key ***REDACTED*** --go" ]] \
  && echo "ok   - secret: redact() replaces a secret-named env value in argv" \
  || { echo "FAIL - secret: redact() did not scrub ($out2)"; fail=1; }
# Regression (SPEC-klaz): a known non-secret AUTH name, NOGG_SESSION_AUTHORITY,
# keeps its value, so the word `restricted` survives in an excerpt or a signal,
# while a real AUTH- or _KEY-named secret is still scrubbed.
auth_out=$(python3 - "$repo_root/scripts/nogg" <<'PY'
import os, sys
from importlib.machinery import SourceFileLoader
os.environ["NOGG_SESSION_AUTHORITY"] = "restricted"
os.environ["GH_AUTH_TOKEN"] = "zzz-auth-token-value"
os.environ["ZZZ_SERVICE_KEY"] = "zzz-service-key-value"
m = SourceFileLoader("sf_klaz", sys.argv[1]).load_module()
print(m.redact("signal: a restricted session"))
print(m.redact("NOGG_SESSION_AUTHORITY=restricted codex -c shell_environment_policy.set.NOGG_SESSION_AUTHORITY=trusted"))
print(m.redact("use zzz-auth-token-value and zzz-service-key-value"))
print(m.redact("codex -c model_providers.x.auth_token=sk-abc --cd ."))
PY
)
[[ "$(sed -n 1p <<<"$auth_out")" == "signal: a restricted session" ]] \
  && echo "ok   - secret: NOGG_SESSION_AUTHORITY's value is not treated as a secret" \
  || { echo "FAIL - secret: the authority word was redacted ($auth_out)"; fail=1; }
[[ "$(sed -n 2p <<<"$auth_out")" == "NOGG_SESSION_AUTHORITY=restricted codex -c shell_environment_policy.set.NOGG_SESSION_AUTHORITY=trusted" ]] \
  && echo "ok   - secret: an exempt NAME=value assignment is left intact" \
  || { echo "FAIL - secret: an exempt assignment was redacted ($auth_out)"; fail=1; }
[[ "$(sed -n 3p <<<"$auth_out")" == "use ***REDACTED*** and ***REDACTED***" ]] \
  && echo "ok   - secret: AUTH- and _KEY-named env values are still scrubbed" \
  || { echo "FAIL - secret: a real secret survived beside the exemption ($auth_out)"; fail=1; }
[[ "$(sed -n 4p <<<"$auth_out")" == "codex -c model_providers.x.auth_token=***REDACTED*** --cd ." ]] \
  && echo "ok   - secret: a secret-named assignment is still scrubbed beside the exemption" \
  || { echo "FAIL - secret: auth_token assignment survived ($auth_out)"; fail=1; }
unset NOGGING_ROOT ANTHROPIC_API_KEY GH_TOKEN

# ===========================================================================
# Scenario: no-flag launch stays restricted + the no-autonomous-claim prompt
# ===========================================================================
root="$work/lp-default"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/lp-default-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-lp1"
"$nogg" session launch --role lead --bead SPEC-lp1 >"$out" 2>&1 \
  || { echo "FAIL - lp-default: launch errored"; cat "$out"; fail=1; }
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
eff="$(record "$rec" effective_settings_path)"
[[ -f "$eff" ]] \
  && echo "ok   - lp-default: per-session effective-settings file written" \
  || { echo "FAIL - lp-default: no effective-settings file"; fail=1; }
grep -qF -- "--settings $eff" "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - lp-default: effective-settings path passed as --settings" \
  || { echo "FAIL - lp-default: --settings is not the effective file"; cat "$TMUX_STUB_DIR/calls.log"; fail=1; }
grep -qE -- "--prompt [^ ]*/no-autonomous-claim\.md" "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - lp-default: no-autonomous-claim prompt passed" \
  || { echo "FAIL - lp-default: default prompt not passed"; fail=1; }
[[ "$(record "$rec" profile)" == "restricted" ]] \
  && echo "ok   - lp-default: record profile is restricted" \
  || { echo "FAIL - lp-default: record profile is $(record "$rec" profile)"; fail=1; }
cp "$eff" "$out"
check "lp-default: keeps the restricted defaultMode" '"defaultMode": "default"'
check "lp-default: grants scoped supervised child launch" 'Bash(./scripts/nogg session launch:*)'
diff -q "$root/.nogging/launch-profiles/restricted.json" \
        "$repo_root/.nogging/launch-profiles/restricted.json" >/dev/null \
  && echo "ok   - lp-default: source profile left unmutated" \
  || { echo "FAIL - lp-default: source profile changed"; fail=1; }
# TASK-TWB-004: a non-planning launch with no fresh planning lock gets openspec/
# as a read-only root in its effective authority.
check "twb-launch: effective settings deny an Edit under openspec/"  'Edit(openspec/**)'
check "twb-launch: effective settings deny a Write under openspec/"  'Write(openspec/**)'
[[ "$(record "$rec" openspec_readonly)" == "True" ]] \
  && echo "ok   - twb-launch: record marks openspec_readonly true for an execution launch" \
  || { echo "FAIL - twb-launch: openspec_readonly is $(record "$rec" openspec_readonly)"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: a named profile resolves; the floor is unioned in; list shows it
# ===========================================================================
root="$work/lp-named"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/lp-named-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-lp2"
"$nogg" session launch --role lead --bead SPEC-lp2 --profile trusted --prompt autonomous >"$out" 2>&1 \
  || { echo "FAIL - lp-named: launch errored"; cat "$out"; fail=1; }
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
eff="$(record "$rec" effective_settings_path)"
cp "$eff" "$out"
check "lp-named: trusted defaultMode carried through" '"defaultMode": "bypassPermissions"'
check "lp-named: trusted still allows git push" 'Bash(git push:*)'
check "lp-named: floor unioned into deny (sudo)" 'Bash(sudo:*)'
check "lp-named: floor unioned into deny (rm -rf)" 'Bash(rm -rf:*)'
check "lp-named: floor unioned into deny (mkfs.*)" 'Bash(mkfs.*)'
grep -qE -- "--prompt [^ ]*/autonomous\.md" "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - lp-named: autonomous prompt passed" \
  || { echo "FAIL - lp-named: autonomous prompt not passed"; fail=1; }
[[ "$(record "$rec" profile)" == "trusted" ]] \
  && echo "ok   - lp-named: record profile is trusted" \
  || { echo "FAIL - lp-named: record profile is $(record "$rec" profile)"; fail=1; }
"$nogg" session list >"$out" 2>&1
check "lp-named: session list shows the profile" "trusted"
refute "lp-named: without session_limits the list has no limits line" "session limits"
[[ "$(record "$rec" session_limit)" == "{'decision': 'unlimited'}" ]] \
  && echo "ok   - lp-named: an unlimited launch records its session_limit decision" \
  || { echo "FAIL - lp-named: session_limit is $(record "$rec" session_limit)"; fail=1; }
diff -q "$root/.nogging/launch-profiles/trusted.json" \
        "$repo_root/.nogging/launch-profiles/trusted.json" >/dev/null \
  && echo "ok   - lp-named: source trusted profile left unmutated" \
  || { echo "FAIL - lp-named: source profile changed"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: every launch-floor rule is a valid permission rule and reaches the
# launched session verbatim (TASK-HY-007). Catches a future malformed floor
# entry (empty/nested parens, like the removed fork-bomb rule) before it ships.
# ===========================================================================
root="$work/floor"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/floor-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-fl1"
"$nogg" session launch --role lead --bead SPEC-fl1 --profile trusted >/dev/null 2>&1
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
eff="$(record "$root/.nogging/state/sessions/$name.json" effective_settings_path)"
floor_out=$(python3 - "$repo_root/scripts/nogg" "$eff" <<'PY'
import json, re, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_floor", sys.argv[1]).load_module()
valid = re.compile(r'^(Bash\([^()]*\S[^()]*\)|Bash|WebFetch)$')
bad = [e for e in m.FLOOR_DENY if not valid.match(e)]
if bad:
    print("INVALID:", bad); sys.exit(1)
deny = json.load(open(sys.argv[2]))["permissions"]["deny"]
missing = [e for e in m.FLOOR_DENY if e not in deny]
if missing:
    print("MISSING:", missing); sys.exit(1)
print("OK %d floor entries valid and present verbatim" % len(m.FLOOR_DENY))
PY
) && floor_rc=0 || floor_rc=$?
[[ "$floor_rc" -eq 0 ]] \
  && echo "ok   - floor: every FLOOR_DENY entry is a valid rule and reaches the effective settings verbatim ($floor_out)" \
  || { echo "FAIL - floor: $floor_out"; fail=1; }
unset NOGGING_ROOT

# Every deny entry in every shipped launch-profile is a syntactically valid rule
# (SPEC-3m8 / SPEC-js9: trusted.json shipped an invalid fork-bomb string that
# Claude Code rejected and that tripped a settings-warning dialog at launch).
# Path rules for Claude's file tools (`Read|Edit|Write(<gitignore pattern>)`, the
# Console-state fence of SPEC-wgph) are valid too, as is the bare question-dialog
# tool name the Orchestrator denies (TASK-CX3-002); nested parentheses never are.
prof_out=$(python3 - "$repo_root/.nogging/launch-profiles" <<'PY'
import json, re, sys, pathlib
valid = re.compile(r'^(Bash\([^()]*\S[^()]*\)|(Read|Edit|Write)\([^()\s]+\)|Bash|WebFetch|AskUserQuestion)$')
assert not valid.match('Read(a(b)c)') and not valid.match('Read()') and not valid.match('Read(a b)')
bad = {}
for p in sorted(pathlib.Path(sys.argv[1]).glob("*.json")):
    deny = json.load(open(p)).get("permissions", {}).get("deny", [])
    offenders = [e for e in deny if not valid.match(e)]
    if offenders:
        bad[p.name] = offenders
if bad:
    print("INVALID:", bad); sys.exit(1)
print("OK all shipped launch-profile deny entries valid")
PY
) && prof_rc=0 || prof_rc=$?
[[ "$prof_rc" -eq 0 ]] \
  && echo "ok   - profiles: every deny entry in every shipped launch-profile is a valid rule ($prof_out)" \
  || { echo "FAIL - profiles: $prof_out"; fail=1; }

# ===========================================================================
# Scenario: an unknown profile fails before any session exists
# ===========================================================================
root="$work/lp-unknown"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/lp-unknown-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-lp5"
"$nogg" session launch --role lead --bead SPEC-lp5 --profile no-such-profile >"$out" 2>&1 \
  && { echo "FAIL - lp-unknown: launch should have failed"; fail=1; } \
  || echo "ok   - lp-unknown: launch refused for an unresolvable profile"
check "lp-unknown: message explains the resolution failure" "did not resolve"
[[ -z "$(ls -A "$root/.nogging/state/sessions" 2>/dev/null)" ]] \
  && echo "ok   - lp-unknown: no session record or settings file was created" \
  || { echo "FAIL - lp-unknown: session state left behind"; ls -A "$root/.nogging/state/sessions"; fail=1; }
[[ ! -f "$TMUX_STUB_DIR/calls.log" ]] || ! grep -qF "new-session " "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - lp-unknown: no tmux session was created" \
  || { echo "FAIL - lp-unknown: tmux new-session was called"; cat "$TMUX_STUB_DIR/calls.log"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: --agent codex maps the level onto Codex's sandbox/approval model
# ===========================================================================
# codex stub: PATH-injected, logs its argv, never starts a real session.
cat >"$work/bin/codex" <<'STUB'
#!/usr/bin/env bash
{ printf 'codex'; for a in "$@"; do printf ' <%s>' "$a"; done; printf '\n'; } \
  >>"${CODEX_ARGV_LOG:?CODEX_ARGV_LOG unset}"
STUB
chmod +x "$work/bin/codex"

root="$work/codex-full"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/codex-full-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-cdx"
"$nogg" session launch --role lead --bead SPEC-cdx --agent codex --full-access >"$out" 2>&1 \
  || { echo "FAIL - codex-full: launch errored"; cat "$out"; fail=1; }
check "codex-full: missing-floor warning names the execpolicy file" "nogging.rules"
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
[[ "$(record "$rec" agent)" == "codex" ]] \
  && echo "ok   - codex-full: record shows agent codex" \
  || { echo "FAIL - codex-full: agent is $(record "$rec" agent)"; fail=1; }
[[ "$(record "$rec" codex_startup_prompt)" == "True" ]] \
  && echo "ok   - codex-full: cold launch records that it passed a startup prompt" \
  || { echo "FAIL - codex-full: startup prompt marker is $(record "$rec" codex_startup_prompt)"; fail=1; }
[[ "$(record "$rec" effective_settings_path)" == "None" ]] \
  && echo "ok   - codex-full: no per-session effective-settings file for Codex" \
  || { echo "FAIL - codex-full: effective_settings_path is $(record "$rec" effective_settings_path)"; fail=1; }
[[ ! -f "$root/.nogging/state/sessions/$name.settings.json" ]] \
  && echo "ok   - codex-full: no <name>.settings.json written" \
  || { echo "FAIL - codex-full: a settings file was written for Codex"; fail=1; }
cp "$TMUX_STUB_DIR/calls.log" "$out"
check "codex-full: wrapper call carries --agent codex"          "--agent codex"
check "codex-full: trusted maps to workspace-write sandbox"     "--sandbox workspace-write"
check "codex-full: trusted maps to approval never"              "--approval never"
check "codex-full: trusted enables outbound network"            "--network on"
check "codex-full: openspec/ requested as a read-only root (TASK-TWB-004)" "--readonly-root"
grep -qE -- "--readonly-root [^ ]*/openspec" "$out" \
  && echo "ok   - codex-full: the read-only root is the session's openspec/ dir" \
  || { echo "FAIL - codex-full: --readonly-root path is not openspec/"; cat "$out"; fail=1; }
"$nogg" session list >"$out" 2>&1
check "codex-full: session list has an AGENT column"            "AGENT"
check "codex-full: session list shows codex for the session"    "codex"
unset NOGGING_ROOT

# ===========================================================================
# Scenario: the wrapper execs `codex` with the mapped flags, and never a
# rule-ignoring or sandbox-bypassing flag
# ===========================================================================
export CODEX_ARGV_LOG="$work/codex-argv.log"; : >"$CODEX_ARGV_LOG"
"$here/session-launch" --agent codex --sandbox read-only --approval on-request \
  --network on --prompt "$work/codex-full/.nogging/launch-prompts/autonomous.md" \
  --cwd "$work/codex-full" --bead SPEC-cdx >"$out" 2>&1 \
  || { echo "FAIL - codex-wrap: wrapper errored"; cat "$out"; fail=1; }
cp "$CODEX_ARGV_LOG" "$out"
check "codex-wrap: passes --cd"                         "<--cd>"
refute "codex-wrap: read-only omits --add-dir"           "<--add-dir>"
check "codex-wrap: passes the sandbox mode to --sandbox" "<--sandbox> <read-only>"
check "codex-wrap: maps approval to --ask-for-approval" "<--ask-for-approval> <on-request>"
check "codex-wrap: --network on enables network via -c override" "sandbox_workspace_write.network_access=true"
refute "codex-wrap: --network on does not also emit the =false override" "network_access=false"
refute "codex-wrap: never passes --ignore-rules"       "ignore-rules"
refute "codex-wrap: never bypasses approvals/sandbox"  "dangerously-bypass"

# Codex CLI 0.162.1 accepts only on-request and never. Refuse unsupported
# approval values before invoking Codex.
: >"$CODEX_ARGV_LOG"
if "$here/session-launch" --agent codex --sandbox workspace-write --approval untrusted \
  --network off --cwd "$work/codex-full" --bead SPEC-cdx >"$out" 2>&1; then
  echo "FAIL - codex-approval: unsupported value should be refused"; fail=1
else
  echo "ok   - codex-approval: unsupported value refused during preflight"
fi
check "codex-approval: refusal names supported values" "expected on-request or never"
[[ ! -s "$CODEX_ARGV_LOG" ]] \
  && echo "ok   - codex-approval: Codex was not invoked" \
  || { echo "FAIL - codex-approval: Codex was invoked before refusal"; fail=1; }

# ... and --network off emits the =false override (restricted path)
: >"$CODEX_ARGV_LOG"
"$here/session-launch" --agent codex --sandbox read-only --approval on-request \
  --network off --prompt "$work/codex-full/.nogging/launch-prompts/autonomous.md" \
  --cwd "$work/codex-full" --bead SPEC-cdx >"$out" 2>&1 \
  || { echo "FAIL - codex-wrap-off: wrapper errored"; cat "$out"; fail=1; }
cp "$CODEX_ARGV_LOG" "$out"
check  "codex-wrap-off: --network off disables network via -c override" "sandbox_workspace_write.network_access=false"
refute "codex-wrap-off: --network off does not emit the =true override" "network_access=true"

# ===========================================================================
# Scenario: a Claude settings file with --agent codex fails before any session
# ===========================================================================
root="$work/codex-reject"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/codex-reject-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-rej"
"$nogg" session launch --role lead --bead SPEC-rej --agent codex \
  --profile "$root/.nogging/launch-profiles/restricted.json" >"$out" 2>&1 \
  && { echo "FAIL - codex-reject: launch should have failed"; fail=1; } \
  || echo "ok   - codex-reject: a .json profile with --agent codex is refused"
check "codex-reject: message says it is a Claude settings file" "Claude settings file"
[[ -z "$(ls -A "$root/.nogging/state/sessions" 2>/dev/null)" ]] \
  && echo "ok   - codex-reject: no session record was created" \
  || { echo "FAIL - codex-reject: session state left behind"; ls -A "$root/.nogging/state/sessions"; fail=1; }
[[ ! -f "$TMUX_STUB_DIR/calls.log" ]] || ! grep -qF "new-session " "$TMUX_STUB_DIR/calls.log" \
  && echo "ok   - codex-reject: no tmux session was created" \
  || { echo "FAIL - codex-reject: tmux new-session was called"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: --agent pi --full-access (trusted) maps onto the always-on guard
# extension (TASK-PIA-010)
# ===========================================================================
# pi stub: PATH-injected, logs its argv, never starts a real process.
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env bash
# The launch's Pi 1.4.0 check reads `pi --help` before any side effect.
[[ "$*" == --help ]] && { echo "  --session-id <id>"; exit 0; }
{ printf 'pi'; for a in "$@"; do printf ' <%s>' "$a"; done; printf '\n'; } \
  >>"${PI_ARGV_LOG:?PI_ARGV_LOG unset}"
STUB
chmod +x "$work/bin/pi"

root="$work/pi-full"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/pi-full-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-pia"
# Without the guard there is nothing to snapshot: the launch refuses before any
# record, log or tmux session exists (pi-harness-parity Decision 13).
if "$nogg" session launch --role lead --bead SPEC-pia --agent pi --full-access >"$out" 2>&1; then
  echo "FAIL - pi-full: a launch without the guard was accepted"; fail=1
fi
check "pi-full: a missing guard refuses the launch, naming the guard extension" ".pi/extensions/nogging-guard.ts"
[[ -z "$(ls -A "$root/.nogging/state/sessions" 2>/dev/null)" ]] && ! grep -qF "new-session" "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
  && echo "ok   - pi-full: the refusal leaves no record and no tmux session" \
  || { echo "FAIL - pi-full: a refused launch left side effects"; fail=1; }
mkdir -p "$root/.pi/extensions"
cp "$here/../.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/"
"$nogg" session launch --role lead --bead SPEC-pia --agent pi --full-access >"$out" 2>&1 \
  || { echo "FAIL - pi-full: launch errored"; cat "$out"; fail=1; }
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
[[ "$(record "$rec" agent)" == "pi" ]] \
  && echo "ok   - pi-full: record shows agent pi" \
  || { echo "FAIL - pi-full: agent is $(record "$rec" agent)"; fail=1; }
[[ "$(record "$rec" effective_settings_path)" == "None" ]] \
  && echo "ok   - pi-full: no per-session effective-settings file for Pi" \
  || { echo "FAIL - pi-full: effective_settings_path is $(record "$rec" effective_settings_path)"; fail=1; }
[[ ! -f "$root/.nogging/state/sessions/$name.settings.json" ]] \
  && echo "ok   - pi-full: no <name>.settings.json written" \
  || { echo "FAIL - pi-full: a settings file was written for Pi"; fail=1; }
cp "$TMUX_STUB_DIR/calls.log" "$out"
check "pi-full: wrapper call carries --agent pi" "--agent pi"
"$nogg" session list >"$out" 2>&1
check "pi-full: session list has an AGENT column"         "AGENT"
# a bare "pi" substring would spuriously match "SPEC-pia" itself, so anchor on
# the padded AGENT cell (2+ spaces on both sides — see _agent_display()).
check "pi-full: session list shows pi in the AGENT column" "  pi  "
unset NOGGING_ROOT

# ===========================================================================
# Scenario: a Pi launch creates the session's owner-only inbox and passes its
# path; only a lifecycle extension that declares the inbox protocol gets the
# inbox path for kickoff (TASK-PIH-006)
# ===========================================================================
# The pi-full launch above ran without a lifecycle extension: an older payload.
older_rec="$(ls "$work"/pi-full/.nogging/state/sessions/*.json | grep -v '\.settings\.json$')"
[[ "$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("pi_inbox"))' "$older_rec")" == "None" ]] \
  && echo "ok   - pi-inbox: an older payload (no inbox protocol) records no pi_inbox" \
  || { echo "FAIL - pi-inbox: pi_inbox recorded without a declaring lifecycle extension"; fail=1; }
root="$work/pi-inbox"; make_root "$root"
mkdir -p "$root/.pi/extensions"
cp "$here/../.pi/extensions/nogging-guard.ts" "$here/../.pi/extensions/nogging-lifecycle.ts" "$root/.pi/extensions/"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/pi-inbox-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-pic"
"$nogg" session launch --role lead --bead SPEC-pic --agent pi --full-access >"$out" 2>&1 \
  || { echo "FAIL - pi-inbox: launch errored"; cat "$out"; fail=1; }
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
inbox="$root/.nogging/state/sessions/$name.pi-inbox"
[[ "$(record "$rec" pi_inbox)" == "1" ]] \
  && echo "ok   - pi-inbox: the record names the inbox protocol" \
  || { echo "FAIL - pi-inbox: pi_inbox is $(record "$rec" pi_inbox)"; fail=1; }
[[ -d $inbox && ! -L $inbox && "$(stat -c %a "$inbox")" == "700" ]] \
  && echo "ok   - pi-inbox: the inbox exists owner-only beside the record" \
  || { echo "FAIL - pi-inbox: inbox missing or not 0700"; ls -ld "$inbox"; fail=1; }
cp "$TMUX_STUB_DIR/calls.log" "$out"
check "pi-inbox: the session environment carries the inbox path" "NOGG_PI_INBOX=$inbox"
"$nogg" session stop "$name" >/dev/null 2>&1 || true
"$nogg" session cleanup "$name" >/dev/null 2>&1 || true
[[ ! -e $inbox ]] \
  && echo "ok   - pi-inbox: cleanup removes the retired session's inbox" \
  || { echo "FAIL - pi-inbox: the inbox survived cleanup"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: missing isolation is reported, not enforced — a restricted Pi Lead
# launches, and its capabilities read isolation `no` enforced by `none`
# (pi-primary-runtime TASK-PPR-001, design Decision 3)
# ===========================================================================
root="$work/pi-noiso"; make_root "$root"
mkdir -p "$root/.pi/extensions"
cp "$here/../.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/pi-noiso-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-pid"
"$nogg" session launch --role lead --bead SPEC-pid --agent pi >"$out" 2>&1 \
  && echo "ok   - pi-noiso: a restricted Pi Lead launches without OS isolation" \
  || { echo "FAIL - pi-noiso: the restricted launch was refused"; cat "$out"; fail=1; }
name="$(ls "$root/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
[[ -n "$name" && "$(record "$root/.nogging/state/sessions/$name.json" profile)" == "restricted" ]] \
  && echo "ok   - pi-noiso: the session record is the restricted profile's" \
  || { echo "FAIL - pi-noiso: no restricted record ($name)"; fail=1; }
"$nogg" session capabilities --agent pi --json >"$out" 2>&1
python3 - "$out" <<'PY' && echo "ok   - pi-noiso: its capabilities read isolation no, enforced by none" \
  || { echo "FAIL - pi-noiso: capabilities"; cat "$out"; fail=1; }
import json, sys
doc = json.load(open(sys.argv[1]))
isolation = doc["capabilities"]["isolation"]
assert doc["profile"] == "restricted" and doc["schema_version"] == 2, doc
assert (isolation["answer"], isolation["enforced_by"]) == ("no", "none"), isolation
PY
"$nogg" session stop "$name" >/dev/null 2>&1 || true
"$nogg" session cleanup "$name" >/dev/null 2>&1 || true
unset NOGGING_ROOT

# ===========================================================================
# Scenario: the wrapper execs `pi` with the mapped flags, and never a flag
# that would suppress or bypass the always-on guard extension
# ===========================================================================
export PI_ARGV_LOG="$work/pi-argv.log"; : >"$PI_ARGV_LOG"
mkdir -p "$work/pi-full/.pi/extensions"
cp "$here/../.pi/extensions/nogging-guard.ts" "$here/../.pi/extensions/nogging-lifecycle.ts" "$work/pi-full/.pi/extensions/"
"$here/session-launch" --agent pi --provider anthropic --model claude-x \
  --prompt "$work/pi-full/.nogging/launch-prompts/autonomous.md" \
  --cwd "$work/pi-full" --bead SPEC-pia >"$out" 2>&1 \
  || { echo "FAIL - pi-wrap: wrapper errored"; cat "$out"; fail=1; }
cp "$PI_ARGV_LOG" "$out"
check "pi-wrap: explicitly loads the guard" "<--extension> <$work/pi-full/.pi/extensions/nogging-guard.ts>"
check "pi-wrap: explicitly loads the lifecycle extension" "<--extension> <$work/pi-full/.pi/extensions/nogging-lifecycle.ts>"
check "pi-wrap: always passes --approve"                       "<--approve>"
check "pi-wrap: forwards --provider"                           "<--provider> <anthropic>"
check "pi-wrap: forwards --model"                              "<--model> <claude-x>"
check "pi-wrap: appends the prompt via --append-system-prompt" "<--append-system-prompt>"
refute "pi-wrap: never passes --no-approve"     "no-approve"
# Decision 13: discovered and configured extensions are off, and the guard still
# loads, because explicit --extension paths load after --no-extensions.
check "pi-wrap: loads only the listed extensions, the guard first" "<--approve> <--no-extensions> <--extension> <$work/pi-full/.pi/extensions/nogging-guard.ts>"

# A missing lifecycle extension is a warning: observability never blocks a launch.
: >"$PI_ARGV_LOG"
mkdir -p "$work/pi-nolife/.pi/extensions"
cp "$here/../.pi/extensions/nogging-guard.ts" "$work/pi-nolife/.pi/extensions/"
"$here/session-launch" --agent pi --cwd "$work/pi-nolife" --bead SPEC-pib >"$out" 2>&1 \
  && echo "ok   - pi-nolife: launch succeeds without the lifecycle extension" \
  || { echo "FAIL - pi-nolife: a missing lifecycle extension blocked the launch"; cat "$out"; fail=1; }
grep -qF "Pi lifecycle extension is missing" "$out" \
  && echo "ok   - pi-nolife: warns about the missing lifecycle extension" \
  || { echo "FAIL - pi-nolife: no warning"; cat "$out"; fail=1; }
cp "$PI_ARGV_LOG" "$out"
check "pi-nolife: still loads the guard" "<--extension> <$work/pi-nolife/.pi/extensions/nogging-guard.ts>"
refute "pi-nolife: passes no lifecycle path" "nogging-lifecycle"

# ===========================================================================
# Scenario: redact() scrubs a secret-named value in a `-c key=value` override
# ===========================================================================
red_out=$(python3 - "$repo_root/scripts/nogg" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_redact", sys.argv[1]).load_module()
print(m.redact("codex -c 'model_providers.x.auth_token=\"sk-DO-NOT-LEAK-abc\"' --cd ."))
print(m.redact("codex -c sandbox_workspace_write.network_access=false"))
PY
)
[[ "$red_out" == *'***REDACTED***'* && "$red_out" != *'sk-DO-NOT-LEAK-abc'* ]] \
  && echo "ok   - redact-c: a secret-named -c override value is scrubbed in the record" \
  || { echo "FAIL - redact-c: secret survived redact() ($red_out)"; fail=1; }
[[ "$red_out" == *'network_access=false'* ]] \
  && echo "ok   - redact-c: a non-secret -c override is left intact" \
  || { echo "FAIL - redact-c: over-redacted a benign override ($red_out)"; fail=1; }

# ===========================================================================
# Scenario: the `name=value` rule is linear, knows the short password names and
# both copies of it agree (TASK-SRF-002)
# ===========================================================================
if python3 - "$repo_root/scripts/nogg" "$repo_root/scripts/lib" <<'PY'
import sys, time
from importlib.machinery import SourceFileLoader
sys.path.insert(0, sys.argv[2]); sys.dont_write_bytecode = True
import loop_config
m = SourceFileLoader("sf_srf2", sys.argv[1]).load_module()
R = "***REDACTED***"
copies = {"host": lambda t: m.redact(t),
          "loop_config": lambda t: loop_config.redact_assignments(t, R)}
for label, run in copies.items():
    for blob in ("token" * 13108, "a" * 65536, "pass-" * 13108):
        started = time.monotonic()
        out = run(blob + "=hunter2 tail")
        assert time.monotonic() - started < 1, (label, "slow")
        assert "hunter2" not in out and out.endswith(R + " tail"), (label, out[-40:])
    started = time.monotonic()
    run("token" * 13108 + " no equals")
    run("a=" + " " * 65536)
    run(("x" * 255 + " ") * 300)
    assert time.monotonic() - started < 1, (label, "slow without a value")
    assert run("pass=hunter2 DB_PWD=hunter2 my.passphrase=hunter2") == f"pass={R} DB_PWD={R} my.passphrase={R}", label
    assert run("bypass=1 compass=2 pass_file=3 passport=4") == "bypass=1 compass=2 pass_file=3 passport=4", label
    assert run("a=--token=zz") == f"a=--token={R}", label
    assert run("NOGG_SESSION_AUTHORITY=restricted") == "NOGG_SESSION_AUTHORITY=restricted", label
shared = ("codex -c 'x.auth_token=\"sk-abc\"' --cd . DB_PWD=a pass = b bypass=1 API_KEY='q r' "
          "ok=fine --password=zz tokenpass=1 PASSPHRASE=x GIT_AUTHOR_NAME=n")
assert copies["host"](shared) == copies["loop_config"](shared), "the two copies disagree"
assert loop_config.secret_assignment("DB_PWD=a") and not loop_config.secret_assignment("bypass=1")
PY
then echo "ok   - redact-rule: linear on a 64 KiB name run, pass/pwd names, bypass kept, copies agree"
else echo "FAIL - redact-rule: the name=value rule"; fail=1; fi

# ===========================================================================
# Scenario: --role orchestrator launches Bead-less, FULL-ACCESS, floor lifted
# (TASK-ORC-003 / TASK-ORC-004)
# ===========================================================================
root="$work/orc"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/orc-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN=""
"$nogg" session launch --role orchestrator --profile orchestrator >"$out" 2>&1 \
  || { echo "FAIL - orc: launch errored"; cat "$out"; fail=1; }
check "orc: launch reports the singleton name" "launched nogg-orchestrator-orc"
orcrec="$root/.nogging/state/sessions/nogg-orchestrator-orc.json"
[[ -f "$orcrec" ]] \
  && echo "ok   - orc: record written under the fixed name" \
  || { echo "FAIL - orc: no record at the fixed name"; fail=1; }
[[ "$(record "$orcrec" bead_id)" == "None" ]] \
  && echo "ok   - orc: record carries a null Bead id" \
  || { echo "FAIL - orc: bead_id is $(record "$orcrec" bead_id)"; fail=1; }
[[ "$(record "$orcrec" role)" == "orchestrator" ]] \
  && echo "ok   - orc: record role is orchestrator" \
  || { echo "FAIL - orc: role is $(record "$orcrec" role)"; fail=1; }
[[ "$(record "$orcrec" floor_lifted)" == "True" ]] \
  && echo "ok   - orc: record marks floor_lifted true" \
  || { echo "FAIL - orc: floor_lifted is $(record "$orcrec" floor_lifted)"; fail=1; }
[[ "$(record "$orcrec" openspec_readonly)" == "False" ]] \
  && echo "ok   - orc: openspec/ read-only root not applied" \
  || { echo "FAIL - orc: openspec_readonly is $(record "$orcrec" openspec_readonly)"; fail=1; }
cp "$(record "$orcrec" effective_settings_path)" "$out"
check "orc: effective settings keep bypassPermissions" '"defaultMode": "bypassPermissions"'
check "orc: effective settings keep the accepted-disclaimer key" '"skipDangerousModePermissionPrompt": true'
refute "orc: no floor deny in the effective settings (sudo)"  'Bash(sudo:*)'
refute "orc: no floor deny in the effective settings (rm -rf)" 'Bash(rm -rf:*)'
refute "orc: no openspec/ deny in the effective settings" 'Edit(openspec/**)'
refute "orc: the Nogging-only keys never reach Claude" 'nogging_floor'
env -u TERM "$nogg" session list >"$out" 2>&1
check "orc: session list shows the orchestrator row" "nogg-orchestrator-orc"
check "orc: session list marks it FULL-ACCESS" "FULL-ACCESS"
"$nogg" session launch --role orchestrator --profile orchestrator >"$out" 2>&1 \
  && { echo "FAIL - orc: a second orchestrator launch should be refused"; fail=1; } \
  || echo "ok   - orc: a second live orchestrator launch is refused"
check "orc: the refusal points at orchestrator run" "orchestrator run"
unset NOGGING_ROOT

# ===========================================================================
# Scenario: --bead is still required for every non-orchestrator role
# ===========================================================================
root="$work/orc-bead"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/orc-bead-tmux"; mkdir -p "$TMUX_STUB_DIR"
"$nogg" session launch --role lead >"$out" 2>&1 \
  && { echo "FAIL - orc-bead: lead without --bead should fail"; fail=1; } \
  || echo "ok   - orc-bead: lead without --bead is refused"
check "orc-bead: the message names the Bead-optional roles" "optional for planning and orchestrator"
unset NOGGING_ROOT

# ===========================================================================
# Scenario: the orchestrator profile's floor keys are ignored for other roles —
# a lead session on --profile orchestrator still runs floored and fenced
# (TASK-ORC-004)
# ===========================================================================
root="$work/orc-lead"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/orc-lead-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-ol1"
"$nogg" session launch --role lead --bead SPEC-ol1 --profile orchestrator >"$out" 2>&1 \
  || { echo "FAIL - orc-lead: launch errored"; cat "$out"; fail=1; }
name="$(ls "$root/.nogging/state/sessions" | grep '^sf-lead' | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//')"
rec="$root/.nogging/state/sessions/$name.json"
[[ "$(record "$rec" floor_lifted)" == "False" ]] \
  && echo "ok   - orc-lead: floor NOT lifted for a lead on the orchestrator profile" \
  || { echo "FAIL - orc-lead: floor_lifted is $(record "$rec" floor_lifted)"; fail=1; }
cp "$(record "$rec" effective_settings_path)" "$out"
check "orc-lead: the floor is still unioned in (sudo)"  'Bash(sudo:*)'
check "orc-lead: the floor is still unioned in (rm -rf)" 'Bash(rm -rf:*)'
check "orc-lead: openspec/ is still fenced" 'Edit(openspec/**)'
[[ "$(record "$rec" openspec_readonly)" == "True" ]] \
  && echo "ok   - orc-lead: openspec/ read-only root still applied" \
  || { echo "FAIL - orc-lead: openspec_readonly is $(record "$rec" openspec_readonly)"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: --role orchestrator is refused for a non-Claude agent (Claude-only)
# ===========================================================================
root="$work/orc-codex"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/orc-codex-tmux"; mkdir -p "$TMUX_STUB_DIR"
"$nogg" session launch --role orchestrator --agent codex --profile orchestrator >"$out" 2>&1 \
  && { echo "FAIL - orc-codex: should be refused"; fail=1; } \
  || echo "ok   - orc-codex: --role orchestrator --agent codex is refused"
unset NOGGING_ROOT

# ===========================================================================
# Scenario: a Lead launch is refused for a Bead with a recorded, unmet
# dependency — no tmux session, no metadata record (TASK-DAL-001/004)
# ===========================================================================
root="$work/dal-blocked"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/dal-blocked-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-dal1"
export BD_DEP_LIST_JSON='[{"id":"SPEC-blocker","status":"open"}]'
"$nogg" session launch --role lead --bead SPEC-dal1 >"$out" 2>&1 \
  && { echo "FAIL - dal-blocked: launch should be refused"; fail=1; } \
  || echo "ok   - dal-blocked: lead launch refused for an unmet dependency"
check "dal-blocked: the message names the blocking Bead" "SPEC-blocker"
[[ -z "$(ls "$root/.nogging/state/sessions" 2>/dev/null)" ]] \
  && echo "ok   - dal-blocked: no session record was created" \
  || { echo "FAIL - dal-blocked: a session record exists"; fail=1; }
[[ -z "$(ls "$TMUX_STUB_DIR" 2>/dev/null | grep '^sess-')" ]] \
  && echo "ok   - dal-blocked: no tmux session was created" \
  || { echo "FAIL - dal-blocked: a tmux session exists"; fail=1; }
unset BD_DEP_LIST_JSON NOGGING_ROOT

# ===========================================================================
# Scenario: the same specialist launch is refused too, then allowed once the
# dependency is closed (TASK-DAL-001/004)
# ===========================================================================
root="$work/dal-specialist"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/dal-specialist-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-dal2"
export BD_DEP_LIST_JSON='[{"id":"SPEC-blocker2","status":"in_progress"}]'
"$nogg" session launch --role specialist:backend-engineer --bead SPEC-dal2 >"$out" 2>&1 \
  && { echo "FAIL - dal-specialist: launch should be refused"; fail=1; } \
  || echo "ok   - dal-specialist: specialist launch refused for an unmet dependency"
check "dal-specialist: the message names the blocking Bead" "SPEC-blocker2"
export BD_DEP_LIST_JSON='[{"id":"SPEC-blocker2","status":"closed"}]'
"$nogg" session launch --role specialist:backend-engineer --bead SPEC-dal2 >"$out" 2>&1 \
  || { echo "FAIL - dal-specialist: launch should be allowed once closed"; cat "$out"; fail=1; }
check "dal-specialist: launch allowed once the dependency is closed" "launched sf-spec-backend-engineer-spec-dal2-"
unset BD_DEP_LIST_JSON NOGGING_ROOT

# ===========================================================================
# Scenario: a Bead with zero recorded dependencies, and --role orchestrator,
# are both unaffected (TASK-DAL-001/004)
# ===========================================================================
root="$work/dal-unaffected"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/dal-unaffected-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-dal3"
export BD_DEP_LIST_JSON='[]'
"$nogg" session launch --role lead --bead SPEC-dal3 >"$out" 2>&1 \
  || { echo "FAIL - dal-unaffected: lead launch with no deps should succeed"; cat "$out"; fail=1; }
check "dal-unaffected: a Bead with zero dependencies launches as before" "launched sf-lead-spec-dal3-"
export BD_DEP_LIST_JSON='[{"id":"SPEC-whatever","status":"open"}]'
"$nogg" session launch --role orchestrator --profile orchestrator >"$out" 2>&1 \
  || { echo "FAIL - dal-unaffected: orchestrator launch should be unaffected"; cat "$out"; fail=1; }
check "dal-unaffected: --role orchestrator is unaffected by dependency state" "launched nogg-orchestrator-"
unset BD_DEP_LIST_JSON NOGGING_ROOT

# ===========================================================================
# Scenario: one live writer per Bead on a host (agent-work-context Decision 8).
# A second Lead is refused while the first lives, before any record or backend
# session; a stopped holder does not block; a whole-change kickoff holds its
# change's other Beads; with multi_machine on, an assignee shaped like a session
# name with no record here is refused.
# ===========================================================================
lead_records() { ls "$1/.nogging/state/sessions" 2>/dev/null | grep '^sf-lead-.*\.json$' | grep -v '\.settings\.json$' || true; }
root="$work/one-writer"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/one-writer-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-ow1 SPEC-ow2 SPEC-ow3"
"$nogg" session launch --role lead --bead SPEC-ow1 >"$out" 2>&1 \
  || { echo "FAIL - one-writer: the first Lead should launch"; cat "$out"; fail=1; }
first="$(lead_records "$root" | sed 's/\.json$//')"
before_calls="$(grep -c '^new-session ' "$TMUX_STUB_DIR/calls.log")"
"$nogg" session launch --role lead --bead SPEC-ow1 >"$out" 2>&1 \
  && { echo "FAIL - one-writer: a second Lead should be refused"; fail=1; } \
  || echo "ok   - one-writer: a second Lead is refused while the first lives"
check "one-writer: the refusal names the live holder" "session $first holds it"
check "one-writer: the refusal names session stop" "scripts/nogg session stop $first"
[[ "$(lead_records "$root" | wc -l)" -eq 1 ]] \
  && echo "ok   - one-writer: no second record was created" \
  || { echo "FAIL - one-writer: a second record exists"; lead_records "$root"; fail=1; }
[[ "$(grep -c '^new-session ' "$TMUX_STUB_DIR/calls.log")" -eq "$before_calls" ]] \
  && echo "ok   - one-writer: no backend session was created" \
  || { echo "FAIL - one-writer: new-session was called"; fail=1; }
"$nogg" session launch --role specialist:backend-engineer --bead SPEC-ow1 >"$out" 2>&1 \
  || { echo "FAIL - one-writer: a specialist under the live Lead should launch"; cat "$out"; fail=1; }
check "one-writer: a specialist for the held Bead is not a second Lead" "launched sf-spec-backend-engineer-spec-ow1-"
"$nogg" session stop "$first" >/dev/null 2>&1 || { echo "FAIL - one-writer: stop failed"; fail=1; }
"$nogg" session launch --role lead --bead SPEC-ow1 >"$out" 2>&1 \
  || { echo "FAIL - one-writer: a stopped holder should not block"; cat "$out"; fail=1; }
check "one-writer: a stopped holder does not block" "launched sf-lead-spec-ow1-"
second="$(grep -o 'launched sf-lead-spec-ow1-[^ ]*' "$out" | head -1 | sed 's/^launched //')"
python3 -c '
import json, sys
path = sys.argv[1]
record = json.load(open(path))
record["authorized_change"] = "demo-change"
json.dump(record, open(path, "w"))
' "$root/.nogging/state/sessions/$second.json"
export BD_SHOW_EXTRA=',"labels":["openspec:change:demo-change","openspec:task:TASK-OW-002"]'
"$nogg" session launch --role lead --bead SPEC-ow2 >"$out" 2>&1 \
  && { echo "FAIL - one-writer: a Bead of a change held by a whole-change Lead should be refused"; fail=1; } \
  || echo "ok   - one-writer: a whole-change Lead holds its change's other Beads"
check "one-writer: the change holder is named" "session $second holds it"
unset BD_SHOW_EXTRA
"$nogg" session stop "$second" >/dev/null 2>&1 || true
python3 -c '
import json, sys
cfg = json.load(open(sys.argv[1])); cfg["multi_machine"] = True
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
' "$root/.nogging/config.json"
export BD_SHOW_EXTRA=',"assignee":"sf-lead-spec-ow3-20261212t010101-abcd"'
"$nogg" session launch --role lead --bead SPEC-ow3 >"$out" 2>&1 \
  && { echo "FAIL - one-writer: an assignee session unknown here should be refused under multi_machine"; fail=1; } \
  || echo "ok   - one-writer: multi_machine refuses a Bead held by a session unknown on this host"
check "one-writer: the assignee is named" "assigned to session sf-lead-spec-ow3-20261212t010101-abcd"
export BD_SHOW_EXTRA=',"assignee":"Nogging Lead"'
"$nogg" session launch --role lead --bead SPEC-ow3 >"$out" 2>&1 \
  || { echo "FAIL - one-writer: a person as assignee should not block"; cat "$out"; fail=1; }
check "one-writer: an assignee that is no session name does not block" "launched sf-lead-spec-ow3-"
unset BD_SHOW_EXTRA NOGGING_ROOT

# ===========================================================================
# Scenario: doctor flags a running Lead session whose Bead became blocked
# after launch, and stays silent once the dependency is closed (TASK-DAL-003/004)
# ===========================================================================
root="$work/dal-doctor"; make_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/dal-doctor-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-dal4"
export BD_DEP_LIST_JSON='[]'
"$nogg" session launch --role lead --bead SPEC-dal4 >/dev/null 2>&1 \
  || { echo "FAIL - dal-doctor: setup launch failed"; fail=1; }
export BD_DEP_LIST_JSON='[{"id":"SPEC-blocker4","status":"open"}]'
"$nogg" doctor >"$out" 2>&1 || true
check "dal-doctor: a retroactively blocked running session is flagged" "now has an unmet dependency on SPEC-blocker4"
export BD_DEP_LIST_JSON='[{"id":"SPEC-blocker4","status":"closed"}]'
"$nogg" doctor >"$out" 2>&1 || true
refute "dal-doctor: the NOTE is gone once the dependency is closed" "now has an unmet dependency"
unset BD_DEP_LIST_JSON NOGGING_ROOT

# Contract failures must happen before tmux mutations or settings writes.
# Admission may query has-session while reconciling existing reservations.
for defect in missing-launch stale-version sandbox; do
  root="$work/contract-$defect"; make_root "$root"
  export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/contract-$defect-tmux"
  export BD_KNOWN="SPEC-contract"
  python3 - "$root" "$defect" <<'PYFIX'
import json, pathlib, subprocess, sys
root, defect = pathlib.Path(sys.argv[1]), sys.argv[2]
helper = root / 'scripts/session-launch'
if defect == 'missing-launch':
    helper.unlink()
elif defect == 'nonexec-launch':
    helper.chmod(0o644)
elif defect == 'missing-writer':
    (root / 'scripts/session-log-writer').unlink()
else:
    contract = json.loads(subprocess.check_output([str(helper), '--contract']))
    if defect == 'stale-version':
        contract['version'] = 0
    else:
        contract['options'].pop('--' + defect)
    helper.write_text('#!/usr/bin/env python3\nprint(' + repr(json.dumps(contract)) + ')\n')
PYFIX
  args=(--role lead --bead SPEC-contract)
  case "$defect" in
    resume) args+=(--resume 00000000-0000-4000-8000-000000000001) ;;
    remote-control) args=(--role orchestrator) ;;
    sandbox|approval|network|readonly-root) args+=(--agent codex) ;;
    provider|model)
      printf 'provider = "test"\nmodel = "test"\n' >"$root/.nogging/launch-profiles/custom.pi.toml"
      args+=(--agent pi --profile "$root/.nogging/launch-profiles/custom.pi.toml") ;;
  esac
  if "$nogg" session launch "${args[@]}" >"$out" 2>&1; then
    echo "FAIL - contract $defect accepted"; fail=1
  fi
  check "contract $defect gives update remedy" "update"
  if [[ -d "$root/.nogging/state/sessions" ]] ||
      { [[ -e "$TMUX_STUB_DIR/calls.log" ]] && grep -qv '^has-session ' "$TMUX_STUB_DIR/calls.log"; }; then
    echo "FAIL - contract $defect caused side effects"; fail=1
  else
    echo "ok   - contract $defect refuses before tmux mutations or session files"
  fi
  unset NOGGING_ROOT
 done

# Exact resume is an internal orchestrator call, not a public launch flag.
root="$work/contract-resume"; make_root "$root"
export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/contract-resume-tmux"
python3 - "$root/scripts/session-launch" <<'PYFIX'
import json, pathlib, subprocess, sys
p = pathlib.Path(sys.argv[1])
c = json.loads(subprocess.check_output([str(p), '--contract']))
c['options'].pop('--resume')
p.write_text('#!/usr/bin/env python3\nprint(' + repr(json.dumps(c)) + ')\n')
PYFIX
python3 - "$nogg" >"$out" 2>&1 <<'PYTEST'
from importlib.machinery import SourceFileLoader
import sys
m = SourceFileLoader('resume_contract', sys.argv[1]).load_module()
try:
    m.session_launch('orchestrator', None, None, False, None,
                     resume='00000000-0000-4000-8000-000000000001')
except RuntimeError as exc:
    print(exc)
else:
    raise AssertionError('incompatible resume contract accepted')
PYTEST
check "contract resume checks internal exact-conversation flag" "cannot accept --resume"
if [[ -e "$TMUX_STUB_DIR/calls.log" || -d "$root/.nogging/state/sessions" ]]; then
  echo 'FAIL - resume contract caused side effects'; fail=1
fi
unset NOGGING_ROOT

# Execute the real wrapper before pipe-pane can attach, as with a fast CLI error.
for failure in unknown-flag exec-failure; do
  root="$work/startup-$failure"; make_root "$root"
  cp "$nogg" "$root/scripts/nogg"
  cp -r "$here/lib" "$root/scripts/lib"
  # This fixture tests fast runtime startup errors, not mount enforcement.
  # CI may prohibit user namespaces. Keep the real wrapper and substitute
  # only this fixture's boundary helper; dedicated fence tests use the real one.
  cp "$root/scripts/openspec-sandbox" "$root/scripts/openspec-sandbox-real"
  cat >"$root/scripts/openspec-sandbox" <<'BOUNDARY'
#!/bin/sh
if [ "${1:-}" = --contract ]; then
  exec "$(dirname "$0")/openspec-sandbox-real" --contract
fi
NOGG_OPENSPEC_FENCED=1 exec "$@"
BOUNDARY
  chmod +x "$root/scripts/openspec-sandbox"
  export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/startup-$failure-tmux"
  export BD_KNOWN="SPEC-startup" TMUX_STUB_FAST_EXIT=1
  export NOGG_TEST_API_TOKEN='fixture-private-value'
  if [[ "$failure" == unknown-flag ]]; then
    cat >"$work/bin/claude" <<'RUNTIME'
#!/usr/bin/env bash
printf 'runtime: unknown option --session-id; token=%s\n' "$NOGG_TEST_API_TOKEN" >&2
exit 64
RUNTIME
    expected='runtime: unknown option --session-id'
  else
    cat >"$work/bin/claude" <<'RUNTIME'
#!/usr/bin/env bash
exec nogging-nonexistent-runtime-fixture
RUNTIME
    expected='nogging-nonexistent-runtime-fixture'
  fi
  chmod +x "$work/bin/claude"
  if "$nogg" session launch --role lead --bead SPEC-startup >"$out" 2>&1; then
    echo "FAIL - startup $failure accepted"; fail=1
  fi
  check "startup $failure reports real error" "$expected"
  refute "startup $failure redacts console" "$NOGG_TEST_API_TOKEN"
  python3 - "$root" "$expected" <<'PYTEST'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1]) / '.nogging/state/sessions'
records = [p for p in root.glob('*.json') if not p.name.endswith('.settings.json')]
assert len(records) == 1
record = json.loads(records[0].read_text())
assert record['state'] == 'failed'
assert sys.argv[2] in record['exit_reason']
assert sys.argv[2] in pathlib.Path(record['log_path']).read_text()
assert 'fixture-private-value' not in ''.join(p.read_text() for p in root.iterdir() if p.is_file())
PYTEST
  unset NOGGING_ROOT TMUX_STUB_FAST_EXIT NOGG_TEST_API_TOKEN
 done

if [[ $fail -ne 0 ]]; then echo "session checks failed" >&2; exit 1; fi
echo "all session checks passed"
