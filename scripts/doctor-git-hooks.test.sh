#!/usr/bin/env bash
# TASK-AIW-002: doctor's read-only Git hooks diagnostic. Small: the pure
# classification from given hook contents and layouts. Medium: temporary
# repositories in the three layouts scripts/install-hooks distinguishes, read
# by the same diagnostic `doctor` runs (at most two `git` processes, no hook
# file changed), and `doctor` itself with and without hooks (same exit code).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
source "$here/lib/test-fixture-config.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

python3 - "$here/nogg" <<'PY' || fail=1
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("nogg_git_hooks", sys.argv[1]).load_module()
fails = 0
def check(cond, msg):
    global fails
    print(("ok   - " if cond else "FAIL - ") + msg)
    if not cond: fails += 1
d = m.doctor_module_cli()
names = d.GIT_HOOK_NAMES
ref = {n: f"#!/bin/sh\necho {n}\n" for n in names}
block = d.NOGG_HOOK_BLOCK_BEGIN + "\nrun\n# --- END NOGGING HOOK ---\n"
beads = "#!/usr/bin/env sh\n# --- BEGIN BEADS INTEGRATION v1 ---\nbd\n# --- END BEADS INTEGRATION v1 ---\n"
c = lambda *a: d.classify_git_hooks(m.DOCTOR_HOST, *a)
w, n = c("default", "/h", {}, ref)
check(len(w) == 1 and all(x in w[0] for x in names) and "./scripts/install-hooks" in w[0] and not n,
      "missing hooks: one WARN naming all four and ./scripts/install-hooks")
check(c("default", "/h", dict(ref), ref) == ([], []), "current copies: nothing")
w, n = c("default", "/h", dict(ref, **{"pre-push": "edited"}), ref)
check(not w and len(n) == 1 and "pre-push" in n[0] and "pre-commit" not in n[0], "a differing copy: a NOTE naming it")
composed = {x: beads + block for x in names}
check(c("beads", "/b", composed, ref) == ([], []), "composed with the block, untracked: nothing")
w, n = c("beads", "/b", dict(composed, **{"commit-msg": beads}), ref)
check(len(w) == 1 and "commit-msg" in w[0] and "pre-commit" not in w[0] and not n,
      "composed without the block: a WARN naming it")
w, n = c("beads", "/b", dict(composed, **{"commit-msg": beads}), ref, {"commit-msg": beads, "pre-commit": beads})
check(len(w) == 1 and len(n) == 1 and "tracked" in n[0] and ".beads/hooks/pre-commit" in n[0]
      and "commit-msg" not in n[0] and "commit the composed hooks" in n[0],
      "a tracked composed file differing from its committed version: the tracked NOTE")
check(c("beads", "/b", composed, ref, composed) == ([], []), "committed composed hooks: nothing")
w, n = c("other", "/x/.githooks", {x: "#!/bin/sh\n" for x in names}, ref)
check(len(w) == 1 and "/x/.githooks" in w[0] and "docs/installation.md" in w[0], "another path without the block: WARN naming the path")
check(c("other", "/x", composed, ref) == ([], []), "another path with the block: nothing")
sys.exit(1 if fails else 0)
PY

# Medium: real repositories, read through git_hooks_diagnostics().
mkrepo() { git init -q -b develop "$1"; mkdir -p "$1/scripts"; cp -r "$repo_root/scripts/hooks" "$1/scripts/hooks"
  cp "$repo_root/scripts/install-hooks" "$1/scripts/install-hooks"; mkdir -p "$1/.nogging/locks"; : >"$1/.nogging/locks/openspec.readonly"
  copy_host_config "$repo_root/.nogging/config.json" "$1/.nogging/config.json"
  git -C "$1" -c user.name=t -c user.email=t@e commit -q --allow-empty -m init; }
gitlog="$work/git.log"; mkdir -p "$work/bin"
cat >"$work/bin/git" <<EOF
#!/bin/sh
printf 'git %s\n' "\$*" >>"$gitlog"
exec $(command -v git) "\$@"
EOF
chmod +x "$work/bin/git"
diag() {  # diag <repo> -> stdout: W:/N: lines
  (cd "$1" && NOGGING_ROOT="$1" PATH="$work/bin:$PATH" python3 - "$here/nogg" "$gitlog" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("nogg_git_hooks_m", sys.argv[1]).load_module()
open(sys.argv[2], "w").close()   # count only the diagnostic's own git processes
w, n = m.doctor_module_cli().git_hooks_diagnostics(m.DOCTOR_HOST)
for x in w: print("W:" + x)
for x in n: print("N:" + x)
PY
  )
  local g; g=$(grep -c '^git ' "$gitlog" || true)
  (( g <= 2 )) || bad "the diagnostic ran $g git processes"
}
sums() { { find "$1/.git/hooks" "$1/.beads" "$1/.githooks" -type f 2>/dev/null || true; } | sort | xargs -r sha256sum; }

