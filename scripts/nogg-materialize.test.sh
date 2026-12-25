#!/usr/bin/env bash
# TASK-AGENT-010: the task-reference label is a contract.
#
# `scripts/nogg materialize <change>` MUST set both `openspec:change:<name>`
# and `openspec:task:<TASK-ID>` on every Bead it creates, and each
# `openspec:task:<TASK-ID>` MUST resolve to exactly one `- [ ]` / `- [x]` task
# line in that change's tasks.md. That label is what lets the Lead Agent brief a
# specialist with only the referenced task slice, so a regression here silently
# breaks delegation.
#
# Language-neutral: bash + coreutils only, no network, no Beads/Dolt server.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

fail=0
ok()  { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

# --- a scratch Nogging checkout with one change and a git repo -----------
root="$work/root"
mkdir -p "$root/.nogging/state" "$root/.nogging/locks" "$root/openspec/changes/demo"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
cat >"$root/openspec/changes/demo/tasks.md" <<'MD'
# Tasks

- [ ] TASK-DEMO-001 Do the first demo thing
- [ ] TASK-DEMO-002 Do the second demo thing
- [x] TASK-DEMO-003 Already-done demo thing
MD
printf '# Execution log\n' >"$root/openspec/changes/demo/execution-log.md"
git -C "$root" init -q
git -C "$root" config user.email test@example.com
git -C "$root" config user.name "Nogging Test"
git -C "$root" add -A
git -C "$root" commit -q -m "chore: scratch root [SPEC-000]"

# --- a `bd` stub: list -> fixture, create -> append to the create log (one line a call,
# a line feed written as \n) and print a new Bead ID, every call -> one JSON line in
# $BD_CALLS. BD_CREATE_FAIL_AT=<n> makes the n-th create of a log fail, BD_UPDATE_FAIL_AT=<n>
# the n-th `update` of $BD_CALLS.
mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ.get("BD_CALLS", os.devnull), "a") as log:
    log.write(json.dumps(args) + "\n")
command = args[0] if args else ""
if command == "list":
    sys.stdout.write(open(os.environ["BD_FIXTURE"]).read())
elif command == "show":
    print("[]")
elif command == "create":
    with open(os.environ["BD_CREATE_LOG"], "a") as log:
        log.write(" ".join(args).replace("\n", "\\n") + "\n")
    count = sum(1 for _ in open(os.environ["BD_CREATE_LOG"]))
    if os.environ.get("BD_CREATE_FAIL_AT") == str(count):
        sys.exit("stub bd create: forced failure")
    # Like bd 1.2.2: a child created with --parent gets a dotted ID.
    print(f"{args[args.index('--parent') + 1]}.{count}" if "--parent" in args else f"SPEC-new{count}")
elif command == "update":
    count = sum(1 for line in open(os.environ["BD_CALLS"]) if line.startswith('["update"'))
    if os.environ.get("BD_UPDATE_FAIL_AT") == str(count):
        sys.exit("stub bd update: forced failure")
elif command == "dep" and args[1:2] == ["add"]:
    pass
else:
    sys.exit(f"unexpected bd call: {args}")
STUB
chmod +x "$work/bin/bd"
export PATH="$work/bin:$PATH"

export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/beads.json"
export BD_CREATE_LOG="$work/create.log"
export BD_CALLS="$work/calls.jsonl"
: >"$BD_CREATE_LOG"

# Fixtures as `bd list` returns Beads a run created: beads_from_calls rebuilds them from the
# recorded calls (every field of the create, the parent, the edges), so a second run sees what
# the first one wrote; edit_rows changes the fixture file with Python over `rows`.
beads_from_calls() {   # beads_from_calls <calls.jsonl> -> fixture JSON on stdout
  python3 - "$1" <<'PY'
import json, sys
calls = [json.loads(line) for line in open(sys.argv[1])]
def flag(call, name):
    found = [a[len(name) + 1:] for a in call if a.startswith(name + "=")]
    return found[0] if found else call[call.index(name) + 1] if name in call else None
rows, number = {}, 0
for call in calls:
    if call[0] == "create":
        number += 1
        row = {"id": f"SPEC-new{number}", "status": "open", "title": flag(call, "--title"),
               "issue_type": flag(call, "--type"), "labels": flag(call, "--labels").split(","),
               "spec_id": flag(call, "--spec-id"), "description": flag(call, "--description"),
               "dependencies": [], "dependency_count": 0}
        for key, name in (("acceptance_criteria", "--acceptance"), ("design", "--design")):
            if flag(call, name): row[key] = flag(call, name)
        rows[row["id"]] = row
    elif call[0] == "update" and "--parent" in call:
        rows[call[1]]["parent"] = flag(call, "--parent")
    elif call[:2] == ["dep", "add"]:
        rows[call[2]]["dependencies"].append({"issue_id": call[2], "depends_on_id": call[3], "type": "blocks"})
        rows[call[2]]["dependency_count"] += 1
json.dump(list(rows.values()), sys.stdout)
PY
}
edit_rows() {   # edit_rows <fixture> <python statements over `rows`>
  python3 - "$1" "$2" <<'PY'
import json, sys
rows = json.load(open(sys.argv[1]))
exec(sys.argv[2])
json.dump(rows, open(sys.argv[1], "w"))
PY
}
writes() { grep -v '^\["list"' "$BD_CALLS" || true; }
# TASK-DEMO-003 is checked, so its Bead must already be closed or validate()
# rejects the run. The other two tasks are unmaterialized.
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed", "closed_at": "2026-09-01T10:00:00Z",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]}
]
JSON

