#!/usr/bin/env bash
# `nogg bead handoff` and the late-commit flag of `nogg bead checks` (TASK-AWC-005), in a
# temporary repository with a stub `bd` that keeps the Bead's notes in a file, a stateful tmux
# stub and inert agent binaries. Offline: no real tracker, backend or model.
#
# Covered:
#   - the holding Lead, proven by process ancestry, appends one prose `handoff:` note through
#     `bd update --append-notes` as a single argument, never a shell;
#   - another Bead's Lead, a specialist and an unproven session name are refused, nothing written;
#   - the operator writes one outside any session;
#   - "The next brief carries the hand-off": after a Pi Lead hands off and stops, a Codex Lead
#     launches on the Bead and the brief shows the hand-off and its next step;
#   - "A late commit is flagged": a commit with the Bead's token on the earlier holder's branch
#     after the hand-off, and not one before it.
# The pure note and the late-commit filter are scripts/lib/bead_handoff_test.py.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out="$work/out"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin"

# bd: `show <id> --json` returns the fixture in $HO_FIXTURE for its id; `update <id>
# --append-notes <text>` appends <text> as one new line to its notes; `dep list` and `list`
# answer empty. Every call's argv is logged to $HO_BD_LOG as one JSON array.
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
argv = [a for a in sys.argv[1:] if a not in ("--readonly", "--sandbox")]
with open(os.environ["HO_BD_LOG"], "a") as log:
    log.write(json.dumps(argv) + "\n")
path = os.environ["HO_FIXTURE"]
issue = json.load(open(path))
if argv[:1] == ["show"]:
    if argv[1] != issue["id"]:
        print("Error: no issue found", file=sys.stderr); sys.exit(1)
    print(json.dumps([issue]))
elif argv[:2] == ["dep", "list"] or argv[:1] == ["list"]:
    print("[]")
elif argv[:1] == ["update"] and argv[1] == issue["id"] and argv[2:3] == ["--append-notes"] and len(argv) == 4:
    issue["notes"] = (issue.get("notes") or "") + "\n" + argv[3]
    json.dump(issue, open(path, "w"))
else:
    print("stub bd: unexpected call", file=sys.stderr); sys.exit(9)
STUB
chmod +x "$work/bin/bd"

# tmux: stateful over $TMUX_STUB_DIR, as in scripts/session.test.sh.
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-L" ]] && shift 2
[[ "${1:-}" == "-N" ]] && shift
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?TMUX_STUB_DIR unset}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
arg_after() { local flag="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$flag" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session) touch "$d/sess-$(arg_after -s "$@")" ;;
  has-session) [[ -f "$d/sess-$(arg_after -t "$@")" ]] ;;
  list-sessions) for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  send-keys|kill-session) rm -f "$d/sess-$(arg_after -t "$@")" ;;
  kill-server) rm -f "$d"/sess-* ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/tmux"
export PATH="$work/bin:$PATH"

fail=0
check() { if grep -qF -- "$2" "$out"; then echo "ok   - $1"; else echo "FAIL - $1 (missing: $2)"; cat "$out"; fail=1; fi; }
refute() { if grep -qF -- "$2" "$out"; then echo "FAIL - $1 (present: $2)"; cat "$out"; fail=1; else echo "ok   - $1"; fi; }
git_fixture() { GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.invalid \
  GIT_COMMITTER_NAME=Fixture GIT_COMMITTER_EMAIL=fixture@example.invalid git "$@"; }
notes() { python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("notes") or "")' "$HO_FIXTURE"; }
updates() { grep -c '^\["update"' "$HO_BD_LOG" || true; }

# --- the repository: develop, a change with one task, the earlier holder's worktree -------
root="$work/main"
mkdir -p "$root/.nogging/state/sessions" "$root/.nogging/state/worktrees" "$root/scripts" \
  "$root/openspec/changes/demo"
cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" \
  "$repo_root/scripts/openspec-sandbox" "$root/scripts/"
cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$root/.nogging/"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg.pop("session_launch_profile", None)
cfg.pop("session_launch_prompt", None)
cfg["multi_machine"] = False
cfg["session_backend"] = "tmux"  # This fixture stubs tmux, not the host's configured backend.
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
cat >"$root/openspec/changes/demo/tasks.md" <<'EOF'
## 1. Demo

- [ ] TASK-DEM-001 [standard] [~100 loc] The parser reads a page.
  Tests: small: "The page is read".
  Check: new scripts/demo.test.sh. Branch chore/demo-parser.
EOF
printf '.nogging/\nscripts/\n' >"$root/.gitignore"
git_fixture init -q -b develop "$root"
git_fixture -C "$root" add .gitignore openspec
git_fixture -C "$root" commit -qm "chore: start"
old="$work/old"; new="$work/new"
git_fixture -C "$root" worktree add -q -b chore/old "$old" develop
git_fixture -C "$old" commit -q --allow-empty -m "feat(parser): first steps [SPEC-ho]"
printf '{"bead_id":"SPEC-ho","branch":"chore/old","kind":"implementation","path":"%s","state":"allocated"}\n' \
  "$old" >"$root/.nogging/state/worktrees/implementation--spec-ho.json"

