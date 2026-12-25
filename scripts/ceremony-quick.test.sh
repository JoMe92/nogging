#!/usr/bin/env bash
# `nogg quick` and the fast lane (TASK-CER-002, change adaptive-ceremony): a
# fast-lane Bead is created without an OpenSpec change, or refused; validate,
# materialize and sync leave it alone; `task-done` finishes it with nothing to
# tick; `worktree implement` allocates its `<type>/fast-<bead-id>` branch only
# while the switch is on. Offline: a throwaway repository with a bare origin
# and a stub `bd` on PATH that serves fixture Beads and records its argv.
# (`task-done` through the sandbox broker is in task-done-broker.test.sh, the
# branch rule in hooks/branch-name.test.sh, the kickoff text in
# lib/ceremony_test.py and session-kickoff-delivery.test.sh.)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
# shellcheck source=scripts/lib/test-fixture-config.sh
source "$here/lib/test-fixture-config.sh"
nogg="$here/nogg"
repo_root="$(dirname "$here")"
work=$(mktemp -d)
trap 'git -C "$work/repo" worktree prune 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir -p "$work/codex-home"
export CODEX_HOME="$work/codex-home"

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}
has() { grep -qF -- "$2" <<<"$1"; }
lacks() { ! grep -qF -- "$2" <<<"$1"; }
is() { [[ "$1" == "$2" ]]; }

# The stub: `list` and `show <id>` serve fixture files, `create` prints a fixed
# Bead ID, and every writing call is recorded, one line per call with its
# arguments separated by a unit separator (a newline inside one is shown as \n).
bd_log="$work/bd.log"
mkdir -p "$work/bin"
cat > "$work/bin/bd" <<STUB
#!/usr/bin/env bash
if [[ \${1:-} == list ]]; then cat "$work/beads.json"; exit 0; fi
if [[ \${1:-} == show ]]; then
  if [[ -f "$work/show-\$2.json" ]]; then cat "$work/show-\$2.json"; else echo "[]"; fi
  exit 0
fi
( IFS=\$'\\x1f'; line="\$*"; printf '%s\\n' "\${line//\$'\\n'/\\\\n}" ) >> "$bd_log"
[[ \${1:-} == create ]] && echo "SPEC-fast1"
exit 0
STUB
chmod +x "$work/bin/bd"
export PATH="$work/bin:$PATH"
echo "[]" > "$work/beads.json"

repo="$work/repo"
mkdir -p "$repo/.nogging/state" "$repo/.nogging/locks" "$repo/openspec/changes/demo"
write_config() { # <ceremony JSON or empty for no block>
  copy_host_config "$repo_root/.nogging/config.json" "$repo/.nogging/config.json"
  python3 - "$repo/.nogging/config.json" "$1" <<'PY'
import json, pathlib, sys
path = pathlib.Path(sys.argv[1])
config = json.loads(path.read_text())
config.update(beads_command="bd", multi_machine=False)
config.pop("ceremony", None)
if sys.argv[2]:
    config["ceremony"] = json.loads(sys.argv[2])
path.write_text(json.dumps(config, indent=2) + "\n")
PY
}
write_config ""
# `validate` checks the session helpers of the repository it runs in.
mkdir -p "$repo/scripts"
cp "$here/session-launch" "$here/session-log-writer" "$here/openspec-sandbox" "$repo/scripts/"
printf '%s\n' '# Tasks' '' '- [ ] TASK-DEMO-001 Do the demo thing' > "$repo/openspec/changes/demo/tasks.md"
printf '%s\n' '.nogging/' > "$repo/.gitignore"
git -C "$repo" init -q
git -C "$repo" config user.name Fixture
git -C "$repo" config user.email fixture
git -C "$repo" add -A
git -C "$repo" commit -q -m "chore: seed [SPEC-seed]"
git -C "$repo" branch -M develop
git init -q --bare "$work/origin.git"
git -C "$repo" remote add origin "$work/origin.git"
git -C "$repo" push -q -u origin develop
git -C "$repo" checkout -q -b work

run() { NOGGING_ROOT="$repo" "$nogg" "$@" 2>&1; }
creates() { { grep '^create' "$bd_log" 2>/dev/null || true; } | wc -l | tr -d ' '; }
tasks_sum() { cksum < "$repo/openspec/changes/demo/tasks.md"; }
quick3() { run quick "$@" --accept "The counter shows 10 on page 10" \
  --accept "A test reproduces the bug" --accept "No other page changes"; }

# --- No configuration changes nothing --------------------------------------------
rc=0; out=$(run quick "Fix typo" --accept a --accept b --accept c) || rc=$?
check "no ceremony block: quick refuses" is "$rc" 1
check "no ceremony block: the refusal names ceremony.mode as always-full" has "$out" "ceremony.mode is always-full"
check "no ceremony block: no Bead is created" is "$(creates)" 0
rc=0; out=$(quick3 "Off-by-one in the page counter" --kind bug --files 1) || rc=$?
check "always-full refuses even a task the rules call fast" is "$rc" 1
check "always-full never calls bd" test ! -e "$bd_log"

