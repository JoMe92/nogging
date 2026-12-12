#!/usr/bin/env bash
# Regression checks for the session-observability capability
# (openspec/changes/session-observability).
#
# TASK-SOB-001/002: one fixture pane per classified state, including the
# `Auto-update failed` false-positive regression, and `session watch --once`.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

while IFS= read -r inherited; do
  case "$inherited" in
    NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
classify() {
  # classify <adapter> <pane-text-stdin>
  PANE_TEXT="$(cat)" python3 - "$nogg" "$1" <<'PY'
import os, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_sob_classify", sys.argv[1]).load_module()
adapter = m.ADAPTERS[sys.argv[2]]
pane = os.environ["PANE_TEXT"]
print(m.classify(pane, adapter))
PY
}

# ===========================================================================
# claude adapter fixtures, one per state
# ===========================================================================
expect() { # expect <state> <description> <pane-text>
  got=$(printf '%b' "$3" | classify claude)
  [[ "$got" == "$1" ]] && ok "claude: $2 classifies $1" || bad "claude: $2: expected $1, got $got"
}
expect working "'esc to interrupt'" 'some output above\nesc to interrupt\n'
expect waiting_background "the Auto-update failed banner + background shells" \
  'Auto-update failed: no write permission to npm prefix\n3 shells still running\n'
expect unknown "the Auto-update failed banner alone" 'Auto-update failed: no write permission to npm prefix\n'
expect needs_input "a permission prompt" 'Do you want to proceed?\n❯ 1. Yes\n'
expect limit "the usage-limit banner" 'Claude usage limit reached. Your limit will reset at 3:30pm.\n'
border='────────────────────────────────────────'
composer="$border\n❯ \n$border\n  ⏵⏵ bypass permissions on (shift+tab to cycle)\n"
limit_line="  ⎿  You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n     /upgrade or /usage-credits to finish what you’re working on.\n"
expect limit "the 5-hour limit line alone" "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n"
expect limit "the 5-hour limit line followed by the idle ❯ prompt" \
  "✻ Brewed for 2m 58s · done 1:44 AM\n\n❯ [nogg wake w-20261212T010004Z items=1 urgent=0]\n  next: ./scripts/nogg worktree rebase\n$limit_line\n$composer"
expect limit "a limit with an unsent instruction in the composer" "$limit_line\n$border\n❯ continue\n$border\n"
expect idle "a limit line older than a newer, finished turn" \
  "$limit_line\n❯ the usage limit has reset, continue\n\n● Continuing with the rebase.\n\n✻ Brewed for 12s · done 3:12 AM\n\n$composer"
expect working "a limit line older than a newer, running turn" \
  "$limit_line\n❯ continue\n✶ Drizzling… (esc to interrupt)\n$composer"
scrolled="$limit_line"; for i in $(seq 1 14); do scrolled+="  newer output line $i\n"; done
expect idle "a limit line that scrolled past" "$scrolled$composer"
expect idle "a bare prompt" 'some prior output\n❯ \n'
expect awaiting_manual_approval "an idle pane in manual mode" 'some prior output\n⏸ manual mode on\n❯ \n'

# ===========================================================================
# TASK-SOB-002 CLI-level checks: a tmux + bd stub (same technique as
# scripts/session.test.sh), plus a `capture-pane` fixture file per session
# (`pane-<name>.txt`) this suite controls directly.
# ===========================================================================
work=$(mktemp -d)
repo_root="$(cd "$here/.." && pwd)"
trap 'rm -rf "$work"' EXIT
export HOME="$work/home"
mkdir -p "$HOME"

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "show" ]]; then
  id="${2:-}"
  for k in ${BD_KNOWN:-}; do
    if [[ "$k" == "$id" ]]; then printf '[{"id":"%s","title":"stub bead"}]\n' "$id"; exit 0; fi
  done
  echo '[]'; exit 1
fi
echo "stub bd: unexpected call in session-observability tests: $*" >&2
exit 1
STUB
chmod +x "$work/bin/bd"

cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?TMUX_STUB_DIR unset}"; mkdir -p "$d"
arg_after() { local flag="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$flag" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session)
    name="$(arg_after -s "$@")"; touch "$d/sess-$name" ;;
  has-session)
    name="$(arg_after -t "$@")"; [[ -f "$d/sess-$name" ]] ;;
  list-sessions)
    for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  capture-pane)
    name="$(arg_after -t "$@")"
    cat "$d/pane-$name.txt" 2>/dev/null || true ;;
  kill-session)
    name="$(arg_after -t "$@")"; rm -f "$d/sess-$name" ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/tmux"

export PATH="$work/bin:$PATH"

make_obs_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/scripts"
  git init -q "$r"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  cp -r "$repo_root/.nogging/launch-profiles" "$r/.nogging/" 2>/dev/null || true
  cp -r "$repo_root/.nogging/launch-prompts" "$r/.nogging/" 2>/dev/null || true
}
sess_name() { ls "$1/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//'; }

root="$work/watch-working"; make_obs_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/watch-working-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-w01"
"$nogg" session launch --role lead --bead SPEC-w01 >"$work/launch.log" 2>&1 \
  || { cat "$work/launch.log"; exit 1; }
name="$(sess_name "$root")"
printf 'some prior output\nesc to interrupt\n' >"$TMUX_STUB_DIR/pane-$name.txt"
out_w=$(mktemp)
"$nogg" session watch "$name" --once --format jsonl >"$out_w" 2>&1
grep -qF '"event": "working"' "$out_w" \
  && ok "watch --once: a working pane emits a working event" \
  || { echo "FAIL - watch --once: expected a working event"; cat "$out_w"; fail=1; }
grep -qF "\"session\": \"$name\"" "$out_w" \
  && ok "watch --once: the event names the session" \
  || { echo "FAIL - watch --once: session name missing"; cat "$out_w"; fail=1; }

rm -f "$TMUX_STUB_DIR/sess-$name"
"$nogg" session watch "$name" --once --format jsonl >"$out_w" 2>&1
grep -qF '"event": "ended"' "$out_w" \
  && ok "watch --once: a gone tmux session reports ended" \
  || { echo "FAIL - watch --once: expected ended"; cat "$out_w"; fail=1; }
rm -f "$out_w"
unset NOGGING_ROOT

if [[ $fail -ne 0 ]]; then
  echo "session-observability: FAILED" >&2
  exit 1
fi
echo "session-observability: all checks passed"
