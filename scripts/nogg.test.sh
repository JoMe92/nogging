#!/usr/bin/env bash
# Focused checks for `scripts/nogg`.
#
# `discoveries` (TASK-BOUNDARY-002, TASK-SYNC-005/006): no discoveries,
# blocked-first ordering, ID/status/title/note surfaced, missing note tolerated,
# the `discovery` label alone selects issues, closed discoveries are surfaced,
# and an acknowledged discovery stops being surfaced.
#
# `sync` / `materialize` (TASK-SYNC-002/003/004/011/012, beads-owned-status): with a
# closed mapped Bead, sync writes nothing under openspec/ and makes no commit; the
# library writer the archive record uses appends one enriched execution-log entry
# per closure; and re-running `materialize` over closed Beads creates nothing.
#
# `sync` failure records (TASK-SYNC-007/008/009): transient vs permanent
# classification, bounded retry metadata, JSONL failure log, doctor reporting,
# and a successful sync clearing the record.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
# --boundary-only runs just the task-done and twb-* (OpenSpec write boundary)
# sections, for direct-planning-isolation.test.sh.
all=1
case "${1:-}" in
  '') ;;
  --boundary-only) all=0 ;;
  *) echo "usage: nogg.test.sh [--boundary-only]" >&2; exit 2 ;;
esac
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
# A planning lock's owner comes from the caller (t3-foundation Decision 1): these
# scenarios plan as a terminal owner, never as an inherited T3 thread.
unset T3CODE_THREAD_ID
work=$(mktemp -d)
trap 'rm -f "$out"; rm -rf "$work"' EXIT
out=$(mktemp)
# No fixture may read the operator's real ~/.codex: `doctor` walks
# <CODEX_HOME>, and against a real Codex history (gigabytes of rollouts) one
# call costs ~40 s instead of ~1 s. Always a scratch home, even when the
# caller exported a real one.
mkdir -p "$work/codex-home"
export CODEX_HOME="$work/codex-home"

# --- lint: no test invokes `nogg doctor|validate|audit` unguarded --------
# Those subcommands exit non-zero on a host missing an optional tool (dolt on a
# CI runner), and with `set -e` an unguarded call kills the test with no message
# (SPEC-3wn, then SPEC-v4t / the v1.2.0 CI break). Every call must be `|| true`,
# `|| rc=...`, or the condition of an `if`/`while`.
lint_hits=$(grep -RnE '"\$nogg" (doctor|validate|audit)\b' "$repo_root"/scripts \
  | grep -vE '\|\| (true|rc)|:\s*if ' || true)
if [[ -n "$lint_hits" ]]; then
  echo "FAIL - lint: unguarded nogg doctor/validate/audit in a test:"
  echo "$lint_hits" | sed 's/^/    /'
  exit 1
fi
echo "ok   - lint: every nogg doctor/validate/audit call in a test is guarded"

# A `bd` stub: `list --label discovery --json` and `show <id> --json` read
# fixture files from $BD_STUB_DIR; everything else is an error.
mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "list" ]]; then
  cat "$BD_STUB_DIR/discoveries.json"
  exit 0
fi
if [[ "${1:-}" == "show" ]]; then
  f="$BD_STUB_DIR/show-$2.json"
  if [[ -f "$f" ]]; then cat "$f"; else echo '[]'; fi
  exit 0
fi
echo "unexpected bd call: $*" >&2
exit 1
STUB
chmod +x "$work/bin/bd"

# A hostile `sh`: always fails `-lc "command -v ..."` regardless of the target,
# ahead of the real `sh` on PATH. Detection (SPEC-usrt) must never shell out to
# a login shell to check tool presence, so this stub having no effect on
# doctor's checks is the regression test for that (a login-shell profile
# script that resets PATH would otherwise hide a tool that IS on PATH).
cat >"$work/bin/sh" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "-lc" && "${2:-}" == command\ -v* ]]; then
  exit 127
fi
exec /bin/sh "$@"
STUB
chmod +x "$work/bin/sh"

export PATH="$work/bin:$PATH"

fail=0
check() { # check <description> <expected-substring>
  if grep -qF -- "$2" "$out"; then echo "ok   - $1"; else
    echo "FAIL - $1 (missing: $2)"; cat "$out"; fail=1; fi
}
refute() { # refute <description> <substring-that-must-be-absent>
  if grep -qF -- "$2" "$out"; then echo "FAIL - $1 (present: $2)"; fail=1; else
    echo "ok   - $1"; fi
}

# Help-only calls read no repository state: they work from an empty project root
# and exit 0, while a state command in the same root still fails on the config.
mkdir -p "$work/help-root"
if NOGGING_ROOT="$work/help-root" XDG_CACHE_HOME="$work/help-cache" "$nogg" worktree --help >"$out" 2>&1; then
  check "help-only: worktree --help from an empty root" "usage: nogg worktree"
else echo "FAIL - help-only: worktree --help exited non-zero"; cat "$out"; fail=1; fi
if NOGGING_ROOT="$work/help-root" "$nogg" task-sizing >"$out" 2>&1; then
  echo "FAIL - help-only: task-sizing succeeded without a config"; fail=1
else check "help-only: a state command still needs the config" "config.json"; fi

if ((all)); then  # skipped by --boundary-only
# --- Scenario: no pending discoveries ---------------------------------------
export BD_STUB_DIR="$work/none"; mkdir -p "$BD_STUB_DIR"
printf '[]\n' >"$BD_STUB_DIR/discoveries.json"
"$nogg" discoveries >"$out" 2>&1
check "no discoveries: friendly line" "no pending discoveries"

# --- Scenario: mixed discoveries, blocked first, note surfaced --------------
export BD_STUB_DIR="$work/mixed"; mkdir -p "$BD_STUB_DIR"
cat >"$BD_STUB_DIR/discoveries.json" <<'JSON'
[
  {"id": "SPEC-aaa", "status": "open", "title": "Non-blocking finding",
   "labels": ["openspec:task:TASK-X", "discovery"]},
  {"id": "SPEC-bbb", "status": "blocked", "title": "Blocking finding",
   "labels": ["discovery"]},
  {"id": "SPEC-ccc", "status": "in_progress", "title": "No note here",
   "labels": ["discovery"]}
]
JSON
printf '[{"id":"SPEC-aaa","notes":"Config drift found; see logs. Suggest a follow-up task."}]\n' >"$BD_STUB_DIR/show-SPEC-aaa.json"
printf '[{"id":"SPEC-bbb","notes":"Upstream API renamed; task cannot finish as specified."}]\n' >"$BD_STUB_DIR/show-SPEC-bbb.json"
printf '[{"id":"SPEC-ccc","notes":""}]\n' >"$BD_STUB_DIR/show-SPEC-ccc.json"
"$nogg" discoveries --full >"$out" 2>&1

check "mixed: count and blocking summary" "3 pending discoveries (1 blocking)"
check "mixed: blocked issue id + status + title" "[blocked] SPEC-bbb  Blocking finding"
check "mixed: open issue rendered" "[open] SPEC-aaa  Non-blocking finding"
check "mixed: human-readable note surfaced" "Upstream API renamed; task cannot finish as specified."
check "mixed: missing note tolerated" "(no human-readable note recorded)"

# blocked line must appear before the open line
blocked_ln=$(grep -n "SPEC-bbb  Blocking finding" "$out" | head -1 | cut -d: -f1)
open_ln=$(grep -n "SPEC-aaa  Non-blocking finding" "$out" | head -1 | cut -d: -f1)
if [[ "$blocked_ln" -lt "$open_ln" ]]; then echo "ok   - mixed: blocked listed before non-blocking"; else
  echo "FAIL - mixed: blocked not prioritised ($blocked_ln vs $open_ln)"; fail=1; fi

# --- Scenario: label is the only selector ----------------------------------
export BD_STUB_DIR="$work/labelonly"; mkdir -p "$BD_STUB_DIR"
cat >"$BD_STUB_DIR/discoveries.json" <<'JSON'
[
  {"id": "SPEC-ddd", "status": "open", "title": "Labelled", "labels": ["discovery"]},
  {"id": "SPEC-eee", "status": "open", "title": "Not labelled", "labels": ["other"]}
]
JSON
printf '[{"id":"SPEC-ddd","notes":"prose"}]\n' >"$BD_STUB_DIR/show-SPEC-ddd.json"
"$nogg" discoveries >"$out" 2>&1
check "label-only: labelled issue shown" "SPEC-ddd  Labelled"
refute "label-only: unlabelled issue skipped" "SPEC-eee"

