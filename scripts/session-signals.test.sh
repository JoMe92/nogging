#!/usr/bin/env bash
# TASK-SWK-001 (openspec/changes/session-wake), slimmed by TASK-TSL-006: one signal
# written and read back, plus the pure-module unit files. Offline, no live agent.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

while IFS= read -r inherited; do
  case "$inherited" in
    NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
fx="$here/fixtures/session-signals"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
expect() { # expect <description> <expected> <actual>
  if [[ "$3" == "$2" ]]; then ok "$1"; else bad "$1 (expected: $2, got: $3)"; fi
}


root="$work/root"
mkdir -p "$root/.nogging/state/sessions" "$root/scripts"
git init -q "$root"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
events="$root/.nogging/state/sessions/s1.events.jsonl"
export NOGGING_ROOT="$root"

emit() { # emit <event> [stdin-file]   (session s1, agent from $AGENT)
  local ev="$1" in="${2:-/dev/null}"
  NOGG_SESSION_NAME=s1 NOGG_SESSION_AGENT="${AGENT:-claude}" "$nogg" session emit "$ev" <"$in"
}
last() { python3 -c "
import json,sys
rows=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]
print(json.dumps(rows[-1]) if rows else '')" "$events"; }
field() { python3 -c "import json,sys; print(json.loads(sys.argv[1]).get(sys.argv[2]))" "$1" "$2"; }

# --- one signal, written and read back ---------------------------------------
set_events() { rm -f "$events"; for e in "$@"; do emit "$e" >/dev/null; done; }
set_events turn_start turn_end
out=$(NOGG_SESSION_NAME=s1 NOGG_SESSION_AGENT=claude "$nogg" session signal blocked "worktree rebase refused: needs owner@example.com" 2>&1) \
  && ok "signal: blocked exits 0" || bad "signal: blocked failed: $out"
row=$(last)
expect "signal: appends a blocked event" "blocked" "$(field "$row" event)"
expect "signal: the reason is the redacted excerpt" "worktree rebase refused: needs ***EMAIL***" "$(field "$row" excerpt)"
if "$nogg" session signal done "x" >"$work/nosession.out" 2>&1; then bad "signal: must refuse outside a supervised session"; else
  grep -q "NOGG_SESSION_NAME" "$work/nosession.out" && ok "signal: refuses outside a supervised session, naming why" || bad "signal: refusal unclear: $(cat "$work/nosession.out")"; fi

# --- a name not shaped like a session name is refused as an unset one is (TASK-AIJ-004) ---
unset_cc=$("$nogg" session completion-check 2>&1; echo "rc=$?")
for bad_name in "../../x" "$work/abs/x"; do
  mkdir -p "$work/abs"
  for cmd in "emit turn_start" "signal done x"; do
    # shellcheck disable=SC2086
    if NOGG_SESSION_NAME="$bad_name" NOGG_SESSION_AGENT=claude "$nogg" session $cmd </dev/null >"$work/badname.out" 2>&1; then
      bad "session $cmd: must refuse NOGG_SESSION_NAME=$bad_name"
    else
      grep -q "NOGG_SESSION_NAME is not a session name" "$work/badname.out" \
        && ok "session $cmd: refuses $bad_name, naming the rule" || bad "session $cmd: refusal unclear: $(cat "$work/badname.out")"
    fi
  done
  cc=$(NOGG_SESSION_NAME="$bad_name" "$nogg" session completion-check 2>&1; echo "rc=$?")
  [[ "$cc" == *"not a session name"* && "${cc##*rc=}" == "${unset_cc##*rc=}" ]] \
    && ok "completion-check: $bad_name exits as an unset name does, naming the rule" || bad "completion-check: $bad_name gave: $cc"
done
stray=$(find "$work" "$root/.." -maxdepth 3 -name 'x.events.jsonl' 2>/dev/null | head -1)
expect "bad names: no events file outside the sessions directory" "" "$stray"
launch_name=sf-lead-spec-abc-20261216t120000-0a1b
NOGG_SESSION_NAME=$launch_name NOGG_SESSION_AGENT=claude "$nogg" session emit turn_start </dev/null >/dev/null 2>&1 \
  && [[ -s "$root/.nogging/state/sessions/$launch_name.events.jsonl" ]] \
  && ok "a launch-shaped name still appends its event" || bad "a launch-shaped name did not append"

[[ $fail -eq 0 ]] || { echo "session-signals: checks failed" >&2; exit 1; }
echo "session-signals: ok"