"$nogg" materialize demo >"$out" 2>&1 \
  || { bad "materialize demo errored"; cat "$out"; }

# --- 1. one create call per unmaterialized task, after the change's epic -----
created=$(grep -c -- '--type task ' "$BD_CREATE_LOG" || true)
[[ "$created" == "2" ]] \
  && ok "materialize created one Bead per open task (2)" \
  || bad "expected 2 task create calls, got $created ($(cat "$BD_CREATE_LOG"))"
[[ "$(grep -c -- '--type epic ' "$BD_CREATE_LOG" || true)" == 1 && "$(head -n1 "$BD_CREATE_LOG")" == *"--type epic "* ]] \
  && ok "the change's one epic is created first" \
  || bad "expected one epic create before the tasks: $(cat "$BD_CREATE_LOG")"

grep -qF 'already materialized TASK-DEMO-003' "$out" \
  && ok "the checked task with a closed Bead is not re-created" \
  || bad "closed/checked task TASK-DEMO-003 was not skipped"

tasks_file="$root/openspec/changes/demo/tasks.md"

# --- 2. every created Bead carries both labels, and the task label resolves
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  # the labels argument is the token after `--labels`
  labels=$(printf '%s\n' "$line" | sed -n 's/.*--labels \([^ ]*\).*/\1/p')
  title=$(printf '%s\n' "$line" | sed -n 's/.*--title \(TASK-[A-Z0-9-]*\):.*/\1/p')

  case ",$labels," in
    *",openspec:change:demo,"*) ok "$title: openspec:change:demo set" ;;
    *) bad "$title: openspec:change:demo missing (labels: $labels)" ;;
  esac

  task=$(printf '%s\n' "$labels" | tr ',' '\n' | sed -n 's/^openspec:task://p')
  if [[ -z "$task" ]]; then
    bad "$title: no openspec:task:<TASK-ID> label (labels: $labels)"
    continue
  fi
  ok "$title: openspec:task:$task set"

  matches=$(grep -cE "^- \[[ x]\] ${task}( |\$)" "$tasks_file" || true)
  [[ "$matches" == "1" ]] \
    && ok "$title: openspec:task:$task resolves to exactly one task line" \
    || bad "$title: openspec:task:$task resolved to $matches task lines"

  [[ "$task" == "$title" ]] \
    && ok "$title: task label agrees with the created title" \
    || bad "$title: task label $task disagrees with title $title"
done < <(grep -- '--type task ' "$BD_CREATE_LOG")

# --- 3. validate() rejects a Bead whose task label resolves to nothing -----
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]},
  {"id": "SPEC-bad", "status": "open",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-404"]}
]
JSON
if "$nogg" validate >"$out" 2>&1; then
  bad "validate accepted an unresolvable openspec:task label"
else
  grep -qF 'maps missing task TASK-DEMO-404' "$out" \
    && ok "validate reports a Bead whose openspec:task label resolves to nothing" \
    || { bad "validate failed but not with the expected message"; cat "$out"; }
fi

# --- 4. a new task may not demand the full suite --------------------------
# `validate` and `materialize` on this scratch root (the pure field checks are
# lib/testing_tasks_test.py, which scripts/test runs itself). The rule lives outside the mapping audit, so `doctor` must stay
# green on the same plan, and a task that already has a Bead only gets a NOTE.
mkdir -p "$root/openspec/changes/strict" "$root/openspec/changes/lenient"
cat >"$root/openspec/changes/strict/tasks.md" <<'MD'
# Tasks

- [ ] TASK-STR-001 Demands everything
  Tests: small Scenario "A".
  Check: scripts/test. Branch docs/.
- [ ] TASK-STR-002 Names a suite
  Tests: small Scenario "B".
  Check: scripts/session-dispatch.test.sh. Branch docs/.
MD
cat >"$root/openspec/changes/lenient/tasks.md" <<'MD'
# Tasks

- [ ] TASK-LEN-001 Approved before the rule
  Check: scripts/test. Branch docs/.
- [ ] TASK-LEN-002 Documentation only
  Tests: none (documentation only).