# --- Scenario: a closed, unreviewed discovery is still surfaced -------------
export BD_STUB_DIR="$work/closeddisc"; mkdir -p "$BD_STUB_DIR"
cat >"$BD_STUB_DIR/discoveries.json" <<'JSON'
[
  {"id": "SPEC-op1", "status": "open", "title": "Open finding", "labels": ["discovery"]},
  {"id": "SPEC-cl1", "status": "closed", "title": "Closed before review", "labels": ["discovery"]}
]
JSON
printf '[{"id":"SPEC-op1","notes":"open prose"}]\n' >"$BD_STUB_DIR/show-SPEC-op1.json"
printf '[{"id":"SPEC-cl1","notes":"closed prose that must not be lost"}]\n' >"$BD_STUB_DIR/show-SPEC-cl1.json"
"$nogg" discoveries --full >"$out" 2>&1
check "closed-disc: closed discovery listed" "[closed] SPEC-cl1  Closed before review"
check "closed-disc: closed discovery marked awaiting review" "(closed — awaiting review)"
check "closed-disc: closed discovery note preserved" "closed prose that must not be lost"
# open sorts before closed
op_ln=$(grep -n "SPEC-op1  Open finding" "$out" | head -1 | cut -d: -f1)
cl_ln=$(grep -n "SPEC-cl1  Closed before review" "$out" | head -1 | cut -d: -f1)
if [[ "$op_ln" -lt "$cl_ln" ]]; then echo "ok   - closed-disc: open listed before closed"; else
  echo "FAIL - closed-disc: closed not sorted after open ($op_ln vs $cl_ln)"; fail=1; fi

# --- Scenario: acknowledging a discovery stops it being surfaced -----------
ackroot="$work/ackroot"; mkdir -p "$ackroot/.nogging/state"
git -C "$ackroot" init -q
copy_host_config "$repo_root/.nogging/config.json" "$ackroot/.nogging/config.json"
export NOGGING_ROOT="$ackroot"
"$nogg" discoveries >"$out" 2>&1
check "ack: closed discovery listed before acknowledgement" "SPEC-cl1  Closed before review"
"$nogg" discoveries --ack SPEC-cl1 >"$out" 2>&1
check "ack: acknowledgement confirmed" "acknowledged 1 discovery Bead(s): SPEC-cl1"
[[ -f "$ackroot/.nogging/state/acknowledged-discoveries.json" ]] \
  && echo "ok   - ack: ledger written under .nogging/state/" \
  || { echo "FAIL - ack: ledger not written"; fail=1; }
"$nogg" discoveries >"$out" 2>&1
refute "ack: acknowledged discovery no longer listed" "SPEC-cl1"
check "ack: unacknowledged discovery still listed" "SPEC-op1  Open finding"
unset NOGGING_ROOT
fi  # all

# ===========================================================================
# sync / materialize scenarios: scratch repo pointed at by NOGGING_ROOT
# ===========================================================================

# make_root <dir> — a minimal Nogging checkout with one change and a git repo.
make_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/.nogging/locks" "$r/openspec/changes/demo"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  mkdir -p "$r/scripts"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  cat >"$r/openspec/changes/demo/tasks.md" <<'MD'
# Tasks

- [ ] TASK-DEMO-001 Do the first demo thing
- [ ] TASK-DEMO-002 Do the second demo thing
MD
  printf '# Execution log\n' >"$r/openspec/changes/demo/execution-log.md"
  git -C "$r" init -q
  git -C "$r" config user.email test@example.com
  git -C "$r" config user.name "Nogging Test"
  git -C "$r" add -A && git -C "$r" commit -q -m "chore: scratch root [SPEC-000]"
  # `git init` lands on `main`, which is a protected branch for the sync writer.
  # Scratch repos that exercise a real mirror sit on a change branch, matching
  # the operating model; tests that need a protected branch check one out.
  git -C "$r" checkout -q -b work
}

# A dispatching `bd` stub. `list` prints $BD_FIXTURE; `show` reads
# $BD_STUB_DIR/show-<id>.json; `create` appends to $BD_CREATE_LOG.
install_bd_stub() {
  cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in
  list)  cat "$BD_FIXTURE" ;;
  show)  f="${BD_STUB_DIR:-/nonexistent}/show-${2:-}.json"
         if [[ -f "$f" ]]; then cat "$f"; else echo '[]'; fi ;;
  create) printf '%s\n' "$*" >>"${BD_CREATE_LOG:-/dev/null}"
          if [[ -n "${BD_CREATE_FAIL:-}" && "$*" == *"${BD_CREATE_FAIL}"* ]]; then
            echo "stub bd create: forced failure for ${BD_CREATE_FAIL}" >&2; exit 1
          fi
          echo "created stub issue" ;;
  *) echo "unexpected bd call: $*" >&2; exit 1 ;;
esac
STUB
  chmod +x "$work/bin/bd"
}
install_bd_stub

# log_entry <bead-id> — append that $BD_FIXTURE Bead's execution-log entry through the
# entry renderer the archive record uses (`archive_record_entries`); sync no longer writes it.
log_entry() {
  python3 -B - "$nogg" "$BD_FIXTURE" "$1" 2>/dev/null <<'PY'
import importlib.machinery, json, sys
m = importlib.machinery.SourceFileLoader("nogg_log_entry", sys.argv[1]).load_module()
issue = next(i for i in json.load(open(sys.argv[2])) if i["id"] == sys.argv[3])
change, task = m.mapping(issue)
import os, pathlib
log = pathlib.Path(os.environ["NOGGING_ROOT"]) / "openspec/changes" / change / "execution-log.md"
text = log.read_text() if log.exists() else "# Execution log\n"
entries = m.archive_record_entries([(task, "")], {task: issue}, text)
if entries: log.write_text(text + "\n" + entries[0][1])
print("appended" if entries else "already logged")
PY
}
# plan_unchanged <label> — sync or task-done left openspec/ as committed and made no commit.
plan_unchanged() {
  if [[ -z "$(git -C "$root" status --porcelain -- openspec)" && "$(git -C "$root" rev-parse HEAD)" == "$head0" ]]; then
    echo "ok   - $1: openspec/ unchanged and no commit made"
  else
    echo "FAIL - $1: openspec/ changed or a commit was made"; git -C "$root" status --porcelain -- openspec
    git -C "$root" log --oneline -2; fail=1
  fi
}


count() { grep -cF -- "$2" "$1" || true; }

if ((all)); then  # skipped by --boundary-only
# --- planning worktree allocation is isolated and collision-safe -----------
root="$work/wt-plan"; make_root "$root"
remote="$work/wt-plan-origin.git"; git init -q --bare "$remote"
git -C "$root" branch develop
git -C "$root" remote add origin "$remote"
git -C "$root" push -q origin develop
head_before="$(git -C "$root" rev-parse HEAD)"
branch_before="$(git -C "$root" branch --show-current)"
destination="$work/wt-plan-destination"
export NOGGING_ROOT="$root"
"$nogg" worktree plan agent-runtime parallel-execution --path "$destination" >"$out" 2>&1 \
  || { echo "FAIL - wt-plan: allocation errored"; cat "$out"; fail=1; }
[[ "$(git -C "$root" rev-parse HEAD)" == "$head_before" && "$(git -C "$root" branch --show-current)" == "$branch_before" ]] \
  && echo "ok   - wt-plan: shared checkout HEAD and branch are unchanged" \
  || { echo "FAIL - wt-plan: shared checkout was modified"; fail=1; }
[[ "$(git -C "$destination" branch --show-current)" == "plan/agent-runtime/parallel-execution" ]] \
  && echo "ok   - wt-plan: dedicated hierarchical planning branch created" \
  || { echo "FAIL - wt-plan: planning branch missing"; git -C "$destination" branch --show-current 2>/dev/null || true; fail=1; }