export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/tmux" HO_BD_LOG="$work/bd.log" HO_FIXTURE="$work/issue.json"
mkdir -p "$TMUX_STUB_DIR"; : >"$HO_BD_LOG"
unset NOGG_SESSION_NAME
python3 - "$HO_FIXTURE" <<'PY'
import json, sys
json.dump({"id": "SPEC-ho", "title": "TASK-DEM-001: The parser reads a page.", "status": "in_progress",
           "created_at": "2026-12-12T00:00:00Z", "started_at": "2026-12-12T00:10:00Z",
           "labels": ["openspec:change:demo", "openspec:task:TASK-DEM-001"],
           "notes": "progress: the parser reads headers"}, open(sys.argv[1], "w"))
PY
# A record this shell's process proves: session_pid is this shell, with its start time.
start=$(python3 -c 'import sys;print(open(f"/proc/{sys.argv[1]}/stat").read().rsplit(")",1)[1].split()[19])' $$)
session_record() {   # <name> <role> <bead> <agent> <state>
  python3 - "$root/.nogging/state/sessions/$1.json" "$1" "$2" "$3" "$4" "$5" "$$" "$start" "$old" <<'PY'
import json, sys
path, name, role, bead, agent, state, pid, start, workdir = sys.argv[1:]
json.dump({"name": name, "role": role, "bead_id": bead, "agent": agent, "state": state, "host": "delivery",
           "backend": "tmux", "backend_ref": {"name": name, "socket": "nogging"}, "profile": "trusted",
           "working_dir": workdir, "session_pid": int(pid), "session_pid_start": start,
           "started_at": "2026-12-12T00:10:00+00:00"}, open(path, "w"))
PY
}
retire() { python3 - "$root/.nogging/state/sessions/$1.json" <<'PY'
import json, sys
record = json.load(open(sys.argv[1])); record["state"] = "stopped"
json.dump(record, open(sys.argv[1], "w"))
PY
}

# ===========================================================================
# Scenario: the holding Lead writes the hand-off; other callers are refused
# ===========================================================================
pi=sf-lead-spec-ho-20261212t001000-aa11
session_record other-lead lead SPEC-zz pi running
NOGG_SESSION_NAME=other-lead "$nogg" bead handoff SPEC-ho --next "x" >"$out" 2>&1 \
  && { echo "FAIL - refused: another Bead's Lead should be refused"; fail=1; } \
  || echo "ok   - refused: another Bead's Lead cannot write this Bead's hand-off"
check "refused: the message says who may write it" "does not hold Bead SPEC-ho"
retire other-lead
session_record spec-child specialist:backend-engineer SPEC-ho pi running
NOGG_SESSION_NAME=spec-child "$nogg" bead handoff SPEC-ho >"$out" 2>&1 \
  && { echo "FAIL - refused: a specialist should be refused"; fail=1; } \
  || echo "ok   - refused: a specialist for the Bead is not its holder"
retire spec-child
NOGG_SESSION_NAME=sf-not-running "$nogg" bead handoff SPEC-ho >"$out" 2>&1 \
  && { echo "FAIL - refused: an unproven session name should be refused"; fail=1; } \
  || echo "ok   - refused: a session name that ancestry does not prove is refused"
"$nogg" bead handoff SPEC-ho --next '{"step": "parser"}' >"$out" 2>&1 \
  && { echo "FAIL - refused: serialized --next should be refused"; fail=1; } \
  || echo "ok   - refused: a serialized --next is refused"
[[ "$(updates)" -eq 0 ]] && echo "ok   - refused: no refusal wrote a note" \
  || { echo "FAIL - refused: a note was written"; cat "$HO_BD_LOG"; fail=1; }

session_record "$pi" lead SPEC-ho pi running
NOGG_SESSION_NAME="$pi" "$nogg" bead handoff SPEC-ho --next "finish the parser; then run nogg test commit" \
  >"$out" 2>&1 || { echo "FAIL - holder: the hand-off errored"; cat "$out"; fail=1; }
python3 - "$HO_BD_LOG" "$out" <<'PY' && echo "ok   - holder: the note reached bd as one argument" \
  || { echo "FAIL - holder: bd argv"; cat "$HO_BD_LOG"; fail=1; }
