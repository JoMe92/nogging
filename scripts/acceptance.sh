#!/usr/bin/env bash
# Nogging end-to-end acceptance harness — the [M] (mechanical) subset of
# docs/acceptance.md, in the same order, printing each step tag as it runs.
#
#   scripts/acceptance.sh              full run — needs a real bd + dolt backend
#   scripts/acceptance.sh --mechanical no backend: stubs bd and dolt, asserts the
#                                     deterministic spine (readiness gap, one
#                                     materialize-create per task, a closed
#                                     Bead that changes no plan file, twice)
#
# It creates a throwaway git repo, installs Nogging from this checkout
# (node bin/cli.js init), opens a planning session in a linked planning worktree
# as a named terminal owner, drops in the canned example change
# (scripts/fixtures/acceptance/), commits it as the planning writer, validates,
# materializes, ends the planning session and integrates the planning branch,
# then on a change branch simulates the closure of the first task's Bead, runs
# task-done and sync twice and checks that no plan file changed and no commit was
# made (task status lives in Beads), writes the archive record from a second planning
# checkout (once, then a no-op), runs doctor/audit, and tears the repo down.
#
# Covered [M] runbook steps: 1 2 3 5 7 8 9 11 12 13 13a 13b 15 16.
# The [A] steps (4 real-npx install, 6 authoring, 10 delegation, 14 discovery
# review, 17 report, 18 sign-off) are the human remainder recorded in the report.
set -euo pipefail
# shellcheck source=scripts/lib/test-env.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# The run plans as a plain terminal: an inherited T3 thread id would make the
# thread, not the terminal owner, the planning lock's owner.
unset -v T3CODE_THREAD_ID

mechanical=0
case "${1:-}" in
  --mechanical) mechanical=1 ;;
  "") ;;
  *) echo "acceptance: unknown argument: $1" >&2; exit 2 ;;
esac

if ! command -v node >/dev/null 2>&1; then
  echo "acceptance: node is required to run the installer" >&2
  exit 1
fi

work=$(mktemp -d)
target="$work/target"
mkdir -p "$target"
trap 'rm -rf "$work"' EXIT

fail=0
step() { echo; echo "--- $1"; }
note() { echo "    $*"; }
die()  { echo "FAIL - $*" >&2; fail=1; }

mode_label=$([[ $mechanical -eq 1 ]] && echo mechanical || echo full)
echo "Nogging acceptance harness — $mode_label mode"
echo "checkout: $root"
echo "throwaway target: $target"

# --- --mechanical: stub bd and dolt on PATH, no backend, no network ---------
BD_FIXTURE="$work/beads.json"
BD_CREATE_LOG="$work/create.log"
if [[ $mechanical -eq 1 ]]; then
  mkdir -p "$work/bin"
  printf '[]\n' >"$BD_FIXTURE"
  : >"$BD_CREATE_LOG"
  export BD_FIXTURE BD_CREATE_LOG
  # Same contract as scripts/nogg.test.sh: `list` prints $BD_FIXTURE,
  # `show <id>` prints the $BD_FIXTURE records with that id, `create` appends its argv
  # to $BD_CREATE_LOG (a line feed as \n) and prints a new Bead ID, `dep add` and `update <id> --parent` are accepted.
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in
  list)   cat "$BD_FIXTURE" ;;
  show)   python3 -c 'import json, sys; print(json.dumps([i for i in json.load(open(sys.argv[1])) if i.get("id") == sys.argv[2]]))' "$BD_FIXTURE" "${2:-}" ;;
  create) line="$*"; printf '%s\n' "${line//$'\n'/\\n}" >>"${BD_CREATE_LOG:-/dev/null}"
          echo "SPEC-acc$(grep -c '^create ' "${BD_CREATE_LOG:-/dev/null}" || true)" ;;
  dep)    [[ "${2:-}" == add ]] || { echo "unexpected bd call: $*" >&2; exit 1; } ;;
  update) [[ "${3:-}" == --parent ]] || { echo "unexpected bd call: $*" >&2; exit 1; } ;;
  version|--version) echo "bd stub (acceptance --mechanical)" ;;
  *) echo "unexpected bd call: $*" >&2; exit 1 ;;