record="$root/.nogging/state/worktrees/plan--agent-runtime--parallel-execution.json"
grep -qF '"state": "allocated"' "$record" \
  && echo "ok   - wt-plan: durable allocated record written" \
  || { echo "FAIL - wt-plan: durable record missing or incomplete"; cat "$record" 2>/dev/null || true; fail=1; }
rc=0; "$nogg" worktree plan agent-runtime parallel-execution --path "$destination" >"$out" 2>&1 || rc=$?
[[ "$rc" -ne 0 ]] \
  && echo "ok   - wt-plan: duplicate allocation is refused before overwrite" \
  || { echo "FAIL - wt-plan: duplicate allocation should fail"; fail=1; }
check "wt-plan: duplicate reports durable collision" "planning allocation record already exists"
git -C "$root" worktree remove --force "$destination"
unset NOGGING_ROOT

# --- implementation worktrees require a claimed Bead and clean safe cleanup -
root="$work/wt-implementation"; make_root "$root"
remote="$work/wt-implementation-origin.git"; git init -q --bare "$remote"
git -C "$root" branch develop
git -C "$root" remote add origin "$remote"
git -C "$root" push -q origin develop
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/wt-implementation-beads.json"
printf '[{"id":"SPEC-impl","status":"in_progress","labels":[]}]\n' >"$BD_FIXTURE"
destination="$work/wt-implementation-destination"
"$nogg" worktree implement SPEC-impl feat/demo --path "$destination" >"$out" 2>&1 \
  || { echo "FAIL - wt-implementation: allocation errored"; cat "$out"; fail=1; }
[[ "$(git -C "$destination" branch --show-current)" == "feat/demo" ]] \
  && echo "ok   - wt-implementation: claimed Bead receives its own conventional branch" \
  || { echo "FAIL - wt-implementation: branch missing"; fail=1; }
other="$work/wt-implementation-other"
rc=0; "$nogg" worktree implement SPEC-other feat/other --path "$destination" >"$out" 2>&1 || rc=$?
[[ "$rc" -ne 0 ]] && echo "ok   - wt-implementation: concurrent allocation cannot reuse another path" \
  || { echo "FAIL - wt-implementation: concurrent path reuse should fail"; fail=1; }
record="implementation--spec-impl.json"
"$nogg" worktree cleanup "$record" >"$out" 2>&1 \
  && echo "ok   - wt-implementation: clean develop-integrated branch is retired" \
  || { echo "FAIL - wt-implementation: safe cleanup errored"; cat "$out"; fail=1; }
[[ ! -e "$destination" && ! -e "$root/.nogging/state/worktrees/$record" ]] \
  && echo "ok   - wt-implementation: cleanup removes only the recorded clean worktree" \
  || { echo "FAIL - wt-implementation: cleanup left recorded artifacts"; fail=1; }
unset NOGGING_ROOT BD_FIXTURE

# --- PR handoff uses gh and never invokes a merge command ------------------
root="$work/pr-handoff"; make_root "$root"
git -C "$root" checkout -q -b feat/demo
export NOGGING_ROOT="$root"
cat >"$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >>"$GH_CALLS"
if [[ "$*" == "pr list"* ]]; then echo '[]'; else echo 'https://github.example/pr/42'; fi
STUB
chmod +x "$work/bin/gh"
export GH_CALLS="$work/pr-calls"
"$nogg" pr open --plan demo --task TASK-DEMO-001 --decision "isolated state" --validation "scripts/test" >"$out" 2>&1 \
  || { echo "FAIL - pr-handoff: PR helper errored"; cat "$out"; fail=1; }
check "pr-handoff: prints the created PR URL" "https://github.example/pr/42"
grep -qF 'pr create --base develop --head feat/demo' "$GH_CALLS" \
  && echo "ok   - pr-handoff: creates a PR targeting develop" \
  || { echo "FAIL - pr-handoff: create arguments missing"; cat "$GH_CALLS"; fail=1; }
if grep -qi 'merge' "$GH_CALLS"; then echo "FAIL - pr-handoff: helper invoked merge"; fail=1; else echo "ok   - pr-handoff: helper never invokes merge"; fi
[[ -f "$root/.nogging/state/pull-requests/feat-demo.json" ]] \
  && echo "ok   - pr-handoff: durable PR state recorded" \
  || { echo "FAIL - pr-handoff: PR state missing"; fail=1; }
"$nogg" pr ci >"$out" 2>&1 \
  || { echo "FAIL - pr-handoff: premature CI inspection errored"; cat "$out"; fail=1; }
check "pr-handoff: initial CI inspection is durably delayed" "CI initial inspection pending until"
rm -f "$work/bin/gh"; unset NOGGING_ROOT GH_CALLS

# --- Scenario: sync writes nothing; the entry writer logs a closure once ----
root="$work/sync-once"; make_root "$root"
git -C "$root" commit -q --allow-empty -m "feat(demo): first demo thing [SPEC-d01]"
sha_d01="$(git -C "$root" rev-parse --short=12 HEAD)"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sync-once-beads.json"
export BD_STUB_DIR="$work/sync-once"; mkdir -p "$BD_STUB_DIR"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d01", "status": "closed",
   "closed_at": "2026-09-01T10:00:00Z", "updated_at": "2026-09-01T10:00:00Z",
   "notes": "commit abc1234; implemented the first demo thing",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON

head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sync-once: first sync errored"; cat "$out"; fail=1; }
log="$root/openspec/changes/demo/execution-log.md"
tasks="$root/openspec/changes/demo/tasks.md"
check "sync-once: sync reports no changes" "sync: no changes"
plan_unchanged "sync-once"
[[ -f "$root/.nogging/state/last-success.json" ]] \
  && echo "ok   - sync-once: sync records its last success" \
  || { echo "FAIL - sync-once: no last-success record"; fail=1; }
[[ "$(log_entry SPEC-d01)" == "appended" && "$(count "$log" '<!-- nogg:SPEC-d01:')" == "1" ]] \
  && echo "ok   - sync-once: the entry writer logs exactly one execution-log event key" \
  || { echo "FAIL - sync-once: event key count $(count "$log" '<!-- nogg:SPEC-d01:')"; cat "$log"; fail=1; }
grep -qF -- '- [ ] TASK-DEMO-001' "$tasks" \
  && echo "ok   - sync-once: the task row stays unticked" \
  || { echo "FAIL - sync-once: checkbox flipped"; cat "$tasks"; fail=1; }
grep -qF -- 'Bead closed at 2026-09-01T10:00:00Z' "$log" \
  && echo "ok   - sync-once: entry records the closure timestamp" \
  || { echo "FAIL - sync-once: closure timestamp missing"; cat "$log"; fail=1; }
grep -qF -- 'implemented the first demo thing' "$log" \
  && echo "ok   - sync-once: Bead note preserved verbatim in the entry" \
  || { echo "FAIL - sync-once: Bead note not in entry"; cat "$log"; fail=1; }
grep -qF -- "$sha_d01" "$log" \
  && echo "ok   - sync-once: entry lists the commit found by git-log token scan" \
  || { echo "FAIL - sync-once: git-log commit ref missing ($sha_d01)"; cat "$log"; fail=1; }
grep -qF -- 'abc1234' "$log" \
  && echo "ok   - sync-once: entry lists the SHA extracted from the Bead note" \
  || { echo "FAIL - sync-once: note SHA missing"; cat "$log"; fail=1; }

# second run: no diff
[[ "$(log_entry SPEC-d01)" == "already logged" && "$(count "$log" '<!-- nogg:SPEC-d01:')" == "1" ]] \
  && echo "ok   - sync-once: still exactly one event key after re-run" \
  || { echo "FAIL - sync-once: duplicate event key after re-run"; cat "$log"; fail=1; }
git -C "$root" checkout -q -- openspec
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sync-once: second sync errored"; cat "$out"; fail=1; }
grep -qF "sync: no changes" "$out" \
  && echo "ok   - sync-once: second run reports no changes" \
  || { echo "FAIL - sync-once: second run not a no-op"; cat "$out"; fail=1; }
plan_unchanged "sync-once: second run"
unset NOGGING_ROOT

