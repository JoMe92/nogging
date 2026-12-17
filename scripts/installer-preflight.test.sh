#!/usr/bin/env bash
# Cut to the keep list by test-slimming TASK-TSL-008: a probe that hangs is
# bounded, and one refusal (a missing required tool is named, install still exits 0).
# Installer preflight (bin/lib/preflight.js): advisory host check run first by
# init and update. Tools are PATH stubs in a temporary directory; no network, no
# bd/Dolt, no tmux server, no real systemctl.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
cli="$root/bin/cli.js"

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - skipped (node not installed)"
  echo "all installer preflight checks passed"
  exit 0
fi
node_bin=$(command -v node)
real_git=$(command -v git)

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# stub <bin-dir> <name> <body...>: an executable that runs the given shell body.
stub() {
  local dir="$1" name="$2"; shift 2
  printf '#!/usr/bin/env bash\n%s\n' "$*" >"$dir/$name"
  chmod +x "$dir/$name"
}

# A PATH directory holding only what init needs plus version stubs for every
# preflight tool, so the host's own tools never leak into the result.
make_bin() { # <dir>
  local dir="$1" t
  mkdir -p "$dir"
  for t in bash env sleep cat dirname chmod mkdir; do
    ln -s "$(command -v "$t")" "$dir/$t"
  done
  stub "$dir" git "if [ \"\${1:-}\" = --version ]; then echo 'git version 2.40.0'; else exec '$real_git' \"\$@\"; fi"
  stub "$dir" python3 "echo 'Python 3.11.2'"
  stub "$dir" openspec "echo '1.13.2'"
  stub "$dir" bd "echo 'bd version 1.2.2 (abc)'"
  stub "$dir" dolt "echo 'dolt version 2.3.1'"
  stub "$dir" tmux "echo 'tmux 3.4'"
  stub "$dir" systemctl "exit 99"
  stub "$dir" claude "exit 99"
  stub "$dir" codex "exit 99"
}

new_repo() { # <dir>; every case uses the basename "repo" because it is written into files
  mkdir -p "$1"
  "$real_git" -C "$1" init -q
}

run() { # <repo> <bin-dir> <args...>; stdout+stderr to $out, status to $status
  local repo="$1" bin="$2"; shift 2
  status=0
  out=$(cd "$repo" && PATH="$bin" NOGG_PREFLIGHT_TIMEOUT_MS=500 "$node_bin" "$cli" "$@" 2>&1) || status=$?
}

manifest() { # <repo>: sorted per-file hashes; the repo path (rendered into units) is normalised
  local f
  (cd "$1" && find . -type f -not -path './.git/*' | sort | while IFS= read -r f; do
    printf '%s  %s\n' "$(sed "s|$1|@REPO@|g" "$f" | sha256sum | cut -d' ' -f1)" "$f"
  done)
}

# --- openspec missing -------------------------------------------------------
miss_bin="$work/miss-bin"; make_bin "$miss_bin"; rm "$miss_bin/openspec"
miss_repo="$work/miss/repo"; new_repo "$miss_repo"
run "$miss_repo" "$miss_bin" init --no-beads
check "openspec missing: exits 0" test "$status" -eq 0
check "openspec missing: named with the npm hint" \
  grep -Fq 'MISSING OpenSpec CLI (need >= 1.11) — fix: npm install -g @fission-ai/openspec@1.11' <<<"$out"

# --- a probe that hangs -----------------------------------------------------
slow_bin="$work/slow-bin"; make_bin "$slow_bin"
stub "$slow_bin" dolt "sleep 30"
slow_repo="$work/slow/repo"; new_repo "$slow_repo"
start=$SECONDS
run "$slow_repo" "$slow_bin" init --no-beads
check "hanging probe: returns well within the sleep" test $((SECONDS - start)) -lt 20
check "hanging probe: exits 0" test "$status" -eq 0
check "hanging probe: reported UNKNOWN" grep -Fq 'UNKNOWN Dolt (no answer within 500 ms' <<<"$out"

# --- the Node floor is 22 -----------------------------------------------------
node_floor=$("$node_bin" -e '
  const { buildTable, atLeast } = require(process.argv[1]);
  const row = buildTable("1.0.0").required.find(r => r.name === "Node.js");
  const v = ver => (atLeast(ver, row.min) ? "ok" : "refused") + " " + ver;
  console.log(["20.19.0", "18.20.0", "22.0.0", "24.1.0"].map(v).join(","));
  console.log(/upgrade Node/.test(row.hint) ? "hint" : "nohint");
' "$root/bin/lib/preflight.js")
check "node floor: refuses 20 and 18, accepts 22 and 24" \
  grep -Fxq 'refused 20.19.0,refused 18.20.0,ok 22.0.0,ok 24.1.0' <<<"$node_floor"
check "node floor: refusal carries the upgrade hint" grep -Fxq hint <<<"$node_floor"

if [ "$fail" -ne 0 ]; then
  echo "installer preflight checks failed" >&2
  exit 1
fi
echo "all installer preflight checks passed"