esac
STUB
  cat >"$work/bin/dolt" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
  chmod +x "$work/bin/bd" "$work/bin/dolt"
  export PATH="$work/bin:$PATH"
fi

# ===========================================================================
# 1 [M] — create a throwaway target repository
# ===========================================================================
step "[M] step 1: create a throwaway target repository"
git -C "$target" init -q
git -C "$target" config user.email acceptance@example.invalid
git -C "$target" config user.name "Nogging Acceptance"
[[ -d "$target/.git" ]] || die "step 1: git repo not created"
note "initialised empty repo at $target"

# ===========================================================================
# 2 [M] — install Nogging from the local checkout
# ===========================================================================
step "[M] step 2: install Nogging from the local checkout"
install_args=(init --no-systemd)
[[ $mechanical -eq 1 ]] && install_args+=(--no-beads)
install_out="$work/install.out"
if ( cd "$target" && node "$root/bin/cli.js" "${install_args[@]}" ) >"$install_out" 2>&1; then
  note "node bin/cli.js ${install_args[*]} exited 0"
else
  die "step 2: installer exited non-zero"
  cat "$install_out"
fi
sf="$target/scripts/nogg"
[[ -x "$sf" ]]                              || die "step 2: scripts/nogg not installed executable"
[[ -f "$target/.nogging/config.json" ]]  || die "step 2: .nogging/config.json missing"
# The boundary hooks are installed into .git/hooks only when core.hooksPath is
# not diverted. A full run's `bd init` points core.hooksPath at .beads/hooks
# (the known Beads collision), and the installer then warns instead of writing
# inert hooks — assert that warning fired rather than the file.
hooks_path=$(git -C "$target" config --get core.hooksPath || true)
if [[ -z "$hooks_path" || "$(cd "$target" && cd "$hooks_path" 2>/dev/null && pwd)" == "$target/.git/hooks" ]]; then
  [[ -f "$target/.git/hooks/commit-msg" ]] || die "step 2: boundary hooks not installed into .git/hooks"
else
  grep -q 'core.hooksPath is set to' "$install_out" \
    || die "step 2: core.hooksPath is diverted ($hooks_path) but the installer did not warn"
  note "core.hooksPath diverted to $hooks_path; installer warned (boundary hooks not auto-bound)"
fi

# ===========================================================================
# 3 [M] — assert the readiness verdict
# ===========================================================================
step "[M] step 3: assert the readiness verdict"
verdict=$(grep -E 'Nogging is (ready|installed but not ready)' "$install_out" | tail -1 || true)
note "verdict: ${verdict:-<none>}"
if [[ -z "$verdict" ]]; then
  die "step 3: installer printed no readiness verdict"
elif [[ $mechanical -eq 1 ]]; then
  # No backend: the verdict must not claim ready, and the uninitialized tracker
  # must be the ONLY gap named.
  case "$verdict" in
    *"Nogging is ready"*) die "step 3: verdict claims ready with no backend" ;;
  esac
  gap=${verdict#*"installed but not ready: "}
  expected='uninitialized tracker (run `bd init`)'
  [[ "$gap" == "$expected" ]] \
    || die "step 3: expected the tracker as the only gap ('$expected'), got '$gap'"
else
  case "$verdict" in
    *"Nogging is ready"*) : ;;
    *) die "step 3: full run did not reach 'Nogging is ready'" ;;
  esac
fi