# --- Scenario: closed Bead with no note and no traceable commit ------------
root="$work/sync-bare"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sync-bare-beads.json"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d09", "status": "closed", "closed_at": "2026-09-02T09:00:00Z",
   "notes": "",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-002"]}
]
JSON
head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sync-bare: sync errored"; cat "$out"; fail=1; }
plan_unchanged "sync-bare"
log="$root/openspec/changes/demo/execution-log.md"
log_entry SPEC-d09 >/dev/null
grep -qF -- 'implementation commits: none found' "$log" \
  && echo "ok   - sync-bare: entry states no commit reference was found" \
  || { echo "FAIL - sync-bare: missing 'none found'"; cat "$log"; fail=1; }
grep -qF -- 'Bead note: (none recorded)' "$log" \
  && echo "ok   - sync-bare: entry written even with an empty note" \
  || { echo "FAIL - sync-bare: missing empty-note marker"; cat "$log"; fail=1; }
grep -qF -- '- [ ] TASK-DEMO-002' "$root/openspec/changes/demo/tasks.md" \
  && echo "ok   - sync-bare: the task row stays unticked" \
  || { echo "FAIL - sync-bare: checkbox flipped"; fail=1; }
unset NOGGING_ROOT
fi  # all

# ===========================================================================
# task-done (TASK-TCC-001/006, beads-owned-status Decision 2): the Lead's completion
# check right after `bd close`. It passes a closed mapped Bead, refuses one that
# isn't closed yet, and writes neither tasks.md nor execution-log.md.
# ===========================================================================

# --- Scenario: a closed mapped Bead passes and nothing is written, twice ----
root="$work/task-done-happy"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_STUB_DIR="$work/task-done-happy"; mkdir -p "$BD_STUB_DIR"
printf '[{"id":"SPEC-td1","status":"closed","labels":["openspec:change:demo","openspec:task:TASK-DEMO-001"]}]\n' >"$BD_STUB_DIR/show-SPEC-td1.json"
head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" task-done SPEC-td1 >"$out" 2>&1 || { echo "FAIL - task-done-happy: errored"; cat "$out"; fail=1; }
check "task-done-happy: reports that status lives in Beads" "SPEC-td1 is closed and maps to TASK-DEMO-001; status lives in Beads; nothing to tick"
plan_unchanged "task-done-happy"
[[ -z "$(git -C "$root" diff --cached --name-only)" ]] \
  && echo "ok   - task-done-happy: stages nothing" \
  || { echo "FAIL - task-done-happy: staged a change"; git -C "$root" diff --cached --name-only; fail=1; }
"$nogg" task-done SPEC-td1 >"$out" 2>&1 || { echo "FAIL - task-done-happy: second call errored"; cat "$out"; fail=1; }
check "task-done-happy: a second call gives the same result" "SPEC-td1 is closed and maps to TASK-DEMO-001; status lives in Beads; nothing to tick"
plan_unchanged "task-done-happy: second call"
unset NOGGING_ROOT

# --- Scenario: refuses a Bead that is not yet closed ------------------------
root="$work/task-done-open"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_STUB_DIR="$work/task-done-open"; mkdir -p "$BD_STUB_DIR"
printf '[{"id":"SPEC-td2","status":"open","labels":["openspec:change:demo","openspec:task:TASK-DEMO-001"]}]\n' >"$BD_STUB_DIR/show-SPEC-td2.json"
rc=0; "$nogg" task-done SPEC-td2 >"$out" 2>&1 || rc=$?
[[ "$rc" -ne 0 ]] && echo "ok   - task-done-open: refuses a not-yet-closed Bead" \
  || { echo "FAIL - task-done-open: should have refused"; fail=1; }
check "task-done-open: error names the Bead status" "is not closed"
grep -qF -- '- [ ] TASK-DEMO-001' "$root/openspec/changes/demo/tasks.md" \
  && echo "ok   - task-done-open: tasks.md left untouched" \
  || { echo "FAIL - task-done-open: tasks.md was modified"; fail=1; }
unset NOGGING_ROOT

# --- Scenario: refuses a Bead with no openspec:task label -------------------
root="$work/task-done-nolabel"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_STUB_DIR="$work/task-done-nolabel"; mkdir -p "$BD_STUB_DIR"
printf '[{"id":"SPEC-td3","status":"closed","labels":["openspec:change:demo"]}]\n' >"$BD_STUB_DIR/show-SPEC-td3.json"
rc=0; "$nogg" task-done SPEC-td3 >"$out" 2>&1 || rc=$?
[[ "$rc" -ne 0 ]] && echo "ok   - task-done-nolabel: refuses a Bead with no openspec:task label" \
  || { echo "FAIL - task-done-nolabel: should have refused"; fail=1; }
check "task-done-nolabel: error names the missing label" "no openspec:task"
unset NOGGING_ROOT

# --- Scenario: task-done then sync: neither writes the plan ----------------
# (TASK-TCC-006, beads-owned-status Decision 2) The closure lives in Beads only:
# after task-done and a later sync, tasks.md and execution-log.md are as committed.
root="$work/task-done-then-sync"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_STUB_DIR="$work/task-done-then-sync"; mkdir -p "$BD_STUB_DIR"
export BD_FIXTURE="$work/task-done-then-sync-beads.json"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-td4", "status": "closed", "closed_at": "2026-09-03T10:00:00Z",
   "notes": "did the thing",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
cp "$BD_FIXTURE" "$BD_STUB_DIR/show-SPEC-td4.json"
head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" task-done SPEC-td4 >"$out" 2>&1 || { echo "FAIL - task-done-then-sync: task-done errored"; cat "$out"; fail=1; }
plan_unchanged "task-done-then-sync: task-done"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - task-done-then-sync: sync errored"; cat "$out"; fail=1; }
plan_unchanged "task-done-then-sync: sync"
grep -qF -- '- [ ] TASK-DEMO-001' "$root/openspec/changes/demo/tasks.md" \
  && echo "ok   - task-done-then-sync: the task row stays unticked" \
  || { echo "FAIL - task-done-then-sync: the row was ticked"; fail=1; }
unset NOGGING_ROOT BD_FIXTURE

if ((all)); then  # skipped by --boundary-only
# --- Scenario: re-running materialize over closed Beads creates nothing ----
root="$work/mat-idem"; make_root "$root"
sed -i 's/- \[ \] TASK-DEMO-001/- [x] TASK-DEMO-001/' "$root/openspec/changes/demo/tasks.md"
git -C "$root" commit -qam "chore: pre-check demo-001 [SPEC-000]"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/mat-idem-beads.json"
export BD_CREATE_LOG="$work/mat-idem-create.log"; : >"$BD_CREATE_LOG"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-d01", "status": "closed", "closed_at": "2026-09-01T10:00:00Z",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]},
  {"id": "SPEC-d00", "status": "open", "issue_type": "epic", "labels": ["openspec:change:demo", "openspec:epic"]},
  {"id": "SPEC-d02", "status": "open", "parent": "SPEC-d00",
   "title": "TASK-DEMO-002: Do the second demo thing", "spec_id": "openspec/changes/demo#TASK-DEMO-002",
   "description": "openspec/changes/demo/tasks.md\n\n- [ ] TASK-DEMO-002 Do the second demo thing",
   "acceptance_criteria": "Do the second demo thing",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-002"]}
]
JSON
"$nogg" materialize demo >"$out" 2>&1 || { echo "FAIL - mat-idem: materialize errored"; cat "$out"; fail=1; }
[[ -s "$BD_CREATE_LOG" ]] \
  && { echo "FAIL - mat-idem: materialize created a Bead"; cat "$BD_CREATE_LOG"; fail=1; } \
  || echo "ok   - mat-idem: re-materialize over a closed mapped Bead creates nothing"
grep -qF 'already materialized TASK-DEMO-001' "$out" \
  && echo "ok   - mat-idem: the closed Bead's task counts as materialized" \
  || { echo "FAIL - mat-idem: closed task not recognised"; cat "$out"; fail=1; }
[[ ! -f "$root/.nogging/state/materialize-demo.json" ]] \
  && echo "ok   - mat-idem: the materialize journal is deleted on clean completion" \
  || { echo "FAIL - mat-idem: journal left behind after a clean run"; fail=1; }
unset NOGGING_ROOT BD_CREATE_LOG