# --- A fast-lane Bead is created --------------------------------------------------
write_config '{"mode": "adaptive"}'
rc=0; id=$(NOGGING_ROOT="$repo" "$nogg" quick "Off-by-one in  the page counter" --kind bug --files 1 \
  --accept "The counter shows 10 on page 10" --accept "A test reproduces the bug" \
  --accept "No other page changes" 2>"$work/quick.err") || rc=$?
check "adaptive: quick succeeds for a one-file bug" is "$rc" 0
check "quick prints the Bead ID alone on stdout" is "$id" "SPEC-fast1"
check "quick names the next step on stderr" has "$(cat "$work/quick.err")" "worktree implement SPEC-fast1 <type>/fast-spec-fast1"
want=$'create\x1f--title\x1fOff-by-one in the page counter\x1f--type\x1fbug\x1f--labels\x1fceremony:fast\x1f--acceptance\x1f- The counter shows 10 on page 10\\n- A test reproduces the bug\\n- No other page changes\x1f--notes\x1ftriage: fast (mode adaptive; rules: fast): rule 3 (fast): kind is bug, 1 file\x1f--silent'
check "one Bead: label ceremony:fast, three criteria, the triage note" is "$(cat "$bd_log")" "$want"
check "the Bead carries no openspec: label" lacks "$(cat "$bd_log")" "openspec:"
rm -f "$bd_log"

# --- Too few (or too many) criteria are refused -----------------------------------
rc=0; out=$(run quick "Off-by-one in the page counter" --kind bug --files 1 --accept a --accept b) || rc=$?
check "two criteria are refused" is "$rc" 1
check "the refusal names the count" has "$out" "2 acceptance criteria given"
check "the refusal names the range 3 to 5" has "$out" "3 to 5"
rc=0; out=$(run quick "Off-by-one in the page counter" --kind bug --files 1 \
  --accept a --accept b --accept c --accept d --accept e --accept f) || rc=$?
check "six criteria are refused" has "$out" "6 acceptance criteria given"
rc=0; out=$(run quick "Off-by-one in the page counter" --kind bug --files 1) || rc=$?
check "no criteria are refused" has "$out" "0 acceptance criteria given"
rc=0; out=$(run quick "Off-by-one in the page counter" --kind bug --files 1 --accept a --accept " " --accept c) || rc=$?
check "an empty criterion is refused" has "$out" "criterion is empty"
check "a refused criteria count creates no Bead" test ! -e "$bd_log"

# --- A lane other than fast is refused --------------------------------------------
rc=0; out=$(quick3 "Tidy the help text") || rc=$?
check "a lite-lane task is refused" is "$rc" 1
check "the refusal names the lite lane" has "$out" "the lite lane, not the fast lane"
check "the refusal names the rule that decided" has "$out" "no kind stated; no file estimate stated"
check "the refusal points to a planning session" has "$out" "start a planning session (/plan) and write a lite spec"
rc=0; out=$(quick3 "Rotate the API token on expiry" --kind bug --files 1) || rc=$?
check "a full-lane task is refused naming the full lane" has "$out" "the full lane, not the fast lane"
check "the full-lane refusal points to a planning session" has "$out" "start a planning session (/plan) and write a full spec"
check "a refused lane creates no Bead" test ! -e "$bd_log"
rc=0; out=$(quick3 "Tidy the help text" --kind chore) || rc=$?
check "an unknown kind is a usage error" is "$rc" 2

write_config '{"mode": "always-fast"}'
rc=0; out=$(quick3 "Tidy the help text") || rc=$?
check "always-fast: every description is a fast-lane Bead" is "$rc" 0
check "always-fast: the note keeps the rules' lane" has "$(cat "$bd_log")" "triage: fast (mode always-fast; rules: lite)"
rm -f "$bd_log"

# --- Validation, materialize and sync ignore the fast-lane Bead -------------------
write_config '{"mode": "adaptive"}'
fast_closed='{"id": "SPEC-fast1", "title": "Off-by-one in the page counter", "status": "closed",
  "closed_at": "2026-09-02T10:00:00Z", "notes": "commits abc1234; fixed",
  "acceptance_criteria": "- The counter shows 10 on page 10\n- A test reproduces the bug\n- No other page changes",
  "labels": ["ceremony:fast"]}'
mapped_open='{"id": "SPEC-demo1", "title": "TASK-DEMO-001: Do the demo thing", "status": "open",
  "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}'