# ===========================================================================
# 5 [M] — open a planning session   (step 4 [A]: real npx install)
# ===========================================================================
step "[M] step 5: open a planning session"
# Outside a Nogging session and a T3 thread the planner names itself the
# terminal owner and plans in a linked worktree; the main checkout is refused.
# Commit the install first (bookkeeping, so the boundary hooks are bypassed for
# this one commit): a linked worktree needs a commit to branch from.
git -C "$target" -c core.hooksPath=/dev/null add -A
git -C "$target" -c core.hooksPath=/dev/null commit -q -m "chore: install Nogging"
if ( cd "$target" && "$sf" plan-begin --owner acceptance ) >"$work/plan-begin-main.out" 2>&1; then
  die "step 5: plan-begin in the main checkout was not refused"
else
  grep -q "refused in the main checkout" "$work/plan-begin-main.out" \
    || die "step 5: the main-checkout refusal does not name the main checkout"
fi
plan="$work/plan"
plan_branch="plan/acceptance/example"
git -C "$target" worktree add -q -b "$plan_branch" "$plan"
psf="$plan/scripts/nogg"
if ( cd "$plan" && "$psf" plan-begin --owner acceptance ) >"$work/plan-begin.out" 2>&1; then
  grep -q "planning session lock acquired" "$work/plan-begin.out" \
    || die "step 5: plan-begin did not report the lock acquired"
  grep -q '"owner_kind": "terminal"' "$target/.nogging/locks/planning.lock" \
    || die "step 5: the planning lock does not name its terminal owner"
else
  die "step 5: plan-begin exited non-zero"
  cat "$work/plan-begin.out"
fi

# ===========================================================================
# 7 [M] — drop in the canned example change  (step 6 [A]: authoring)
# ===========================================================================
step "[M] step 7: drop in the canned example change"
mkdir -p "$plan/openspec/changes"
cp -R "$root/scripts/fixtures/acceptance" "$plan/openspec/changes/acceptance-example"
for f in proposal.md design.md tasks.md specs/acceptance-example/spec.md; do
  [[ -f "$plan/openspec/changes/acceptance-example/$f" ]] || die "step 7: fixture missing $f"
done
# Commit the fixture as the planning writer, through the boundary hooks: the
# terminal owner's commit from the checkout its lock opened is admitted.
git -C "$plan" add -- openspec/changes/acceptance-example
if NOGGING_WRITER=planning git -C "$plan" commit -q -m "docs(openspec): add the acceptance example change" \
    >"$work/plan-commit.out" 2>&1; then
  note "fixture at openspec/changes/acceptance-example/, committed as the planning writer"
else
  die "step 7: the planning writer's commit was refused"
  cat "$work/plan-commit.out"
fi

# ===========================================================================
# 8 [M] — validate the change
# ===========================================================================
step "[M] step 8: validate the change"
if ( cd "$plan" && "$psf" validate ) >"$work/validate.out" 2>&1; then
  grep -q '^FAIL' "$work/validate.out" && { die "step 8: validate reported FAIL lines"; cat "$work/validate.out"; } || true
else
  die "step 8: validate exited non-zero"
  cat "$work/validate.out"
fi

# ===========================================================================
# 9 [M] — materialize the example's Beads
# ===========================================================================
step "[M] step 9: materialize the example's Beads"
if ( cd "$plan" && "$psf" materialize acceptance-example ) >"$work/materialize.out" 2>&1; then
  note "$(grep -c 'materialized ' "$work/materialize.out" || true) task(s) materialized"
else
  die "step 9: materialize exited non-zero"
  cat "$work/materialize.out"
fi
if [[ $mechanical -eq 1 ]]; then
  # The change's epic first, then exactly one `bd create` per task in the example's
  # tasks.md, and the right ones — the fixture has TASK-ACCEPTX-001 and TASK-ACCEPTX-002.
  creates=$(grep -c -- '--type task ' "$BD_CREATE_LOG" || true)
  [[ "$creates" == "2" ]] || die "step 9: expected 2 materialize-create calls, got $creates"
  [[ "$(head -n1 "$BD_CREATE_LOG")" == *"--type epic "* ]] || die "step 9: the change epic was not created first"
  grep -q 'openspec:task:TASK-ACCEPTX-001' "$BD_CREATE_LOG" || die "step 9: no create for TASK-ACCEPTX-001"
  grep -q 'openspec:task:TASK-ACCEPTX-002' "$BD_CREATE_LOG" || die "step 9: no create for TASK-ACCEPTX-002"