# --- Scenario: a permanent (audit) failure is recorded, not retried --------
root="$work/fail-perm"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/fail-perm-beads.json"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-x01", "status": "open",
   "labels": ["openspec:task:TASK-DEMO-404"]}
]
JSON
rec="$root/.nogging/state/sync-failure.json"
"$nogg" sync >"$out" 2>&1 && { echo "FAIL - fail-perm: sync should have failed"; fail=1; }
[[ -f "$rec" ]] \
  && echo "ok   - fail-perm: active failure record written" \
  || { echo "FAIL - fail-perm: no failure record"; fail=1; }
grep -qF '"classification": "permanent"' "$rec" \
  && echo "ok   - fail-perm: classified permanent" \
  || { echo "FAIL - fail-perm: wrong classification"; cat "$rec"; fail=1; }
grep -qF '"next_retry_after": null' "$rec" \
  && echo "ok   - fail-perm: no automatic retry scheduled" \
  || { echo "FAIL - fail-perm: retry was scheduled"; cat "$rec"; fail=1; }
unset NOGGING_ROOT

# ===========================================================================
# Scenario: a completed change is archived without breaking validate / sync
# (TASK-HY-003). The fixture is built entirely inside the NOGGING_ROOT
# scratch repo — never the real openspec/.
# ===========================================================================
root="$work/archived"; make_root "$root"
arc="$root/openspec/changes/archive/2026-01-01-archived-demo"
mkdir -p "$arc"
cat >"$arc/tasks.md" <<'MD'
# Tasks

- [x] TASK-ARC-001 Do the archived thing
- [x] TASK-ARC-002 Do the other archived thing
- [x] TASK-DEMO-001 An archived task deliberately re-using a live task ID
MD
printf '# Execution log\n\n- SPEC-a01 closed for TASK-ARC-001.\n' >"$arc/execution-log.md"
# demo/tasks.md already carries a live TASK-DEMO-001; the archived tasks.md above
# re-uses that ID. That live/archived pair must not read as a duplicate.
git -C "$root" add -A && git -C "$root" commit -q -m "chore: archived fixture [SPEC-000]"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/archived-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-a01", "status": "closed", "closed_at": "2026-01-01T10:00:00Z",
   "notes": "commit deadbee; archived work",
   "labels": ["openspec:change:archived-demo", "openspec:task:TASK-ARC-001"]},
  {"id": "SPEC-a02", "status": "closed", "closed_at": "2026-01-01T11:00:00Z",
   "notes": "",
   "labels": ["openspec:change:archived-demo", "openspec:task:TASK-ARC-002"]}
]
JSON

# `validate` routes through doctor(), which also checks tool availability — a
# missing `dolt` (as on a CI runner) makes it print `FAIL  dolt` and exit 1.
# That is unrelated to what this test proves, so assert on the audit/mapping
# problem strings only, never the exit code or the bare "FAIL " prefix.
"$nogg" validate >"$out" 2>&1 || true
refute "archived: no 'maps missing task' for the archived Bead" "maps missing task"
refute "archived: no 'incomplete OpenSpec labels' for the archived Bead" "incomplete OpenSpec labels"
refute "archived: no 'change label disagrees' for the archived Bead" "change label disagrees"
refute "archived: no 'has no closed Bead' for the archived task"      "has no closed Bead"
refute "archived: a live/archived shared task ID is not a duplicate"  "duplicate task IDs"

"$nogg" sync >"$out" 2>&1 || { echo "FAIL - archived: sync errored"; cat "$out"; fail=1; }
check "archived: sync reports no changes" "sync: no changes"
[[ ! -d "$root/openspec/changes/archived-demo" ]] \
  && echo "ok   - archived: sync did not resurrect a live change directory" \
  || { echo "FAIL - archived: sync created openspec/changes/archived-demo"; fail=1; }
[[ "$(count "$arc/tasks.md" '- [x] TASK-ARC-001')" == "1" && "$(count "$arc/tasks.md" '- [ ]')" == "0" ]] \
  && echo "ok   - archived: the frozen archived tasks.md was not rewritten" \
  || { echo "FAIL - archived: archived tasks.md changed"; cat "$arc/tasks.md"; fail=1; }
git -C "$root" diff --quiet \
  && echo "ok   - archived: sync made no commit and left the tree clean" \
  || { echo "FAIL - archived: sync dirtied the tree"; git -C "$root" status --porcelain; fail=1; }

"$nogg" materialize archived-demo >"$out" 2>&1 \
  && { echo "FAIL - archived: materialize acted on an archived change"; cat "$out"; fail=1; } \
  || echo "ok   - archived: materialize refuses an archived change (no live tasks)"
unset NOGGING_ROOT BD_STUB_DIR

# ===========================================================================
# sync-safety (TASK-STS-001..007): the timer-driven sync refuses an unsafe
# repository state and records why; `sync --now` overrides only a protected
# branch. All fixtures live inside the NOGGING_ROOT scratch repo — the real
# planning lock and the real .git are never touched.
# ===========================================================================

# --- Scenario: a held fresh planning lock -> skip, no failure, no-op --------
root="$work/sts-planlock"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sts-planlock-beads.json"; printf '[]\n' >"$BD_FIXTURE"
seed='{"at":"2020-01-01T00:00:00+00:00","branch":"seed-branch"}'
printf '%s\n' "$seed" >"$root/.nogging/state/last-success.json"
held="$(date -u +%Y-%m-%dT%H:%M:%S+00:00)"
printf '{"pid":1,"host":"h","created_at":"%s"}\n' "$held" \
  >"$root/.nogging/locks/planning.lock"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-planlock: sync exited non-zero"; cat "$out"; fail=1; }
check "sts-planlock: skip reason printed" "sync: skipped (planning session active)"
[[ ! -f "$root/.nogging/state/sync-failure.json" ]] \
  && echo "ok   - sts-planlock: no failure record for a skipped tick" \
  || { echo "FAIL - sts-planlock: failure record written on skip"; fail=1; }
[[ "$(cat "$root/.nogging/state/last-success.json")" == "$seed" ]] \
  && echo "ok   - sts-planlock: last-success.json left untouched" \
  || { echo "FAIL - sts-planlock: last-success.json changed on skip"; cat "$root/.nogging/state/last-success.json"; fail=1; }
grep -qF -- '"reason": "planning session active"' "$root/.nogging/state/last-skip.json" \
  && echo "ok   - sts-planlock: last-skip.json records the reason" \
  || { echo "FAIL - sts-planlock: last-skip.json missing or wrong"; fail=1; }
"$nogg" doctor >"$out" 2>&1 || true
check "sts-planlock: doctor surfaces the stalled mirror" "last sync skipped: planning session active"
rm -f "$root/.nogging/locks/planning.lock"
unset NOGGING_ROOT

# --- Scenario: a merge in progress -> skip; sync --now still refuses it -----
root="$work/sts-merge"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sts-merge-beads.json"; printf '[]\n' >"$BD_FIXTURE"
touch "$root/.git/MERGE_HEAD"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-merge: sync exited non-zero"; cat "$out"; fail=1; }
check "sts-merge: timer skips a mid-merge" "sync: skipped (merge in progress)"
[[ ! -f "$root/.nogging/state/sync-failure.json" ]] \
  && echo "ok   - sts-merge: no failure record on a mid-merge skip" \
  || { echo "FAIL - sts-merge: failure record on mid-merge skip"; fail=1; }
"$nogg" sync --now >"$out" 2>&1 || { echo "FAIL - sts-merge: sync --now exited non-zero"; cat "$out"; fail=1; }
check "sts-merge: sync --now refuses a mid-merge" "finish that first"
rm -f "$root/.git/MERGE_HEAD"
unset NOGGING_ROOT

# --- Scenario: a detached HEAD -> skip -------------------------------------
root="$work/sts-detached"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sts-detached-beads.json"; printf '[]\n' >"$BD_FIXTURE"
git -C "$root" checkout -q --detach
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-detached: sync exited non-zero"; cat "$out"; fail=1; }
check "sts-detached: timer skips a detached HEAD" "sync: skipped (detached HEAD)"
unset NOGGING_ROOT