MD
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]},
  {"id": "SPEC-len1", "status": "open",
   "labels": ["openspec:change:lenient", "openspec:task:TASK-LEN-001"]},
  {"id": "SPEC-len2", "status": "open",
   "labels": ["openspec:change:lenient", "openspec:task:TASK-LEN-002"]}
]
JSON
rc=0; "$nogg" validate >"$out" 2>&1 || rc=$?
[[ $rc -ne 0 ]] && ok "validate fails on a new task that demands the full suite" \
  || bad "validate accepted a new full-suite Check:"
grep -qF 'FAIL  task format: strict: TASK-STR-001' "$out" \
  && grep -qF '"scripts/test"' "$out" \
  && ok "the failure names the task and quotes the match" \
  || { bad "validate did not name TASK-STR-001 and quote the match"; cat "$out"; }
! grep -qF 'TASK-STR-002 has a Check' "$out" \
  && ok "a named suite is not refused" || bad "a named suite was refused"
grep -qF 'NOTE  task format: lenient: TASK-LEN-001 (already materialized)' "$out" \
  && ok "an approved task with a full-suite Check: gets a NOTE" \
  || { bad "no NOTE for the approved task"; cat "$out"; }
! grep -qF 'FAIL  task format: lenient' "$out" \
  && ok "an approved task is not a FAIL" || bad "an approved task failed validate"
! grep -qF 'TASK-LEN-002' "$out" \
  && ok "a documentation task (Tests: none) gets no NOTE" || bad "unexpected NOTE for TASK-LEN-002"
grep -qF 'NOTE  task format: lenient: TASK-LEN-001 carry no Tests: field' "$out" \
  && ok "a task without Tests: gets a NOTE naming it" || bad "no NOTE for the missing Tests: field"

rc=0; "$nogg" doctor >"$out" 2>&1 || rc=$?
! grep -qF 'FAIL  task format' "$out" \
  && ok "doctor never fails on the task format" || bad "doctor failed on the task format"
grep -qF 'NOTE  task format: strict: TASK-STR-001' "$out" \
  && ok "doctor shows the refusal as a NOTE" || bad "doctor did not show a NOTE for TASK-STR-001"

: >"$BD_CREATE_LOG"
rc=0; "$nogg" materialize strict >"$out" 2>&1 || rc=$?
[[ $rc -ne 0 ]] && grep -qF 'TASK-STR-001' "$out" \
  && ok "materialize refuses a change with a full-suite Check:" \
  || { bad "materialize did not refuse"; cat "$out"; }
[[ ! -s "$BD_CREATE_LOG" ]] \
  && ok "materialize created no Bead, not even for the named-suite task" \
  || bad "materialize created Beads before refusing: $(cat "$BD_CREATE_LOG")"
[[ ! -e "$root/.nogging/state/materialize-strict.json" ]] \
  && ok "materialize wrote no journal" || bad "materialize left a journal"

sed -i 's|Check: scripts/test\. Branch|Check: scripts/session-dispatch.test.sh. Branch|' "$root/openspec/changes/strict/tasks.md"
"$nogg" materialize strict >"$out" 2>&1 \
  && [[ "$(grep -c -- '--type task ' "$BD_CREATE_LOG")" == 2 ]] \
  && ok "materialize creates every Bead once the Check: names suites" \
  || { bad "materialize still refused after the fix"; cat "$out"; }

# --- 5. a wrapped task summary becomes the whole Bead title ----------------
# t3-remove-console `beads-sync`: the indented lines that continue the summary join with
# single spaces; tasks.md stays unchanged; a second run (the Bead exists) creates nothing.
mkdir -p "$root/openspec/changes/wrap"
cat >"$root/openspec/changes/wrap/tasks.md" <<'MD'
# Tasks

- [ ] TASK-WRP-001 [standard] [~40 loc] Add the
  greeting command to the CLI.
  Follow the `greeting` requirement.
  Tests: small (a). Check: scripts/session-dispatch.test.sh.
- [ ] TASK-WRP-002 [standard] One line only.
  Follow the `other` requirement.
  Tests: small (b). Check: scripts/session-dispatch.test.sh.
MD
before=$(cksum <"$root/openspec/changes/wrap/tasks.md")
echo '[]' >"$BD_FIXTURE"
: >"$BD_CREATE_LOG"
"$nogg" materialize wrap >"$out" 2>&1 || { bad "materialize wrap errored"; cat "$out"; }
grep -qF -- '--title TASK-WRP-001: [standard] [~40 loc] Add the greeting command to the CLI. --type' "$BD_CREATE_LOG" \
  && ok "a summary wrapped over two lines gives the joined Bead title" \
  || bad "wrapped title not joined: $(cat "$BD_CREATE_LOG")"
grep -qF -- '--title TASK-WRP-002: [standard] One line only. --type' "$BD_CREATE_LOG" \
  && ok "a one-line summary keeps its title" || bad "one-line title changed: $(cat "$BD_CREATE_LOG")"