fi

# ===========================================================================
# 11 [M] — close the planning session
# ===========================================================================
# The mechanical sync refuses to mirror while a planning session is open
# (sync-safety / W5) or while HEAD is on a protected branch. The runbook
# therefore ends the planning session and moves onto a change branch before the
# execution / sync round-trip — matching the operating model, where execution
# and the timer-driven sync run only after `plan-end`.
step "[M] step 11: close the planning session"
if ( cd "$plan" && "$psf" plan-end ) >"$work/plan-end.out" 2>&1; then
  grep -q "planning session lock released" "$work/plan-end.out" \
    || die "step 11: plan-end did not report the lock released"
else
  die "step 11: plan-end exited non-zero"
  cat "$work/plan-end.out"
fi
# Integrate the planning branch and retire its worktree (plan-end comes first).
git -C "$target" merge -q --ff-only "$plan_branch" || die "step 11: the planning branch does not fast-forward"
git -C "$target" worktree remove "$plan" || die "step 11: the planning worktree could not be retired"
git -C "$target" branch -q -d "$plan_branch" || die "step 11: the integrated planning branch could not be deleted"

# ===========================================================================
# 12 [M] — simulate the closure: closing a Bead changes no plan file  (step 10 [A])
# ===========================================================================
step "[M] step 12: simulate the closure; closing a Bead changes no plan file"
# Execution work happens on a change branch, per the operating model.
git -C "$target" checkout -q -b change/acceptance-example
closed_at="2026-01-01T00:00:00Z"
example="openspec/changes/acceptance-example"
if [[ $mechanical -eq 1 ]]; then
  cat >"$BD_FIXTURE" <<JSON
[
  {"id": "SPEC-ax1", "status": "closed",
   "closed_at": "$closed_at", "updated_at": "$closed_at",
   "notes": "acceptance stub: TASK-ACCEPTX-001 echo-note helper done",
   "labels": ["openspec:change:acceptance-example", "openspec:task:TASK-ACCEPTX-001"]}
]
JSON
  first=SPEC-ax1
else
  first=$(cd "$target" && bd list --json --limit 0 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s||"[]");const a=j.issues||j;const m=a.find(i=>(i.labels||[]).includes("openspec:task:TASK-ACCEPTX-001"));process.stdout.write(m?(m.id||""):"")})')
  [[ -n "$first" ]] || die "step 12: could not find the Bead for TASK-ACCEPTX-001"
  ( cd "$target" && bd update "$first" --claim >/dev/null 2>&1 && bd close "$first" >/dev/null 2>&1 ) \
    || die "step 12: could not close $first"
fi
head_before=$(git -C "$target" rev-parse HEAD)
# The Lead's completion check passes and writes nothing ...
if ( cd "$target" && "$sf" task-done "$first" ) >"$work/task-done.out" 2>&1; then
  grep -q 'status lives in Beads; nothing to tick' "$work/task-done.out" \
    || die "step 12: task-done did not report that status lives in Beads"
else
  die "step 12: task-done exited non-zero"
  cat "$work/task-done.out"
fi
# ... and so does the mechanical sync.
if ( cd "$target" && "$sf" sync ) >"$work/sync1.out" 2>&1; then
  note "$(cat "$work/sync1.out")"
  grep -q 'sync: no changes' "$work/sync1.out" || die "step 12: sync reported a change"
else
  die "step 12: first sync exited non-zero"
  cat "$work/sync1.out"