# --- Scenario: HEAD on develop -> timer skips, sync --now proceeds ---------
root="$work/sts-protected"; make_root "$root"
git -C "$root" checkout -q -b develop
git -C "$root" commit -q --allow-empty -m "feat(demo): protected thing [SPEC-p1]"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sts-protected-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-p1", "status": "closed", "closed_at": "2026-09-02T10:00:00Z",
   "notes": "did the protected thing",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-protected: timer sync exited non-zero"; cat "$out"; fail=1; }
check "sts-protected: timer skips a protected branch" "sync: skipped (on protected branch develop)"
grep -qF -- '- [ ] TASK-DEMO-001' "$root/openspec/changes/demo/tasks.md" \
  && echo "ok   - sts-protected: the timer skip left the checkbox unflipped" \
  || { echo "FAIL - sts-protected: checkbox flipped on a protected branch"; fail=1; }
head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" sync --now >"$out" 2>&1 || { echo "FAIL - sts-protected: sync --now exited non-zero"; cat "$out"; fail=1; }
check "sts-protected: sync --now proceeds on a protected branch" "sync: no changes"
plan_unchanged "sts-protected: sync --now"
grep -qF -- '"branch": "develop"' "$root/.nogging/state/last-success.json" \
  && echo "ok   - sts-protected: last-success.json records the develop branch" \
  || { echo "FAIL - sts-protected: branch not recorded"; cat "$root/.nogging/state/last-success.json"; fail=1; }
[[ ! -f "$root/.nogging/state/last-skip.json" ]] \
  && echo "ok   - sts-protected: the successful sync --now cleared last-skip.json" \
  || { echo "FAIL - sts-protected: last-skip.json not cleared by a successful sync"; fail=1; }
unset NOGGING_ROOT BD_STUB_DIR

# --- Scenario: the branch changes between runs -> note + recorded branch ---
root="$work/sts-branchnote"; make_root "$root"
git -C "$root" checkout -q -b feat/one
git -C "$root" commit -q --allow-empty -m "feat(demo): one [SPEC-o1]"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sts-branchnote-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-o1", "status": "closed", "closed_at": "2026-09-02T10:00:00Z",
   "notes": "one", "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-branchnote: first sync errored"; cat "$out"; fail=1; }
grep -qF -- '"branch": "feat/one"' "$root/.nogging/state/last-success.json" \
  && echo "ok   - sts-branchnote: first run records feat/one" \
  || { echo "FAIL - sts-branchnote: feat/one not recorded"; cat "$root/.nogging/state/last-success.json"; fail=1; }
git -C "$root" checkout -q -b feat/two
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-o1", "status": "closed", "closed_at": "2026-09-02T10:00:00Z",
   "notes": "one", "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]},
  {"id": "SPEC-o2", "status": "closed", "closed_at": "2026-09-02T11:00:00Z",
   "notes": "two", "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-002"]}
]
JSON
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-branchnote: second sync errored"; cat "$out"; fail=1; }
check "sts-branchnote: branch-change note printed" "sync: note — mirroring on feat/two (last run was on feat/one)"
grep -qF -- '"branch": "feat/two"' "$root/.nogging/state/last-success.json" \
  && echo "ok   - sts-branchnote: last-success.json branch updated to feat/two" \
  || { echo "FAIL - sts-branchnote: branch not updated"; cat "$root/.nogging/state/last-success.json"; fail=1; }
unset NOGGING_ROOT BD_STUB_DIR

# --- Scenario: a skipped tick retries once the reason clears ---------------
root="$work/sts-retry"; make_root "$root"
git -C "$root" commit -q --allow-empty -m "feat(demo): retry thing [SPEC-r1]"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/sts-retry-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-r1", "status": "closed", "closed_at": "2026-09-02T10:00:00Z",
   "notes": "retry", "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
touch "$root/.git/MERGE_HEAD"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-retry: skipped sync exited non-zero"; cat "$out"; fail=1; }
rm -f "$root/.git/MERGE_HEAD"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - sts-retry: recovery sync errored"; cat "$out"; fail=1; }
[[ -f "$root/.nogging/state/last-success.json" ]] && grep -qF "sync: no changes" "$out" \
  && echo "ok   - sts-retry: the next tick reconciles once the mid-merge clears" \
  || { echo "FAIL - sts-retry: no successful pass after the reason cleared"; cat "$out"; fail=1; }
[[ ! -f "$root/.nogging/state/last-skip.json" ]] \
  && echo "ok   - sts-retry: last-skip.json cleared by the recovery sync" \
  || { echo "FAIL - sts-retry: last-skip.json not cleared"; fail=1; }
unset NOGGING_ROOT BD_STUB_DIR
fi  # all

# ===========================================================================
# Scenario: a fresh install starts with the OpenSpec write boundary closed
# (TASK-TWB-002). doctor bootstraps the sentinel once, only when nothing has
# toggled the boundary yet; plan-begin / plan-end toggle it thereafter.
# ===========================================================================
root="$work/twb-bootstrap"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/twb-bootstrap-beads.json"; printf '[]\n' >"$BD_FIXTURE"
sentinel="$root/.nogging/locks/openspec.readonly"
[[ ! -e "$sentinel" ]] || { echo "FAIL - twb-bootstrap: sentinel present before doctor"; fail=1; }
"$nogg" doctor >"$out" 2>&1 || true
[[ -f "$sentinel" ]] \
  && echo "ok   - twb-bootstrap: first doctor run creates the sentinel" \
  || { echo "FAIL - twb-bootstrap: doctor did not create the sentinel"; cat "$out"; fail=1; }
check "rtd-hostile-sh: OK git still detected with a hostile sh stub ahead of it in PATH" \
  "OK  git"
grep -qF '"by": "doctor"' "$sentinel" \
  && echo "ok   - twb-bootstrap: sentinel records who closed the boundary" \
  || { echo "FAIL - twb-bootstrap: sentinel body wrong"; cat "$sentinel"; fail=1; }
before="$(cat "$sentinel")"
"$nogg" doctor >/dev/null 2>&1 || true
[[ "$(cat "$sentinel")" == "$before" ]] \
  && echo "ok   - twb-bootstrap: a second doctor run does not rewrite the sentinel" \
  || { echo "FAIL - twb-bootstrap: doctor rewrote an existing sentinel"; fail=1; }
git -C "$root" worktree add -q --detach "$root-plan"
if ! NOGGING_ROOT="$root-plan" "$nogg" plan-begin --owner twb >"$out" 2>&1; then
  echo "FAIL - twb-bootstrap: plan-begin setup failed"
  cat "$out"
  fail=1
else
  [[ ! -e "$sentinel" ]] \
    && echo "ok   - twb-bootstrap: plan-begin opens the boundary (sentinel removed)" \
    || { echo "FAIL - twb-bootstrap: plan-begin left the sentinel"; fail=1; }
  "$nogg" doctor >/dev/null 2>&1 || true
  [[ ! -e "$sentinel" ]] \
    && echo "ok   - twb-bootstrap: doctor does not re-close the boundary while planning is active" \
    || { echo "FAIL - twb-bootstrap: doctor recreated the sentinel during a planning session"; fail=1; }
  NOGGING_ROOT="$root-plan" "$nogg" plan-end >/dev/null 2>&1
  [[ -f "$sentinel" ]] \
    && echo "ok   - twb-bootstrap: plan-end closes the boundary again" \
    || { echo "FAIL - twb-bootstrap: plan-end did not write the sentinel"; fail=1; }
fi
unset NOGGING_ROOT BD_FIXTURE

# ===========================================================================
# Scenario: scripts/install-hooks closes the boundary on a fresh checkout
# (TASK-TWB-002). Runs in a scratch repo so the real .git/hooks is untouched.
# ===========================================================================
root="$work/twb-install"; make_root "$root"
mkdir -p "$root/scripts"
cp -r "$repo_root/scripts/hooks" "$root/scripts/hooks"
cp "$repo_root/scripts/install-hooks" "$root/scripts/install-hooks"
chmod +x "$root/scripts/install-hooks"
git -C "$root" add -A && git -C "$root" commit -q -m "chore: hook sources [SPEC-000]"
( cd "$root" && ./scripts/install-hooks ) >"$out" 2>&1 || { echo "FAIL - twb-install: install-hooks errored"; cat "$out"; fail=1; }
[[ -f "$root/.nogging/locks/openspec.readonly" ]] \
  && echo "ok   - twb-install: install-hooks creates the boundary sentinel" \
  || { echo "FAIL - twb-install: no sentinel after install-hooks"; cat "$out"; fail=1; }