[[ "$(cksum <"$root/openspec/changes/wrap/tasks.md")" == "$before" ]] \
  && ok "materialize leaves tasks.md unchanged" || bad "materialize changed tasks.md"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-wepic", "status": "open", "issue_type": "epic", "labels": ["openspec:change:wrap", "openspec:epic"]},
  {"id": "SPEC-w1", "status": "open", "title": "TASK-WRP-001: [standard] [~40 loc] Add the", "parent": "SPEC-wepic",
   "labels": ["openspec:change:wrap", "openspec:task:TASK-WRP-001"]},
  {"id": "SPEC-w2", "status": "open", "title": "TASK-WRP-002: [standard] One line only.", "parent": "SPEC-wepic",
   "labels": ["openspec:change:wrap", "openspec:task:TASK-WRP-002"]}
]
JSON
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
"$nogg" materialize wrap >"$out" 2>&1 || { bad "second materialize wrap errored"; cat "$out"; }
[[ ! -s "$BD_CREATE_LOG" ]] && ! grep -q '^\["create"' "$BD_CALLS" \
  && ok "a second run creates no second Bead for a task that has one" \
  || bad "second run created Beads: $(cat "$BD_CREATE_LOG")"
# The title is a field the plan owns (Decision 8): the stale one is brought to the joined text.
python3 - "$BD_CALLS" <<'PY' && ok "an existing Bead's stale title is updated to the joined text" || bad "stale title not updated: $(cat "$BD_CALLS")"
import json, sys
updates = {c[1]: c for c in map(json.loads, open(sys.argv[1])) if c[0] == "update"}
assert "--title=TASK-WRP-001: [standard] [~40 loc] Add the greeting command to the CLI." in updates["SPEC-w1"], updates
assert not any(a.startswith("--title") for a in updates["SPEC-w2"]), updates
PY

# --- 6. complete task Beads, the change epic and the plan's edges -----------
# beads-owned-status Decisions 6 and 7: the epic is created before its children; each child
# is created with every field and no --parent (bd would give it a dotted ID the commit hook
# refuses), then made the epic's child with `update --parent`; the plan's `Depends on:` becomes
# `blocks` edges after the creates; a second run makes no write; an unknown or
# unmaterialized dependency refuses before any create; the journal covers the epic.
full="$root/openspec/changes/full"
mkdir -p "$full/specs/cap-a" "$full/specs/cap-b"
cat >"$full/proposal.md" <<'MD'
# Complete demo Beads

## Why

Leads should start from the Bead.

## What Changes

- Everything.
MD
cat >"$full/design.md" <<'MD'
# Design

### Decision 1: The first decision

Text.
MD
printf '## ADDED Requirements\n' >"$full/specs/cap-a/spec.md"
printf '## ADDED Requirements\n' >"$full/specs/cap-b/spec.md"
cat >"$full/tasks.md" <<'MD'
# Tasks

- [ ] TASK-FUL-001 [standard] [~100 loc] The first behaviour works.
  Follow the `cap-a` requirement "A" and design Decision 1.
  Tests: small (a case).
  Check: scripts/session-dispatch.test.sh.

- [ ] TASK-FUL-002 [complex] [security] [~200 loc] The second behaviour works.
  Tests: medium (b case). Check: scripts/session-dispatch.test.sh.
  Depends on: TASK-FUL-001, TASK-DEMO-003.
MD
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]}
]
JSON
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
"$nogg" materialize full >"$out" 2>&1 || { bad "materialize full errored"; cat "$out"; }
python3 - "$BD_CALLS" <<'PY' && ok "epic first, complete children, then the blocks edges" || bad "materialize full calls wrong: $(cat "$BD_CALLS")"
import json, sys
calls = [json.loads(line) for line in open(sys.argv[1])]
writes = [c for c in calls if c[0] != "list"]
def flag(call, name):
    if name in call: return call[call.index(name) + 1]
    found = [a[len(name) + 1:] for a in call if a.startswith(name + "=")]
    return found[0] if found else None
epic, one, one_parent, two, two_parent = writes[:5]
assert flag(epic, "--type") == "epic", epic
assert flag(epic, "--title") == "full: Complete demo Beads", epic
assert flag(epic, "--labels") == "openspec:change:full,openspec:epic", epic
assert flag(epic, "--spec-id") == "openspec/changes/full", epic
assert flag(epic, "--description") == "Leads should start from the Bead.", epic
assert flag(epic, "--design") == "openspec/changes/full/design.md", epic
assert "--parent" not in epic, epic
for child, task in ((one, "TASK-FUL-001"), (two, "TASK-FUL-002")):
    assert flag(child, "--type") == "task", child
    assert "--parent" not in child and "--no-inherit-labels" not in child, child
    assert flag(child, "--spec-id") == "openspec/changes/full#" + task, child
    assert flag(child, "--description").startswith("openspec/changes/full/tasks.md\n\n- [ ] " + task), child
    assert "--silent" in child, child
assert flag(one, "--labels") == "openspec:change:full,openspec:task:TASK-FUL-001,tier:standard", one
assert flag(two, "--labels") == "openspec:change:full,openspec:task:TASK-FUL-002,tier:complex,security", two
assert flag(one, "--acceptance") == ("The first behaviour works.\n\nTests: small (a case).\n"
                                     "Check: scripts/session-dispatch.test.sh."), one