fi
# Scope the checks to the example change: a real bd backend churns its own
# .beads/*.jsonl export, which is not what "no plan file changed" is about.
[[ -z "$(git -C "$target" status --porcelain -- "$example")" ]] \
  || die "step 12: closing a Bead changed the example change's files"
[[ -z "$(git -C "$target" diff --cached --name-only -- openspec)" ]] || die "step 12: something was staged under openspec/"
[[ "$(git -C "$target" rev-parse HEAD)" == "$head_before" ]] || die "step 12: closing a Bead made a commit"
[[ "$(grep -c '^- \[x\] ' "$target/$example/tasks.md" || true)" == "0" ]] || die "step 12: a task row was ticked"
[[ ! -f "$target/$example/execution-log.md" ]] || die "step 12: an execution log was written"

# ===========================================================================
# 13 [M] — the second run changes nothing either
# ===========================================================================
step "[M] step 13: a second sync changes no plan file either"
if ( cd "$target" && "$sf" sync ) >"$work/sync2.out" 2>&1; then
  grep -q 'sync: no changes' "$work/sync2.out" || die "step 13: second sync was not a no-op"
  [[ -z "$(git -C "$target" status --porcelain -- "$example")" ]] \
    || die "step 13: second sync modified the example change files"
  [[ "$(git -C "$target" rev-parse HEAD)" == "$head_before" ]] || die "step 13: second sync made a commit"
else
  die "step 13: second sync exited non-zero"
  cat "$work/sync2.out"
fi

# ===========================================================================
# 13a [M] — the archive record is written once, by the planning lock's owner
# ===========================================================================
step "[M] step 13a: the archive record is written from Beads by the planning lock's owner"
# Without the planning lock the command refuses and writes nothing.
if ( cd "$target" && "$sf" archive-record acceptance-example ) >"$work/record-refused.out" 2>&1; then
  die "step 13a: archive-record ran without the planning lock"
else
  grep -q 'archive-record: refused' "$work/record-refused.out" \
    || die "step 13a: the refusal does not say archive-record refused"
  [[ -z "$(git -C "$target" status --porcelain -- "$example")" ]] \
    || die "step 13a: a refused archive-record changed the example change"
fi
# Close the second task's Bead, then open a planning checkout for the record.
if [[ $mechanical -eq 1 ]]; then
  cat >"$BD_FIXTURE" <<JSON
[
  {"id": "SPEC-acc1", "status": "open", "issue_type": "epic",
   "labels": ["openspec:change:acceptance-example", "openspec:epic"]},
  {"id": "SPEC-ax1", "status": "closed",
   "closed_at": "$closed_at", "updated_at": "$closed_at",
   "notes": "acceptance stub: TASK-ACCEPTX-001 echo-note helper done",
   "labels": ["openspec:change:acceptance-example", "openspec:task:TASK-ACCEPTX-001"]},
  {"id": "SPEC-ax2", "status": "closed",
   "closed_at": "$closed_at", "updated_at": "$closed_at",
   "notes": "acceptance stub: TASK-ACCEPTX-002 done",
   "labels": ["openspec:change:acceptance-example", "openspec:task:TASK-ACCEPTX-002"]}
]
JSON
else
  second=$(cd "$target" && bd list --json --limit 0 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s||"[]");const a=j.issues||j;const m=a.find(i=>(i.labels||[]).includes("openspec:task:TASK-ACCEPTX-002"));process.stdout.write(m?(m.id||""):"")})')
  [[ -n "$second" ]] || die "step 13a: could not find the Bead for TASK-ACCEPTX-002"
  ( cd "$target" && bd update "$second" --claim >/dev/null 2>&1 && bd close "$second" >/dev/null 2>&1 ) \
    || die "step 13a: could not close $second"