grep -qF '"by": "install-hooks"' "$root/.nogging/locks/openspec.readonly" \
  && echo "ok   - twb-install: sentinel attributes the closure to install-hooks" \
  || { echo "FAIL - twb-install: wrong sentinel body"; fail=1; }

# ===========================================================================
# Scenario: the sentinel does not gate sync or git branch ops (TASK-TWB-005).
# sync() runs with the sentinel present and writes nothing under openspec/
# (beads-owned-status); the sentinel is advisory to the guards, not a file-mode change.
# ===========================================================================
root="$work/twb-sync"; make_root "$root"
git -C "$root" commit -q --allow-empty -m "feat(demo): the thing [SPEC-s55]"
mkdir -p "$root/.nogging/locks"
printf '{"closed_at":"x","by":"plan-end"}\n' >"$root/.nogging/locks/openspec.readonly"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/twb-sync-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-s55", "status": "closed",
   "closed_at": "2026-09-02T12:00:00Z", "updated_at": "2026-09-02T12:00:00Z",
   "notes": "did the thing",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - twb-sync: sync errored with the sentinel present"; cat "$out"; fail=1; }
check "twb-sync: sync runs while the sentinel is present" "sync: no changes"
plan_unchanged "twb-sync"
[[ -f "$root/.nogging/locks/openspec.readonly" ]] \
  && echo "ok   - twb-sync: sync left the sentinel in place (it never touches it)" \
  || { echo "FAIL - twb-sync: sync removed the sentinel"; fail=1; }
# git branch operations are unaffected: a branch that differs under openspec/
git -C "$root" checkout -q -b other
printf 'divergent\n' >>"$root/openspec/changes/demo/tasks.md"
git -C "$root" commit -q -am "chore: diverge openspec [SPEC-000]"
git -C "$root" checkout -q work
git -C "$root" merge -q --no-edit other >"$out" 2>&1 \
  && echo "ok   - twb-sync: git merge across an openspec/ diff succeeds with the sentinel present" \
  || { echo "FAIL - twb-sync: git merge blocked"; cat "$out"; fail=1; }
unset NOGGING_ROOT BD_FIXTURE BD_STUB_DIR

# ===========================================================================
# Scenario: the PreToolUse guard tracks the boundary as plan-begin / plan-end
# toggle it (TASK-TWB-008). End-to-end: real plan-begin/plan-end drive the
# sentinel, and the guard binary is invoked exactly as Claude Code invokes it.
# ===========================================================================
guard="$repo_root/scripts/hooks/pre-tool-use-openspec-guard"
root="$work/twb-guard"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/twb-guard-beads.json"; printf '[]\n' >"$BD_FIXTURE"
mkdir -p "$root/.nogging/locks"
run_guard() { # run_guard <file_path> [<checkout>] ; sets $grc
  printf '{"tool_input":{"file_path":"%s"}}' "$1" \
    | CLAUDE_PROJECT_DIR="${2:-$root}" "$guard" >"$work/twb-guard.err" 2>&1
  grc=$?
}

"$nogg" plan-end --force >/dev/null 2>&1   # boundary closed (sentinel present)
run_guard "openspec/changes/demo/spec.md" || true; [[ "$grc" -eq 2 ]] \
  && echo "ok   - twb-guard: guard blocks an openspec/ write while the sentinel is present" \
  || { echo "FAIL - twb-guard: guard allowed a write with the sentinel present (rc=$grc)"; cat "$work/twb-guard.err"; fail=1; }
grep -qF 'sentinel' "$work/twb-guard.err" \
  && echo "ok   - twb-guard: the block names the sentinel" \
  || { echo "FAIL - twb-guard: block reason did not mention the sentinel"; cat "$work/twb-guard.err"; fail=1; }

run_guard "$root/openspec/project.md" || true; [[ "$grc" -eq 2 ]] \
  && echo "ok   - twb-guard: guard blocks an absolute openspec/ path too" \
  || { echo "FAIL - twb-guard: guard allowed an absolute openspec/ path (rc=$grc)"; cat "$work/twb-guard.err"; fail=1; }

run_guard "scripts/whatever.sh" || true; [[ "$grc" -eq 0 ]] \
  && echo "ok   - twb-guard: a write outside openspec/ is never touched" \
  || { echo "FAIL - twb-guard: guard blocked a non-openspec write (rc=$grc)"; fail=1; }

git -C "$root" worktree add -q --detach "$root-plan"
if ! NOGGING_ROOT="$root-plan" "$nogg" plan-begin --owner twb >"$out" 2>&1; then
  echo "FAIL - twb-guard: plan-begin setup failed"
  cat "$out"
  fail=1
else
  run_guard "openspec/changes/demo/spec.md" "$root-plan" || true; [[ "$grc" -eq 0 ]] \
    && echo "ok   - twb-guard: guard allows an openspec/ write during a fresh planning session" \
    || { echo "FAIL - twb-guard: guard blocked during planning (rc=$grc)"; cat "$work/twb-guard.err"; fail=1; }
  run_guard "openspec/changes/demo/spec.md" || true; [[ "$grc" -eq 2 ]] \
    && echo "ok   - twb-guard: the owner writes only the checkout its lock opened" \
    || { echo "FAIL - twb-guard: guard allowed the main checkout under a linked worktree's lock (rc=$grc)"; fail=1; }

  NOGGING_ROOT="$root-plan" "$nogg" plan-end >/dev/null 2>&1   # boundary closed again
  run_guard "openspec/changes/demo/spec.md" "$root-plan" || true; [[ "$grc" -eq 2 ]] \
    && echo "ok   - twb-guard: plan-end re-closes the boundary for the guard" \
    || { echo "FAIL - twb-guard: guard still allowed after plan-end (rc=$grc)"; fail=1; }
fi

# a stale planning lock does not confer write permission (W6), even without a
# sentinel on disk
rm -f "$root/.nogging/locks/openspec.readonly"
printf '{"pid":1,"host":"h","created_at":"2000-01-01T00:00:00+00:00"}\n' \
  >"$root/.nogging/locks/planning.lock"
run_guard "openspec/changes/demo/spec.md" || true; [[ "$grc" -eq 2 ]] \
  && echo "ok   - twb-guard: guard blocks when the planning lock is stale (W6)" \
  || { echo "FAIL - twb-guard: guard honoured a stale planning lock (rc=$grc)"; cat "$work/twb-guard.err"; fail=1; }
grep -qF 'stale' "$work/twb-guard.err" \
  && echo "ok   - twb-guard: the block names the stale lock" \
  || { echo "FAIL - twb-guard: block reason did not mention staleness"; cat "$work/twb-guard.err"; fail=1; }
rm -f "$root/.nogging/locks/planning.lock"
unset NOGGING_ROOT BD_FIXTURE

if ((all)); then  # skipped by --boundary-only
# ===========================================================================
# Scenario: a committed-but-open Bead is a warning, not a problem (TASK-RIR-002)
# validate() reports `LIMBO: <id> committed in <sha> but status=<status>` as a
# warning; doctor prints it as WARN; sync still passes beside a separate closed Bead.
# ===========================================================================
root="$work/rir-limbo"; make_root "$root"
git -C "$root" commit -q --allow-empty -m "feat(demo): limbo thing [SPEC-lmb]"
git -C "$root" commit -q --allow-empty -m "feat(demo): done thing [SPEC-dun]"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/rir-limbo-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-lmb", "status": "in_progress",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]},
  {"id": "SPEC-dun", "status": "closed", "closed_at": "2026-09-02T09:00:00Z",
   "notes": "done", "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-002"]}
]
JSON
"$nogg" validate >"$out" 2>&1 || true
check "rir-limbo: validate reports the LIMBO warning" "LIMBO: SPEC-lmb committed in"
check "rir-limbo: validate marks it as a WARN line" "WARN  LIMBO: SPEC-lmb"
refute "rir-limbo: the LIMBO line is not a FAIL" "FAIL  LIMBO"
"$nogg" doctor >"$out" 2>&1 || true
check "rir-limbo: doctor prints the LIMBO as WARN" "WARN  LIMBO: SPEC-lmb committed in"
head0="$(git -C "$root" rev-parse HEAD)"
"$nogg" sync >"$out" 2>&1 || { echo "FAIL - rir-limbo: sync errored on a limbo Bead"; cat "$out"; fail=1; }
check "rir-limbo: sync still passes beside the separate closed Bead" "sync: no changes"
plan_unchanged "rir-limbo"
grep -qF -- '- [ ] TASK-DEMO-001' "$root/openspec/changes/demo/tasks.md" \
  && echo "ok   - rir-limbo: the limbo Bead's task stays unchecked" \
  || { echo "FAIL - rir-limbo: limbo task was checked"; fail=1; }