assert flag(one, "--design") == ("openspec/changes/full/design.md\nDecision 1: The first decision\n"
                                 "openspec/changes/full/specs/cap-a/spec.md"), one
assert flag(two, "--design") == "openspec/changes/full/design.md", two
assert one_parent == ["update", "SPEC-new2", "--parent", "SPEC-new1"], one_parent
assert two_parent == ["update", "SPEC-new3", "--parent", "SPEC-new1"], two_parent
assert writes[5:] == [["dep", "add", "SPEC-new3", "SPEC-new2", "--type", "blocks"],
                      ["dep", "add", "SPEC-new3", "SPEC-d03", "--type", "blocks"]], writes[5:]
PY
# Every created ID passes the Bead token rule of the commit-msg hook.
python3 - "$BD_CALLS" "$here/hooks/commit-msg" <<'PY' && ok "every created Bead ID passes the commit-msg token rule" || bad "a created ID fails the token rule"
import json, re, sys
rule = re.search(r"bead_token='([^']+)'", open(sys.argv[2]).read()).group(1)
ids = {a for c in map(json.loads, open(sys.argv[1])) if c[0] in ("update", "dep") for a in c[1:] if a.startswith("SPEC-")}
assert ids == {"SPEC-new1", "SPEC-new2", "SPEC-new3", "SPEC-d03"}, ids
for bead in ids:
    assert re.search(rule, f"feat: x [{bead}]"), bead
PY
[[ ! -e "$root/.nogging/state/materialize-full.json" ]] \
  && ok "the journal is deleted on clean completion" || bad "materialize full left its journal"

# A second run over the same Beads (with their edges) makes no write at all.
beads_from_calls "$BD_CALLS" >"$BD_FIXTURE"
edit_rows "$BD_FIXTURE" 'rows.append({"id": "SPEC-d03", "status": "closed", "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]})'
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
"$nogg" materialize full >"$out" 2>&1 || { bad "second materialize full errored"; cat "$out"; }
[[ "$(grep -vc '^\["list"' "$BD_CALLS" || true)" == 0 ]] \
  && ok "a second run creates nothing and adds no edge" \
  || bad "the second run wrote: $(cat "$BD_CALLS")"

# An open Bead that lacks a plan edge gets it on a re-run; a closed one is left alone.
python3 - "$BD_FIXTURE" <<'PY'
import json, sys
rows = json.load(open(sys.argv[1]))
for row in rows:
    if row["id"] == "SPEC-new3": row["dependencies"] = []; row["dependency_count"] = 0
json.dump(rows, open(sys.argv[1], "w"))
PY
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
"$nogg" materialize full >"$out" 2>&1 || { bad "edge re-run errored"; cat "$out"; }
[[ "$(grep -v '^\["list"' "$BD_CALLS")" == '["dep", "add", "SPEC-new3", "SPEC-new2", "--type", "blocks"]'$'\n''["dep", "add", "SPEC-new3", "SPEC-d03", "--type", "blocks"]' \
   && ! -s "$BD_CREATE_LOG" ]] \
  && ok "a re-run adds only the missing edges of an open Bead" || bad "edge re-run wrote: $(cat "$BD_CALLS")"
python3 - "$BD_FIXTURE" <<'PY'
import json, sys
rows = json.load(open(sys.argv[1]))
for row in rows:
    if row["id"] == "SPEC-new3": row["status"] = "closed"
json.dump(rows, open(sys.argv[1], "w"))
PY
: >"$BD_CALLS"
"$nogg" materialize full >"$out" 2>&1 || { bad "closed re-run errored"; cat "$out"; }
[[ "$(grep -vc '^\["list"' "$BD_CALLS" || true)" == 0 ]] \
  && ok "a closed Bead gets no edge" || bad "a closed Bead was changed: $(cat "$BD_CALLS")"

# The doctor reports the change ready while its epic is open.
python3 - "$BD_FIXTURE" <<'PY'
import json, sys
rows = json.load(open(sys.argv[1]))
for row in rows:
    if "openspec:epic" not in row["labels"]: row["status"] = "closed"
json.dump(rows, open(sys.argv[1], "w"))
PY
rc=0; "$nogg" doctor >"$out" 2>&1 || rc=$?
grep -qF 'change ready to archive: full' "$out" \
  && ok "doctor reports the change ready while its epic is open" \
  || { bad "doctor did not report full ready"; grep -i 'archive\|epic' "$out"; }

