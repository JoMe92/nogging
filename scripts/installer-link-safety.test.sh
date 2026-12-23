#!/usr/bin/env bash
# The installer leaves a path alone when a link would send it outside the repository
# (installer-link-safety TASK-ILS-001, design Decisions 1 to 3). Every link points into a
# temporary directory. Offline: no tracker, no hooks, no systemd.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
cli="$root/bin/cli.js"

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - link checks skipped (node not installed)"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
flags=(--no-beads --no-hooks --no-systemd)
n=0
new_repo() { # sets $repo and $outside, both fresh and under $work
  n=$((n + 1))
  repo="$work/r$n/repo"; outside="$work/r$n/outside"
  mkdir -p "$repo" "$outside"
  git -C "$repo" init -q
  git -C "$repo" -c user.name=Test -c user.email=test@test.local commit --allow-empty -qm init
}
run() { # <args...>, run in $repo; output to $out, status to $status
  status=0
  out=$(cd "$repo" && NOGG_PREFLIGHT_TIMEOUT_MS=500 node "$cli" "$@" 2>&1) || status=$?
}
link_out() { # <rel> <content>: <rel> in the repository as a link to a file outside it
  mkdir -p "$(dirname "$repo/$1")"
  printf '%s' "$2" >"$outside/target"
  ln -s "$outside/target" "$repo/$1"
}
warned() { # a warning names <rel> and says it was left unchanged
  grep -F "$1" <<<"$out" | grep -q 'left it unchanged'
}
manifest_has() { # <rel>: the install manifest records <rel>
  [[ -f "$repo/.nogging/installed-manifest.json" ]] && grep -Fq "\"$1\"" "$repo/.nogging/installed-manifest.json"
}
outside_listing() { (cd "$outside" && find . | LC_ALL=C sort); }

# "A linked file outside the repository is not written"
for rel in t3.json .codex/hooks.json .agents/hooks.json .gitignore scripts/nogg; do
  new_repo
  case $rel in *.json) body='{"keep":1}'$'\n' ;; *) body='keep me'$'\n' ;; esac
  link_out "$rel" "$body"
  run init "${flags[@]}"
  check "$rel outside link: exits 0" test "$status" -eq 0
  check "$rel outside link: the outside file is byte-identical" test "$(cat "$outside/target"; echo x)" = "${body}x"
  check "$rel outside link: the link is still a link" test -L "$repo/$rel"
  check "$rel outside link: the run warns with the path" warned "$rel"
  check "$rel outside link: the outside directory gained nothing" test "$(outside_listing)" = $'.\n./target'
  check "$rel outside link: no manifest entry" bash -c '! { [[ -f "$1/.nogging/installed-manifest.json" ]] && grep -Fq "\"$2\"" "$1/.nogging/installed-manifest.json"; }' _ "$repo" "$rel"
done

# "A dangling link is not created through"
for rel in t3.json .gitignore scripts/nogg; do
  new_repo
  mkdir -p "$(dirname "$repo/$rel")"
  ln -s "$outside/missing" "$repo/$rel"
  run init "${flags[@]}"
  check "$rel dangling link: exits 0" test "$status" -eq 0
  check "$rel dangling link: nothing is created at its target" test ! -e "$outside/missing" -a ! -L "$outside/missing"
  check "$rel dangling link: the run warns with the path" warned "$rel"
done

# "A link loop is treated like a dangling link"
new_repo
ln -s loop-b "$repo/t3.json"; ln -s t3.json "$repo/loop-b"
run init "${flags[@]}"
check "link loop: exits 0" test "$status" -eq 0
check "link loop: the run warns with the path" warned t3.json

# "A linked parent directory outside the repository"
new_repo
mkdir -p "$repo/.claude"; ln -s "$outside" "$repo/.claude/skills"
run init "${flags[@]}"
check "linked .claude/skills: exits 0" test "$status" -eq 0
check "linked .claude/skills: the outside directory receives nothing" test -z "$(outside_listing | sed '1d')"
check "linked .claude/skills: the run warns with the path" warned .claude/skills
check "linked .claude/skills: no manifest entry under it" bash -c '! grep -Fq ".claude/skills/" "$1/.nogging/installed-manifest.json"' _ "$repo"

