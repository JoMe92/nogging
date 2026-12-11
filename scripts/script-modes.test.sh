#!/usr/bin/env bash
# Every tracked script under scripts/ (a `#!` first line) and every *.test.sh is
# tracked executable: Git mode 100755, so an installed or checked-out copy keeps
# its executable bit. The check is `check_modes <repo>`; the first case feeds it
# a temporary repository with one 100644 script, the second runs it on this one.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)

# Prints "<path>" for each tracked scripts/ file that needs 100755 and has 100644.
check_modes() {
  local repo=$1 mode sha stage path first
  while IFS=$'\t' read -r meta path; do
    read -r mode sha stage <<<"$meta"
    [ "$mode" = 100644 ] || continue
    case "$path" in
      scripts/*.test.sh|scripts/*/*.test.sh) echo "$path"; continue ;;
      scripts/*) ;;
      *) continue ;;
    esac
    first=$(git -C "$repo" cat-file blob "$sha" | head -c 2 || true)
    [ "$first" = '#!' ] && echo "$path"
  done < <(git -C "$repo" ls-files -s -- scripts)
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git init -q "$work/repo"
mkdir -p "$work/repo/scripts/hooks"
printf '#!/usr/bin/env bash\ntrue\n' > "$work/repo/scripts/hooks/guard"
printf '#!/usr/bin/env bash\ntrue\n' > "$work/repo/scripts/ok.test.sh"
printf 'plain data\n' > "$work/repo/scripts/data.txt"
chmod +x "$work/repo/scripts/ok.test.sh"
git -C "$work/repo" add -A
git -C "$work/repo" update-index --chmod=-x scripts/hooks/guard
out=$(check_modes "$work/repo")
[ "$out" = "scripts/hooks/guard" ] || { echo "FAIL: expected only scripts/hooks/guard, got: $out" >&2; exit 1; }
echo "ok - a non-executable script is caught and named"

out=$(check_modes "$here")
[ -z "$out" ] || { echo "FAIL: tracked scripts with mode 100644:" >&2; echo "$out" >&2; exit 1; }
[ "$(git -C "$here" ls-files -s -- scripts/hooks/agy-guard | cut -d' ' -f1)" = 100755 ] \
  || { echo "FAIL: scripts/hooks/agy-guard is not 100755" >&2; exit 1; }
echo "ok - the repository passes"