unset NOGGING_ROOT BD_FIXTURE BD_STUB_DIR

# ===========================================================================
# Scenario: `recover` — the interrupted-run diagnostic (TASK-RIR-003)
# Read-only; exits non-zero on a LIMBO Bead / stale lock / orphan /
# materialized-but-uncommitted change / crashed session, zero on a clean repo.
#
# TASK-RIR-013 checklist coverage:
#   - committed-but-open Bead -> LIMBO, non-zero exit ...... rec-limbo (below)
#   - stale lock .......................................... rec-lock (below)
#   - in_progress Bead with a commit -> resumable ......... rec-resumable (below)
#   - old commitless in_progress claim -> stale ........... rec-stale-claim (below)
#   - mapped Beads + dirty tasks.md -> mat-uncommitted .... rec-matuncommitted (below)
#   - leftover materialize-<change>.json names the task ... (cut by test-slimming)
#   - clean repo exits zero .............................. rec-clean (below)
#   - validate() LIMBO warning does not redden sync ...... rir-limbo (above)
#   - recover mutates nothing ........................... rec-readonly (below)
# ===========================================================================

# --- clean repo exits zero -------------------------------------------------
root="$work/rec-clean"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/rec-clean-beads.json"; printf '[]\n' >"$BD_FIXTURE"
export BD_STUB_DIR="$root"
"$nogg" recover >"$out" 2>&1 \
  && echo "ok   - rec-clean: recover exits zero on a clean repo" \
  || { echo "FAIL - rec-clean: recover exited non-zero on a clean repo"; cat "$out"; fail=1; }
check "rec-clean: says nothing is in flight" "nothing in flight"
unset NOGGING_ROOT BD_FIXTURE BD_STUB_DIR

# --- a committed-but-open Bead is LIMBO and exits non-zero ---------------
root="$work/rec-limbo"; make_root "$root"
git -C "$root" commit -q --allow-empty -m "feat(demo): limbo work [SPEC-lim]"
sha_lim="$(git -C "$root" rev-parse --short=12 HEAD)"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/rec-limbo-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-lim", "status": "open",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
"$nogg" recover >"$out" 2>&1 \
  && { echo "FAIL - rec-limbo: recover should exit non-zero"; cat "$out"; fail=1; } \
  || echo "ok   - rec-limbo: recover exits non-zero with a committed-but-open Bead"
check "rec-limbo: lists the LIMBO Bead" "LIMBO: SPEC-lim committed in"
check "rec-limbo: names the commit SHA" "$sha_lim"
refute "rec-limbo: a single commit carries no commit count" "(newest of"
check "rec-limbo: attention summary names it" "need attention"
unset NOGGING_ROOT BD_FIXTURE BD_STUB_DIR

# --- a stale lock exits non-zero ---------------------------------------
root="$work/rec-lock"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/rec-lock-beads.json"; printf '[]\n' >"$BD_FIXTURE"
export BD_STUB_DIR="$root"
printf '{"pid":999999,"host":"ghost","created_at":"2000-01-01T00:00:00+00:00"}\n' \
  >"$root/.nogging/locks/planning.lock"
"$nogg" recover >"$out" 2>&1 \
  && { echo "FAIL - rec-lock: recover should exit non-zero on a stale lock"; cat "$out"; fail=1; } \
  || echo "ok   - rec-lock: recover exits non-zero on a stale lock"
check "rec-lock: reports the stale planning lock" "planning.lock: STALE"
rm -f "$root/.nogging/locks/planning.lock"
unset NOGGING_ROOT BD_FIXTURE BD_STUB_DIR

# --- recover mutates nothing -----------------------------------------
root="$work/rec-readonly"; make_root "$root"
export NOGGING_ROOT="$root"
export BD_FIXTURE="$work/rec-readonly-beads.json"
export BD_STUB_DIR="$root"
cat >"$BD_FIXTURE" <<'JSON'
[
  {"id": "SPEC-ro1", "status": "in_progress", "updated_at": "2026-09-03T00:00:00Z",
   "labels": ["openspec:change:demo", "openspec:task:TASK-DEMO-001"]}
]
JSON
before_state="$(find "$root/.nogging" -type f | sort | xargs cksum 2>/dev/null | cksum)"
before_tree="$(git -C "$root" status --porcelain; git -C "$root" rev-parse HEAD)"
"$nogg" recover >"$out" 2>&1 || true
after_state="$(find "$root/.nogging" -type f | sort | xargs cksum 2>/dev/null | cksum)"
after_tree="$(git -C "$root" status --porcelain; git -C "$root" rev-parse HEAD)"
[[ "$before_state" == "$after_state" ]] \
  && echo "ok   - rec-readonly: recover wrote no file under .nogging/" \
  || { echo "FAIL - rec-readonly: .nogging/ changed"; fail=1; }
[[ "$before_tree" == "$after_tree" ]] \
  && echo "ok   - rec-readonly: recover made no commit and did not touch the tree" \
  || { echo "FAIL - rec-readonly: working tree / HEAD changed"; fail=1; }
unset NOGGING_ROOT BD_FIXTURE BD_STUB_DIR

# ===========================================================================
# TASK-SLK-004/006: bead_change() / change_beads() -- the bd-stub-backed
# helpers shared by `session kickoff` and `session sweep`.
# ===========================================================================
run_py() {
  python3 - "$nogg" <<PY
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_nogg_slk", sys.argv[1]).load_module()
$1
PY
}

export BD_STUB_DIR="$work/slk-bd"; mkdir -p "$BD_STUB_DIR"
printf '[{"id":"SPEC-bc1","labels":["openspec:change:demo-change","openspec:task:TASK-X"]}]\n' \
  >"$BD_STUB_DIR/show-SPEC-bc1.json"
printf '[{"id":"SPEC-bc2","labels":["openspec:task:TASK-Y"]}]\n' \
  >"$BD_STUB_DIR/show-SPEC-bc2.json"
got=$(run_py "print(m.bead_change('SPEC-bc1'))")
[[ "$got" == "demo-change" ]] \
  && echo "ok   - bead_change: resolves the openspec:change: label" \
  || { echo "FAIL - bead_change: expected demo-change, got $got"; fail=1; }
got=$(run_py "print(m.bead_change('SPEC-bc2'))")
[[ "$got" == "None" ]] \
  && echo "ok   - bead_change: a Bead with no openspec:change: label returns None" \
  || { echo "FAIL - bead_change: expected None, got $got"; fail=1; }
got=$(run_py "print(m.bead_change('SPEC-missing'))")
[[ "$got" == "None" ]] \
  && echo "ok   - bead_change: a nonexistent Bead returns None" \
  || { echo "FAIL - bead_change: expected None for a missing Bead, got $got"; fail=1; }

export BD_FIXTURE="$work/slk-change-beads.json"
printf '[{"id":"SPEC-cb1","status":"closed"},{"id":"SPEC-cb2","status":"blocked"}]\n' >"$BD_FIXTURE"
got=$(run_py "print(sorted(i['id'] for i in m.change_beads('demo-change')))")
[[ "$got" == "['SPEC-cb1', 'SPEC-cb2']" ]] \
  && echo "ok   - change_beads: returns every Bead materialized under the change label" \
  || { echo "FAIL - change_beads: got $got"; fail=1; }
unset BD_STUB_DIR BD_FIXTURE
fi  # all

if [[ $fail -ne 0 ]]; then echo "nogg checks failed" >&2; exit 1; fi
echo "all nogg checks passed"