echo "[$mapped_open]" > "$work/beads.json"
base_rc=0; base=$(run validate) || base_rc=$?
echo "[$mapped_open, $fast_closed]" > "$work/beads.json"
before=$(tasks_sum)
rc=0; out=$(run validate) || rc=$?
check "validate reports the same with the fast-lane Bead" is "$rc:$out" "$base_rc:$base"
check "validate names no defect for the fast-lane Bead" lacks "$out" "SPEC-fast1"
rc=0; out=$(run sync --now) || rc=$?
check "sync --now succeeds with the fast-lane Bead" is "$rc" 0
check "sync names no defect for the fast-lane Bead" lacks "$out" "SPEC-fast1"
check "sync leaves tasks.md unchanged" is "$(tasks_sum)" "$before"
check "sync writes no execution log" test ! -e "$repo/openspec/changes/demo/execution-log.md"
check "sync leaves the tree clean" is "$(git -C "$repo" status --porcelain)" ""
echo "[$fast_closed]" > "$work/beads.json"
rc=0; out=$(run materialize demo) || rc=$?
check "materialize runs beside the fast-lane Bead" is "$rc" 0
check "materialize creates only the change's own task" is "$(grep -c $'\x1f--type\x1ftask\x1f' "$bd_log")" 1
check "materialize creates the change's epic beside it" is "$(grep -c $'\x1f--type\x1fepic\x1f' "$bd_log")" 1
check "materialize maps the task, not the fast-lane Bead" has "$(cat "$bd_log")" "openspec:change:demo,openspec:task:TASK-DEMO-001"
rm -f "$bd_log"

# --- task-done finishes a fast-lane Bead -------------------------------------------
echo "[$fast_closed]" > "$work/show-SPEC-fast1.json"
rc=0; out=$(run task-done SPEC-fast1) || rc=$?
check "task-done exits zero for a closed fast-lane Bead" is "$rc" 0
check "task-done states that there is no task to tick" has "$out" "SPEC-fast1 is a fast-lane Bead (ceremony:fast); there is no task to tick"
check "task-done ticks nothing" is "$(tasks_sum)" "$before"
echo "[${fast_closed/\"closed\"/\"in_progress\"}]" > "$work/show-SPEC-open1.json"
sed -i 's/SPEC-fast1/SPEC-open1/' "$work/show-SPEC-open1.json"
rc=0; out=$(run task-done SPEC-open1) || rc=$?
check "task-done still refuses a fast-lane Bead that is not closed" is "$rc" 1
check "the refusal names the status" has "$out" "SPEC-open1 is not closed"
echo '[{"id": "SPEC-plain1", "status": "closed", "labels": ["discovery"]}]' > "$work/show-SPEC-plain1.json"
rc=0; out=$(run task-done SPEC-plain1) || rc=$?
check "task-done accepts a closed discovery-only standalone Bead" is "$rc" 0
check "standalone completion has no task to tick" has "$out" "SPEC-plain1 has no task to tick"
check "standalone completion ticks nothing" is "$(tasks_sum)" "$before"
echo '[{"id": "SPEC-half1", "status": "closed", "labels": ["ceremony:fast", "openspec:change:demo"]}]' > "$work/show-SPEC-half1.json"
rc=0; out=$(run task-done SPEC-half1) || rc=$?
check "a fast-lane label never repairs a broken openspec: pair" is "$rc" 1
check "the broken pair gets a mapping refusal" has "$out" "incomplete OpenSpec labels"
write_config ""
rc=0; out=$(run task-done SPEC-fast1) || rc=$?
check "always-full: task-done refuses the Bead as before" is "$rc" 1
check "always-full: the refusal is today's" has "$out" "task-done: SPEC-fast1 carries no openspec:task: label"

# --- A fast-lane branch needs the switch, in `worktree implement` -----------------
fast_claimed='{"id": "SPEC-fast1", "title": "Off-by-one in the page counter", "status": "in_progress", "labels": ["ceremony:fast"]}'
plain_claimed='{"id": "SPEC-plain1", "title": "Plain", "status": "in_progress", "labels": []}'
echo "[$fast_claimed, $plain_claimed]" > "$work/beads.json"
tree="$work/fast-tree"
rc=0; out=$(run worktree implement SPEC-fast1 fix/fast-spec-fast1 --path "$tree") || rc=$?
check "always-full: the fast-lane branch is refused" is "$rc" 1
check "always-full: the refusal names the mode" has "$out" "ceremony.mode is always-full"
check "always-full: no worktree is allocated" test ! -e "$tree"
write_config '{"mode": "adaptive"}'
rc=0; out=$(run worktree implement SPEC-fast1 fix/demo --path "$tree") || rc=$?
check "adaptive: another branch is refused for a fast-lane Bead" is "$rc" 1
check "adaptive: the refusal names the fast-lane branch" has "$out" "its branch is <type>/fast-spec-fast1"
check "adaptive: the refused branch allocates nothing" test ! -e "$tree"
rc=0; out=$(run worktree implement SPEC-fast1 fix/fast-spec-fast1 --path "$tree") || rc=$?
check "adaptive: the fast-lane branch is allocated" is "$rc" 0
check "adaptive: the worktree is on <type>/fast-<bead-id>" is "$(git -C "$tree" branch --show-current 2>/dev/null)" "fix/fast-spec-fast1"
rc=0; out=$(run worktree implement SPEC-plain1 fix/demo --path "$work/plain-tree") || rc=$?
check "adaptive: a Bead without the label keeps its free branch" is "$rc" 0

if [[ $fail -ne 0 ]]; then echo "ceremony-quick: FAILED"; exit 1; fi
echo "ceremony-quick: ok"