# A crash after the epic: the journal names it, and the resumed run reuses it.
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]}
]
JSON
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
rc=0; BD_CREATE_FAIL_AT=2 "$nogg" materialize full >"$out" 2>&1 || rc=$?
journal="$root/.nogging/state/materialize-full.json"
[[ $rc -ne 0 ]] && python3 -c '
import json, sys
j = json.load(open(sys.argv[1]))
assert j["epic_planned"] is True and j["epic_created"] == "SPEC-new1", j
assert j["tasks_planned"] == ["TASK-FUL-001", "TASK-FUL-002"] and j["tasks_created"] == [], j
' "$journal" && ok "the journal records the epic created before the crash" \
  || { bad "journal after a crash: rc=$rc $(cat "$journal" 2>/dev/null)"; cat "$out"; }
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]},
  {"id": "SPEC-new1", "status": "open", "issue_type": "epic",
   "labels": ["openspec:change:full", "openspec:epic"]}
]
JSON
: >"$BD_CALLS"   # the create log keeps its two lines, so new IDs do not repeat SPEC-new1
"$nogg" materialize full >"$out" 2>&1 || { bad "resumed materialize full errored"; cat "$out"; }
[[ "$(grep -c '^\["create"' "$BD_CALLS")" == 2 ]] && ! grep -qF -- '"epic"' "$BD_CALLS" \
  && [[ "$(grep -c '^\["update", "SPEC-new[34]", "--parent", "SPEC-new1"\]' "$BD_CALLS")" == 2 ]] \
  && [[ ! -e "$journal" ]] \
  && ok "the resumed run creates no second epic and parents both tasks to the first" \
  || bad "resumed run: $(cat "$BD_CALLS")"

# A crash between a task's create and its parent update: the resumed run creates no second
# Bead for it and makes the one it has the epic's child.
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]}
]
JSON
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
rc=0; BD_UPDATE_FAIL_AT=1 "$nogg" materialize full >"$out" 2>&1 || rc=$?
[[ $rc -ne 0 && "$(grep -c '^\["create"' "$BD_CALLS")" == 2 ]] && python3 -c '
import json, sys
assert json.load(open(sys.argv[1]))["tasks_created"] == []
' "$journal" && ok "a failed parent update leaves the task uncounted in the journal" \
  || { bad "interrupted parent update: rc=$rc"; cat "$BD_CALLS"; }
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d03", "status": "closed",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-003"]},
  {"id": "SPEC-new1", "status": "open", "issue_type": "epic",
   "labels": ["openspec:change:full", "openspec:epic"]},
  {"id": "SPEC-new2", "status": "open",
   "labels": ["openspec:change:full", "openspec:task:TASK-FUL-001", "tier:standard"], "dependencies": []}
]
JSON
: >"$BD_CALLS"
"$nogg" materialize full >"$out" 2>&1 || { bad "materialize after an interrupted update errored"; cat "$out"; }
[[ "$(grep -c -- '--title TASK-FUL-001' "$BD_CREATE_LOG")" == 1 ]] \
  && python3 -c '