r="$work/d"; mkrepo "$r"
before=$(sums "$r"); out=$(diag "$r"); [[ "$(sums "$r")" == "$before" ]] || bad "no hooks: a file changed"
[[ $(grep -c '^W:' <<<"$out") == 1 ]] && grep -q 'pre-commit, commit-msg, pre-push, pre-rebase.*\./scripts/install-hooks' <<<"$out" \
  && ok "no hooks: one WARN naming the four and ./scripts/install-hooks" || bad "no hooks: $out"
(cd "$r" && ./scripts/install-hooks >/dev/null)
out=$(diag "$r"); [[ -z "$out" ]] && ok "after install-hooks: no line" || bad "after install-hooks: $out"
echo '# edited' >>"$r/.git/hooks/pre-push"
before=$(sums "$r"); out=$(diag "$r"); [[ "$(sums "$r")" == "$before" ]] || bad "edited: a file changed"
[[ "$out" == N:*pre-push* ]] && ok "an edited hook: a NOTE naming it" || bad "edited: $out"

r="$work/b"; mkrepo "$r"; mkdir -p "$r/.beads/hooks"
for n in pre-commit commit-msg pre-push pre-rebase; do
  printf '#!/usr/bin/env sh\n# --- BEGIN BEADS INTEGRATION v1 ---\nexit 0\n# --- END BEADS INTEGRATION v1 ---\n' >"$r/.beads/hooks/$n"
  chmod +x "$r/.beads/hooks/$n"
done
git -C "$r" config core.hooksPath .beads/hooks
(cd "$r" && ./scripts/install-hooks >/dev/null)
out=$(diag "$r"); [[ -z "$out" ]] && ok "composed untracked .beads/hooks: no line" || bad "composed: $out"
git -C "$r" add .beads/hooks && git -C "$r" -c user.name=t -c user.email=t@e commit -q --no-verify -m 'chore: hooks'
out=$(diag "$r"); [[ -z "$out" ]] && ok "composed and committed: no line" || bad "committed: $out"
# Commit the Beads-only versions, then compose again and restore one of them.
for n in pre-commit commit-msg pre-push pre-rebase; do
  printf '#!/usr/bin/env sh\n# --- BEGIN BEADS INTEGRATION v1 ---\nexit 0\n# --- END BEADS INTEGRATION v1 ---\n' >"$r/.beads/hooks/$n"
done
git -C "$r" -c user.name=t -c user.email=t@e commit -q --no-verify -am 'chore: beads only'
(cd "$r" && ./scripts/install-hooks >/dev/null)
git -C "$r" checkout -q -- .beads/hooks/commit-msg
before=$(sums "$r"); out=$(diag "$r"); [[ "$(sums "$r")" == "$before" ]] || bad "restored: a file changed"
grep -q '^W:.*commit-msg' <<<"$out" && ! grep -q '^W:.*pre-commit' <<<"$out" && grep -q '^N:.*tracked .beads/hooks/pre-commit.*commit the composed hooks' <<<"$out" \
  && ok "one hook restored to its committed Beads-only version: WARN naming it and the tracked NOTE" || bad "restored: $out"

r="$work/o"; mkrepo "$r"; mkdir -p "$r/.githooks"; printf '#!/bin/sh\n' >"$r/.githooks/pre-commit"
git -C "$r" config core.hooksPath .githooks
before=$(sums "$r"); out=$(diag "$r"); [[ "$(sums "$r")" == "$before" ]] || bad "other: a file changed"
grep -q "^W:.*core.hooksPath $r/.githooks.*docs/installation.md" <<<"$out" && ok "another path without the block: WARN naming it" || bad "other: $out"
for n in pre-commit commit-msg pre-push pre-rebase; do printf '#!/bin/sh\n# --- BEGIN NOGGING HOOK v1 ---\n' >"$r/.githooks/$n"; done
out=$(diag "$r"); [[ -z "$out" ]] && ok "another path with the block: no line" || bad "other with block: $out"

# doctor itself: the hooks change no exit code.
code() { (cd "$1" && NOGGING_ROOT="$1" python3 "$here/nogg" doctor >"$work/doc.out" 2>&1); echo $?; }
r="$work/x"; mkrepo "$r"
c1=$(code "$r"); grep -q '^WARN  git hooks: .*pre-commit, commit-msg, pre-push, pre-rebase' "$work/doc.out" \
  && ok "doctor prints the WARN" || bad "doctor misses the WARN"
(cd "$r" && ./scripts/install-hooks >/dev/null)
c2=$(code "$r"); ! grep -q 'git hooks' "$work/doc.out" && [[ "$c1" == "$c2" ]] \
  && ok "doctor with hooks installed: no line, same exit code ($c1)" || bad "doctor exit $c1 vs $c2"
exit "$fail"