# "The by-products of a refused path are not written either"
new_repo
link_out scripts/nogg 'outside script'$'\n'
run init "${flags[@]}"; run update "${flags[@]}"; run update --force "${flags[@]}"
check "linked managed file: no .nogging-new and no .orig, in the repository or outside" \
  bash -c '[[ ! -e "$1/scripts/nogg.nogging-new" && ! -e "$1/scripts/nogg.orig" ]] && [[ "$(cat "$2/target")" == "outside script" ]]' _ "$repo" "$outside"
check "linked managed file: the outside directory gained nothing" test "$(outside_listing)" = $'.\n./target'
new_repo
run init "${flags[@]}"
printf '# local edit\n' >>"$repo/scripts/nogg"
printf 'outside note\n' >"$outside/note"
ln -s "$outside/note" "$repo/scripts/nogg.nogging-new"
run update "${flags[@]}"
check "linked .nogging-new: exits 0" test "$status" -eq 0
check "linked .nogging-new: the outside file is byte-identical" test "$(cat "$outside/note")" = "outside note"
check "linked .nogging-new: the run warns with the path" warned scripts/nogg.nogging-new
rm "$repo/scripts/nogg.nogging-new"
ln -s "$outside/note" "$repo/scripts/nogg.orig"
run update --force "${flags[@]}"
check "linked .orig: the outside file is byte-identical" test "$(cat "$outside/note")" = "outside note"
check "linked .orig: the run warns with the path" warned scripts/nogg.orig

# "A dry run reports the same refusal"
new_repo
link_out t3.json '{"keep":1}'$'\n'
run init --dry-run "${flags[@]}"
check "dry run: exits 0" test "$status" -eq 0
check "dry run: the run warns with the path" warned t3.json
check "dry run: the outside file is byte-identical" test "$(cat "$outside/target")" = '{"keep":1}'

# "A link that stays inside the repository still works"
new_repo
mkdir -p "$repo/.claude" "$repo/shared-skills"; ln -s ../shared-skills "$repo/.claude/skills"
run init "${flags[@]}"
check "in-repository directory link: exits 0" test "$status" -eq 0
check "in-repository directory link: the files install through it" test -f "$repo/shared-skills/nogging-planning/SKILL.md"
check "in-repository directory link: no warning about it" bash -c '! grep -Fq "left it unchanged" <<<"$1"' _ "$out"
check "in-repository directory link: the link is kept" test -L "$repo/.claude/skills"
check "in-repository directory link: the files are in the manifest" manifest_has .claude/skills/nogging-planning/SKILL.md
new_repo
mv "$repo" "$repo.real"; ln -s "$repo.real" "$repo"
run init "${flags[@]}"
check "repository root reached through a link: installs normally" test "$status" -eq 0 -a -f "$repo.real/t3.json"
check "repository root reached through a link: no warning" bash -c '! grep -Fq "left it unchanged" <<<"$1"' _ "$out"

# "Update twice over an outside link is idempotent"
new_repo
link_out t3.json '{"keep":1}'$'\n'
run init "${flags[@]}"
tree() { (cd "$repo" && find . -not -path './.git/*' -not -path './.nogging/state/*' \( -type f -o -type l \) | LC_ALL=C sort | xargs sha256sum 2>/dev/null); }
run update "${flags[@]}"; first=$(tree)
run update "${flags[@]}"; second=$(tree)
check "update twice: exits 0" test "$status" -eq 0
check "update twice: the second run changes nothing" test "$first" = "$second"
check "update twice: the outside file is byte-identical" test "$(cat "$outside/target")" = '{"keep":1}'
check "update twice: still warns" warned t3.json

exit "$fail"