fi
plan2="$work/plan2"
git -C "$target" worktree add -q -b plan/acceptance/archive "$plan2"
psf2="$plan2/scripts/nogg"
( cd "$plan2" && "$psf2" plan-begin --owner acceptance ) >"$work/plan-begin2.out" 2>&1 \
  || { die "step 13a: plan-begin for the record exited non-zero"; cat "$work/plan-begin2.out"; }
head2=$(git -C "$plan2" rev-parse HEAD)
if ( cd "$plan2" && "$psf2" archive-record acceptance-example ) >"$work/record1.out" 2>&1; then
  grep -q 'archive-record: wrote the record of acceptance-example' "$work/record1.out" \
    || die "step 13a: archive-record did not report the record written"
  grep -q 'openspec archive acceptance-example' "$work/record1.out" \
    || die "step 13a: archive-record did not print the next steps"
else
  die "step 13a: archive-record exited non-zero"
  cat "$work/record1.out"
fi
record_dir="$plan2/$example"
[[ "$(grep -c '^- \[x\] ' "$record_dir/tasks.md" || true)" == "2" && "$(grep -c '^- \[ \] ' "$record_dir/tasks.md" || true)" == "0" ]] \
  || die "step 13a: not every example task row is ticked"
[[ "$(grep -c '^<!-- nogg:' "$record_dir/execution-log.md" || true)" == "2" ]] \
  || die "step 13a: the execution log does not hold one entry per Bead"
[[ -z "$(git -C "$plan2" diff --cached --name-only)" ]] || die "step 13a: archive-record staged something"
[[ "$(git -C "$plan2" rev-parse HEAD)" == "$head2" ]] || die "step 13a: archive-record made a commit"

# ===========================================================================
# 13b [M] — a second archive record changes nothing
# ===========================================================================
step "[M] step 13b: a second archive record changes nothing and says so"
sum_before=$(cat "$record_dir/tasks.md" "$record_dir/execution-log.md" | sha256sum)
if ( cd "$plan2" && "$psf2" archive-record acceptance-example ) >"$work/record2.out" 2>&1; then
  grep -q 'archive-record: no-op' "$work/record2.out" || die "step 13b: the second archive-record did not report a no-op"
  [[ "$(cat "$record_dir/tasks.md" "$record_dir/execution-log.md" | sha256sum)" == "$sum_before" ]] \
    || die "step 13b: the second archive-record changed the record"
else
  die "step 13b: the second archive-record exited non-zero"
  cat "$work/record2.out"
fi
( cd "$plan2" && "$psf2" plan-end ) >"$work/plan-end2.out" 2>&1 || die "step 13b: plan-end exited non-zero"
git -C "$target" worktree remove --force "$plan2" || die "step 13b: the record worktree could not be retired"
git -C "$target" branch -q -D plan/acceptance/archive || die "step 13b: the record branch could not be deleted"

# ===========================================================================
# 15 [M] — doctor and audit are clean   (step 14 [A]: discovery review)
# ===========================================================================
step "[M] step 15: doctor and audit are clean"
if ( cd "$target" && "$sf" doctor ) >"$work/doctor.out" 2>&1; then
  grep -q '^FAIL' "$work/doctor.out" && { die "step 15: doctor reported FAIL lines"; cat "$work/doctor.out"; } || true
else
  die "step 15: doctor exited non-zero"
  cat "$work/doctor.out"
fi
( cd "$target" && "$sf" audit ) >"$work/audit.out" 2>&1 || die "step 15: audit exited non-zero"

# ===========================================================================
# 16 [M] — tear down
# ===========================================================================
step "[M] step 16: tear down"
note "throwaway repo $target is removed on exit"

echo
if [[ $fail -ne 0 ]]; then
  echo "acceptance: FAILED ($mode_label mode)" >&2
  exit 1
fi
echo "acceptance: all [M] steps passed ($mode_label mode)"
echo "covered [M] runbook steps: 1 2 3 5 7 8 9 11 12 13 13a 13b 15 16"