import json, sys
calls = [c for c in map(json.loads, open(sys.argv[1])) if c[0] == "update" and c[1] == "SPEC-new2"]
assert len(calls) == 1 and calls[0][calls[0].index("--parent") + 1] == "SPEC-new1", calls
' "$BD_CALLS" \
  && [[ "$(grep -c '^\["create"' "$BD_CALLS")" == 1 ]] && [[ ! -e "$journal" ]] \
  && ok "the resumed run gives the one Bead its parent and creates only the missing task" \
  || { bad "resume after an interrupted update: $(cat "$BD_CALLS")"; cat "$out"; }

# An existing second epic, or an epic with a task label, refuses the change by name.
for extra in '{"id": "SPEC-twin", "status": "open", "labels": ["openspec:change:full", "openspec:epic"]}' \
             '{"id": "SPEC-twin", "status": "open", "labels": ["openspec:change:full", "openspec:epic", "openspec:task:TASK-FUL-001"]}'; do
  python3 - "$BD_FIXTURE" "$extra" <<'PY'
import json, sys
rows = [r for r in json.load(open(sys.argv[1])) if r["id"] != "SPEC-twin"]
json.dump(rows + [json.loads(sys.argv[2])], open(sys.argv[1], "w"))
PY
  : >"$BD_CREATE_LOG"; : >"$BD_CALLS"
  rc=0; "$nogg" materialize full >"$out" 2>&1 || rc=$?
  [[ $rc -ne 0 ]] && grep -qF 'SPEC-twin' "$out" && [[ "$(grep -vc '^\["list"' "$BD_CALLS" || true)" == 0 ]] \
    && ok "a mapping defect of the epic refuses the change, names SPEC-twin, writes nothing" \
    || { bad "epic defect not refused: rc=$rc"; cat "$out"; }
done

# An unmaterialized and a missing-Bead dependency refuse before any create (an unknown
# TASK ID is validate-change.test.sh's case).
mkdir -p "$root/openspec/changes/needs"
for deps in TASK-LEN-002 SPEC-ghost; do
  cat >"$root/openspec/changes/needs/tasks.md" <<MD
# Tasks

- [ ] TASK-NED-001 [standard] [~100 loc] Needs another task.
  Tests: small (a). Check: scripts/session-dispatch.test.sh.
  Depends on: $deps.
MD
  echo '[]' >"$BD_FIXTURE"
  : >"$BD_CREATE_LOG"; : >"$BD_CALLS"
  rc=0; "$nogg" materialize needs >"$out" 2>&1 || rc=$?
  [[ $rc -ne 0 ]] && grep -qF "$deps" "$out" && grep -qF 'no Bead was created' "$out" \
    && [[ ! -s "$BD_CREATE_LOG" && ! -e "$root/.nogging/state/materialize-needs.json" ]] \
    && ok "a dependency on $deps refuses, names it and creates nothing" \
    || { bad "dependency on $deps: rc=$rc $(cat "$BD_CREATE_LOG")"; cat "$out"; }
done
rm -rf "$root/openspec/changes/needs" "$full"

# --- 7. a changed plan is reconciled into the open Beads ---------------------------------
# beads-owned-status Decision 8: the Beads of a first run are rebuilt as `bd list` returns them
# (every field the create call gave, the parent, the edges); a changed task updates the
# plan-owned fields of its open Bead in one `update`, never notes, status or assignee; a closed
# Bead, a hand-wired edge and a removed task's open Bead are left as they are and reported;
# a change materialized before epics existed gets its epic and re-parents only its open Beads;
# a run that finds nothing to change writes nothing.
rec="$root/openspec/changes/rec"
mkdir -p "$rec"
cat >"$rec/tasks.md" <<'MD'
# Tasks

- [ ] TASK-REC-001 [standard] [~100 loc] The first behaviour works.
  Tests: small (a case).
  Check: scripts/session-dispatch.test.sh.

- [ ] TASK-REC-002 [standard] [~100 loc] The second behaviour works.
  Tests: small (b case). Check: scripts/session-dispatch.test.sh.
  Depends on: TASK-REC-001.

- [ ] TASK-REC-003 [routine] [~50 loc] The third behaviour works.
  Tests: small (c case). Check: scripts/session-dispatch.test.sh.
MD
printf '# Rec\n\n## Why\n\nA plan changes.\n' >"$rec/proposal.md"
echo '[]' >"$BD_FIXTURE"
: >"$BD_CREATE_LOG"; : >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "materialize rec errored"; cat "$out"; }
beads_from_calls "$BD_CALLS" >"$BD_FIXTURE"
# SPEC-new1 is the epic; people have worked on SPEC-new2 and SPEC-new4 is done.
edit_rows "$BD_FIXTURE" '
for row in rows:
    if row["id"] == "SPEC-new2":
        row.update(status="in_progress", assignee="Some Lead", notes="progress: keep me", priority=0)
    if row["id"] == "SPEC-new4":
        row.update(status="closed", closed_at="2026-12-01T00:00:00Z")
'
: >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "no-op materialize rec errored"; cat "$out"; }
[[ -z "$(writes)" ]] && grep -qF 'already materialized TASK-REC-001' "$out" \
  && ok "a plan the Beads already agree with makes no tracker write" \
  || { bad "no-op run wrote: $(writes)"; cat "$out"; }

# A changed task text updates the open Bead's description and acceptance and nothing else;
# the closed Bead of a changed task is not touched.
sed -i 's|Tests: small (a case).|Tests: small (a changed case).|; s|Tests: small (c case).|Tests: small (a changed c case).|' "$rec/tasks.md"
: >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "reconcile run errored"; cat "$out"; }
python3 - "$BD_CALLS" <<'PY' && ok "one update gives the open Bead the new description and acceptance, and no other field" || bad "reconcile calls wrong: $(cat "$BD_CALLS")"
import json, sys
writes = [c for c in map(json.loads, open(sys.argv[1])) if c[0] != "list"]
assert [c[:2] for c in writes] == [["update", "SPEC-new2"]], writes
call = writes[0]
names = sorted(a.split("=", 1)[0] for a in call[2:])
assert names == ["--acceptance", "--description"], call
assert any(a.startswith("--description=openspec/changes/rec/tasks.md\n\n- [ ] TASK-REC-001") and "a changed case" in a for a in call), call
assert any(a.startswith("--acceptance=") and "a changed case" in a for a in call), call
PY
grep -qxF 'TASK-REC-001: SPEC-new2 updated: description, acceptance' "$out" \
  && ok "one output line names the Bead and its updated fields" \
  || { bad "no update line"; cat "$out"; }
! grep -qF 'SPEC-new4' "$BD_CALLS" && ! grep -qF 'SPEC-new4 updated' "$out" \
  && ok "the closed Bead of a changed task is not touched" || bad "the closed Bead was updated"

# Once updated, the Bead agrees with the plan: the next run writes nothing.
edit_rows "$BD_FIXTURE" '
for row in rows:
    if row["id"] == "SPEC-new2":
        row["description"] = row["description"].replace("(a case)", "(a changed case)")
        row["acceptance_criteria"] = row["acceptance_criteria"].replace("(a case)", "(a changed case)")