import json, sys
calls = [json.loads(line) for line in open(sys.argv[1]) if line.startswith('["update"')]
assert len(calls) == 1 and calls[0][:3] == ["update", "SPEC-ho", "--append-notes"] and len(calls[0]) == 4
assert calls[0][3] == open(sys.argv[2]).read().rstrip("\n")
PY
notes >"$out"
check "holder: the note is headed handoff: and names its writer" "handoff: SPEC-ho at "
check "holder: the owner line names the session, runtime and host" \
  "owner: session $pi, runtime pi on host delivery; written by session $pi"
check "holder: the Git reference names the branch and that it is not pushed" "git reference: branch chore/old, head "
check "holder: the open criteria come from the checks" "open criteria: nogg test changed missing"
check "holder: no passing run is evidence" "evidence: no passing nogg test run is recorded for SPEC-ho"
check "holder: the next step is the one given, a semicolon and all" \
  "next step: finish the parser; then run nogg test commit"
refute "holder: the note is no serialized data" '{"'

# ===========================================================================
# Scenario: the next brief carries the hand-off (a Pi record, then a Codex launch)
# ===========================================================================
retire "$pi"
git_fixture -C "$root" worktree add -q -b chore/new "$new" develop
printf '{"bead_id":"SPEC-ho","branch":"chore/new","kind":"implementation","path":"%s","state":"allocated"}\n' \
  "$new" >"$root/.nogging/state/worktrees/implementation--spec-ho.json"
"$nogg" session launch --role lead --agent codex --bead SPEC-ho --cwd "$new" >"$out" 2>&1 \
  || { echo "FAIL - next brief: the Codex Lead should launch once the Pi Lead stopped"; cat "$out"; fail=1; }
check "next brief: a stopped holder lets the Codex Lead launch" "launched sf-lead-spec-ho-"
"$nogg" bead context SPEC-ho --section progress >"$out" 2>&1 || { echo "FAIL - next brief: context errored"; fail=1; }
check "next brief: the brief shows the newest hand-off" "handoff: SPEC-ho at "
check "next brief: with the Pi owner line" "owner: session $pi, runtime pi"
"$nogg" bead context SPEC-ho --section next-step >"$out" 2>&1 || true
check "next brief: the next step is the hand-off's" "finish the parser; then run nogg test commit"
check "next brief: and says where it comes from" "the newest hand-off"

# ===========================================================================
# Scenario: a late commit from the earlier holder is flagged by nogg bead checks
# ===========================================================================
"$nogg" bead checks SPEC-ho >"$out" 2>&1 || { echo "FAIL - late: checks errored"; cat "$out"; fail=1; }
check "late: nothing is late before the earlier holder commits again" "Late commits: no commit carrying [SPEC-ho] outside chore/new"
late_at=$(date -u -d '+1 min' +%Y-%m-%dT%H:%M:%SZ)
GIT_COMMITTER_DATE="$late_at" GIT_AUTHOR_DATE="$late_at" \
  git_fixture -C "$old" commit -q --allow-empty -m "fix(parser): one more thing [SPEC-ho]"
late=$(git -C "$old" rev-parse HEAD)
git_fixture -C "$new" commit -q --allow-empty -m "feat(parser): continue [SPEC-ho]"
"$nogg" bead checks SPEC-ho >"$out" 2>&1 || { echo "FAIL - late: checks errored"; cat "$out"; fail=1; }
check "late: the earlier holder's commit after the hand-off is flagged" \
  "late commit from an earlier holder: ${late:0:12} on chore/old"
check "late: one late commit is counted" "Late commits: 1 late commit(s) from an earlier holder"
refute "late: the holder's own commit is not flagged" "on chore/new"
first=$(git -C "$old" rev-parse HEAD~1)
refute "late: a commit before the hand-off is not flagged" "${first:0:12}"
"$nogg" bead checks SPEC-ho --json >"$out" 2>&1 || true
python3 - "$out" "$late" <<'PY' && echo "ok   - late: --json carries the same block" \
  || { echo "FAIL - late: --json"; cat "$out"; fail=1; }
import json, sys
view = json.load(open(sys.argv[1]))
assert len(view["late_commits"]["flagged"]) == 1 and sys.argv[2][:12] in view["late_commits"]["flagged"][0]
PY

# ===========================================================================
# Scenario: the operator writes a hand-off outside any session
# ===========================================================================
before="$(updates)"
"$nogg" bead handoff SPEC-ho >"$out" 2>&1 || { echo "FAIL - operator: the hand-off errored"; cat "$out"; fail=1; }
check "operator: the operator is the writer" "by the operator"
check "operator: the newest Lead record is the owner" "owner: session sf-lead-spec-ho-"
check "operator: without --next the next step is derived from the checks" "next step: run nogg test changed on the current state"
[[ "$(updates)" -eq $((before + 1)) ]] && echo "ok   - operator: one note was appended" \
  || { echo "FAIL - operator: expected one more bd update"; fail=1; }

if [[ $fail -ne 0 ]]; then echo "bead handoff checks failed" >&2; exit 1; fi
echo "all bead handoff checks passed"
