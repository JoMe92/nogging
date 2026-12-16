#!/usr/bin/env bash
# TASK-AIN-002: `doctor` and `recover` read worktree integrity once per call, resolve the
# upstream tree once per repository, cost one status per clean worktree, skip
# `.nogging/state` in the installer-leftover scan and decode the session store once.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
scratch=$(mktemp -d)
trap 'rm -r "$scratch"' EXIT
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
git init --bare -q "$scratch/origin.git"
git init -q -b develop "$scratch/seed"
cd "$scratch/seed"
git config user.name Fixture; git config user.email fixture@example.invalid
printf 'base\n' > code.txt; printf 'base\n' > own.txt
git add . && git commit -qm seed
git remote add origin "$scratch/origin.git"; git push -qu origin develop
for n in clean1 clean2 half mixed dirty; do git worktree add -q -b "feat/$n" "$scratch/$n" HEAD; done
printf 'upstream\n' > code.txt; git commit -qam upstream; git push -q origin develop
for n in clean1 clean2 half mixed dirty; do git -C "$scratch/$n" fetch -q origin; done
printf 'upstream\n' > "$scratch/half/code.txt"
printf 'upstream\n' > "$scratch/mixed/code.txt"; printf 'mine\n' > "$scratch/mixed/own.txt"
printf 'mine\n' > "$scratch/dirty/own.txt"
export NOGGING_ROOT="$root"
python3 - "$scratch" <<'PY'
import importlib.machinery, json, os, pathlib, subprocess, sys
m = importlib.machinery.SourceFileLoader('nogg_read_once',
    str(pathlib.Path(os.environ['NOGGING_ROOT']) / 'scripts/nogg')).load_module()
scratch = pathlib.Path(sys.argv[1])
fails = 0
def check(cond, msg):
    global fails
    print(("ok   - " if cond else "FAIL - ") + msg)
    if not cond: fails += 1
m.ROOT = scratch / "seed"
m.STATE = m.ROOT / ".nogging/state"
m.WORKTREE_STATE = m.STATE / "worktrees"
m.WORKTREE_STATE.mkdir(parents=True)
names = ["clean1", "half", "mixed", "dirty", "clean2"]
for i, n in enumerate(names):
    (m.WORKTREE_STATE / f"implementation--{i}-{n}.json").write_text(json.dumps(
        {"kind": "implementation", "path": str(scratch / n), "branch": f"feat/{n}"}))
m.bead_owners = lambda: {}
baseline = m.worktree_integrity_diagnostics()   # outside a scope: the plain reading

calls = []
real_run = subprocess.run
def counting(args, *a, **k):
    if args and args[0] == "git": calls.append(list(args))
    return real_run(args, *a, **k)
m.subprocess.run = counting
with m.call_reads():
    first = m.worktree_integrity_diagnostics()
    first[0].append("changed")
    second = m.worktree_integrity_diagnostics()   # the `recover` section of `doctor`
m.subprocess.run = real_run
check(first[0][:-1] == baseline[0] and first[1] == baseline[1], "The lines and attention match the plain reading")
check(second == baseline, "The second reader gets the same lines, untouched by the first caller")
order = [line.split()[1].rstrip(":") for line in baseline[0]]
check(order == ["half", "mixed"], f"Lines come in record order: {order}")
upstream = [c for c in calls if "--verify" in c]
check(len(upstream) == 1, f"The upstream tree is resolved once: {len(upstream)}")
for n in names:
    status = [c for c in calls if c[2] == str(scratch / n) and "status" in c]
    check(len(status) == 1, f"{n} status read once in the call")
for n in ("clean1", "clean2"):
    own = [c for c in calls if c[2] == str(scratch / n) and "--verify" not in c]
    check(len(own) == 1, f"A clean worktree {n} costs one status: {own}")

leftovers = scratch / "leftovers"
for rel in (".nogging/state/x.orig", "scripts/nogg.nogging-new", "docs/a.md.orig", ".nogging/b.orig"):
    (leftovers / rel).parent.mkdir(parents=True, exist_ok=True)
    (leftovers / rel).write_text("x\n")
m.ROOT = leftovers
pending, backups = m.doctor_module_cli().installer_artifacts(m.DOCTOR_HOST)
check(pending == ["scripts/nogg.nogging-new"], f"Pending leftovers outside the state: {pending}")
check(backups == [".nogging/b.orig", "docs/a.md.orig"], f"Backups skip .nogging/state: {backups}")

store = scratch / "sessions"; store.mkdir()
(store / "s1.json").write_text(json.dumps({"name": "s1", "bead_id": "SPEC-1", "state": "running"}))
reads = []
real = m._session_records_read
m._session_records_read = lambda d: (reads.append(1), real(d))[1]
with m.call_reads():
    a = m.session_records(store); a[0][1]["state"] = "changed"
    b = m.session_records(store)
check(len(reads) == 1, f"The session store is decoded once per call: {len(reads)}")
check(b[0][1]["state"] == "running", "A caller's change to its copy does not reach a later caller")
sys.exit(1 if fails else 0)
PY