'
: >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "run after reconcile errored"; cat "$out"; }
[[ -z "$(writes)" ]] && ok "the run after a reconcile writes nothing" || bad "wrote again: $(writes)"

# A changed tier or security tag moves only those labels; every other label stays.
edit_rows "$BD_FIXTURE" '
for row in rows:
    if row["id"] == "SPEC-new3":
        row["labels"] = [l for l in row["labels"] if l != "tier:standard"] + ["tier:complex", "team:blue"]
'
: >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "label run errored"; cat "$out"; }
[[ "$(writes)" == '["update", "SPEC-new3", "--add-label", "tier:standard", "--remove-label", "tier:complex"]' ]] \
  && grep -qxF 'TASK-REC-002: SPEC-new3 updated: labels' "$out" \
  && ok "a stale tier label is swapped and a hand-added label stays" \
  || { bad "label reconcile: $(writes)"; cat "$out"; }
edit_rows "$BD_FIXTURE" '
for row in rows:
    if row["id"] == "SPEC-new3": row["labels"] = [l for l in row["labels"] if l not in ("tier:complex", "team:blue")] + ["tier:standard"]
'

# A hand-wired edge stays and is reported; a removed task's open Bead is an orphan.
edit_rows "$BD_FIXTURE" '
for row in rows:
    if row["id"] == "SPEC-new2":
        row["dependencies"].append({"issue_id": "SPEC-new2", "depends_on_id": "SPEC-hand", "type": "blocks"})
        row["dependency_count"] += 1
rows.append({"id": "SPEC-hand", "status": "open", "labels": []})
rows.append({"id": "SPEC-gone", "status": "open", "title": "TASK-REC-009: removed", "notes": "n",
             "labels": ["openspec:change:rec", "openspec:task:TASK-REC-009"]})
'
: >"$BD_CALLS"
rc=0; "$nogg" materialize rec >"$out" 2>&1 || rc=$?
[[ $rc -eq 0 && -z "$(writes)" ]] \
  && grep -F 'SPEC-new2' "$out" | grep -F 'SPEC-hand' | grep -qiF 'kept' \
  && ok "a hand-wired edge stays and is reported" || { bad "hand-wired edge: rc=$rc $(writes)"; cat "$out"; }
grep -F 'SPEC-gone' "$out" | grep -F 'TASK-REC-009' | grep -qi 'orphan' \
  && ok "a removed task's open Bead is reported as an orphan and left alone" \
  || { bad "no orphan report"; cat "$out"; }
rc=0; "$nogg" validate >"$out" 2>&1 || rc=$?
grep -qF 'SPEC-gone maps missing task TASK-REC-009' "$out" \
  && ok "validate still reports the orphan as a defect" || bad "validate lost the orphan defect"

# A change materialized before epics existed: no epic, no parent; its open Beads become the
# epic's children and the closed one stays.
edit_rows "$BD_FIXTURE" '
rows[:] = [r for r in rows if r["id"] not in ("SPEC-hand", "SPEC-gone", "SPEC-new1")]
for row in rows: row.pop("parent", None)
'
: >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "older-change run errored"; cat "$out"; }
python3 - "$BD_CALLS" "$BD_CREATE_LOG" <<'PY' && ok "an older change gets its epic and only its open Beads are re-parented" || { bad "older change: $(cat "$BD_CALLS")"; cat "$out"; }
import json, sys
writes = [c for c in map(json.loads, open(sys.argv[1])) if c[0] != "list"]
assert sum(1 for c in writes if c[0] == "create") == 1 and writes[0][0] == "create" and "epic" in writes[0], writes
epic = f"SPEC-new{sum(1 for _ in open(sys.argv[2]))}"
parents = {c[1]: c[c.index("--parent") + 1] for c in writes if c[0] == "update" and "--parent" in c}
assert parents == {"SPEC-new2": epic, "SPEC-new3": epic}, parents
assert not any(len(c) > 1 and c[1] == "SPEC-new4" for c in writes), writes
assert not any(c[0] == "dep" for c in writes), writes
PY
grep -qF 'TASK-REC-001: SPEC-new2 updated: parent' "$out" \
  && ok "the parent is named among the updated fields" || { bad "no parent line"; cat "$out"; }

# No open Bead, no epic: a change whose Beads are all closed gets neither.
edit_rows "$BD_FIXTURE" '
for row in rows: row["status"] = "closed"
'
: >"$BD_CALLS"
"$nogg" materialize rec >"$out" 2>&1 || { bad "all-closed run errored"; cat "$out"; }
[[ -z "$(writes)" ]] && ok "a change whose Beads are all closed gets no epic and no update" || bad "all-closed run wrote: $(writes)"
rm -rf "$rec" "$root/.nogging/state/materialize-rec.json"

unset NOGGING_ROOT BD_FIXTURE BD_CREATE_LOG BD_CALLS

if [[ $fail -ne 0 ]]; then echo "materialize label-contract checks failed" >&2; exit 1; fi
echo "all materialize label-contract checks passed"
