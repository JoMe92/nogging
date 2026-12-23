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

# --- TASK-ILS-002: remove, the legacy migration and the remaining writers ---------------------

sha() { sha256sum "$1" | cut -d' ' -f1; }
all_clear() { ! grep -Fq 'left it unchanged' <<<"$out"; }

# "Remove does not rewrite through a link": each rewritten file as a link to an outside copy.
for rel in .claude/settings.json .codex/hooks.json .agents/hooks.json t3.json; do
  new_repo
  run init "${flags[@]}"
  cp "$repo/$rel" "$outside/target"; rm "$repo/$rel"; ln -s "$outside/target" "$repo/$rel"
  before=$(sha "$outside/target")
  run remove "${flags[@]}"
  check "remove $rel outside link: exits 0" test "$status" -eq 0
  check "remove $rel outside link: the outside file is byte-identical" test "$(sha "$outside/target")" = "$before"
  check "remove $rel outside link: the link is still a link" test -L "$repo/$rel"
  check "remove $rel outside link: the run warns with the path" warned "$rel"
  check "remove $rel outside link: the outside directory gained nothing" test "$(outside_listing)" = $'.\n./target'
done

# The same through a relative link into a sibling directory whose name starts like the repository's.
new_repo
run init "${flags[@]}"
mkdir "$work/r$n/repo-evil"; cp "$repo/t3.json" "$work/r$n/repo-evil/t3.json"
rm "$repo/t3.json"; ln -s ../repo-evil/t3.json "$repo/t3.json"
before=$(sha "$work/r$n/repo-evil/t3.json")
run remove "${flags[@]}"
check "remove: a relative link into repo-evil is refused" test "$(sha "$work/r$n/repo-evil/t3.json")" = "$before"
check "remove: a relative link into repo-evil warns" warned t3.json
run init "${flags[@]}"
check "init: a relative link into repo-evil is refused" test "$(sha "$work/r$n/repo-evil/t3.json")" = "$before"

# A link inside the repository that points to a link leaving it.
new_repo
run init "${flags[@]}"
cp "$repo/t3.json" "$outside/target"; rm "$repo/t3.json"
ln -s "$outside/target" "$repo/hop"; ln -s hop "$repo/t3.json"
before=$(sha "$outside/target")
run remove "${flags[@]}"
check "remove: a chain of links that leaves the repository is refused" test "$(sha "$outside/target")" = "$before"
check "remove: a chain of links that leaves the repository warns" warned t3.json

# A linked .nogging and a linked parent directory with managed files below it.
new_repo
mkdir -p "$outside/nogging-planning"; printf 'outside skill\n' >"$outside/nogging-planning/SKILL.md"
mkdir -p "$repo/.claude"; ln -s "$outside" "$repo/.claude/skills"
run remove "${flags[@]}"
check "remove: a managed file below a linked directory outside is not deleted" test -f "$outside/nogging-planning/SKILL.md"
check "remove: a managed file below a linked directory outside warns" warned .claude/skills/nogging-planning/SKILL.md
new_repo
run init "${flags[@]}"
mv "$repo/.nogging" "$outside/nogging-dir"; ln -s "$outside/nogging-dir" "$repo/.nogging"
before=$(cd "$outside" && find . -type f | LC_ALL=C sort | xargs sha256sum)
run remove "${flags[@]}"
check "remove: a linked .nogging outside loses no file" test "$(cd "$outside" && find . -type f | LC_ALL=C sort | xargs sha256sum)" = "$before"

# "An in-repository link is rewritten as before"
new_repo
run init "${flags[@]}"
mkdir "$repo/shared"; mv "$repo/.claude/settings.json" "$repo/shared/settings.json"; ln -s ../shared/settings.json "$repo/.claude/settings.json"
check "remove in-repository link: the premise holds (deny rules present)" grep -Fq 'userdata' "$repo/shared/settings.json"
run remove "${flags[@]}"
check "remove in-repository link: exits 0" test "$status" -eq 0
check "remove in-repository link: the linked file lost the Nogging deny rules" bash -c '! grep -Fq userdata "$1"' _ "$repo/shared/settings.json"
check "remove in-repository link: no refusal warning" all_clear
new_repo
run init "${flags[@]}"
mkdir "$repo/shared"; mv "$repo/.codex/hooks.json" "$repo/shared/hooks.json"; ln -s ../shared/hooks.json "$repo/.codex/hooks.json"
run remove "${flags[@]}"
check "remove in-repository link (codex hooks): the Nogging hook is gone from the target" bash -c '! grep -Fq "session emit" "$1"' _ "$repo/shared/hooks.json"
check "remove in-repository link (codex hooks): no refusal warning" all_clear

# "Removing a link entry removes only the link"
new_repo
run init "${flags[@]}"
printf 'outside script\n' >"$outside/target"; rm "$repo/scripts/nogg"; ln -s "$outside/target" "$repo/scripts/nogg"
run remove "${flags[@]}"
check "remove link entry: exits 0" test "$status" -eq 0
check "remove link entry: the link is gone" test ! -e "$repo/scripts/nogg" -a ! -L "$repo/scripts/nogg"
check "remove link entry: the outside file is untouched" test "$(cat "$outside/target")" = "outside script"
check "remove link entry: no refusal warning" all_clear

# "The legacy migration never rewrites through a link"
new_repo
mkdir "$repo/.specforge"; printf '{"specforge_version":"1.0.0"}\n' >"$outside/target"; ln -s "$outside/target" "$repo/.specforge/config.json"
before=$(sha "$outside/target")
run init "${flags[@]}"
check "migration, linked config: exits 0" test "$status" -eq 0
check "migration, linked config: the outside file is byte-identical" test "$(sha "$outside/target")" = "$before"
check "migration, linked config: the run warns with the path" warned .nogging/config.json
check "migration, linked config: the outside directory gained nothing" test "$(outside_listing)" = $'.\n./target'
new_repo
mkdir -p "$outside/legacy"; printf '{"specforge_version":"1.0.0"}\n' >"$outside/legacy/config.json"; ln -s "$outside/legacy" "$repo/.specforge"
before=$(sha "$outside/legacy/config.json")
run update "${flags[@]}"
check "migration, linked .specforge: the outside config is byte-identical" test "$(sha "$outside/legacy/config.json")" = "$before"
check "migration, linked .specforge: the run warns with the path" warned .specforge
new_repo
mkdir "$repo/.specforge" "$repo/shared"; printf '{"specforge_version":"1.0.0"}\n' >"$repo/shared/config.json"; ln -s ../shared/config.json "$repo/.specforge/config.json"
run init "${flags[@]}"
check "migration, in-repository link: the config is migrated through it" grep -Fq nogging_version "$repo/shared/config.json"
check "migration, in-repository link: no refusal warning" all_clear

# "A retired rendered unit below a linked systemd directory is not read or deleted"
new_repo
mkdir -p "$outside/units"; ln -s "$outside/units" "$repo/systemd"
unit="$outside/units/nogg-console-repo.service"
(cd "$root" && node -e '
  const fs = require("fs"), path = require("path");
  const systemd = require("./bin/lib/systemd");
  const tmpl = fs.readFileSync("scripts/fixtures/retired-units/nogg-console.service.tmpl", "utf8");
  const ctx = { targetRoot: process.argv[1], repoName: "repo", slug: "repo" };
  fs.writeFileSync(process.argv[2], systemd.render(tmpl, ctx));' "$repo" "$unit")
(cd "$root" && node -e '
  const install = require("./bin/lib/install"), fsops = require("./bin/lib/fsops");
  const ctx = { targetRoot: process.argv[1], repoName: "repo", slug: "repo", dryRun: false, installedManifest: { files: {} },
    nextInstalledManifest: { files: {} }, log: new fsops.ChangeLog(), warnings: [], retiredGone: new Set() };
  install.retireFiles(ctx);
  process.stdout.write(ctx.warnings.join("\n"));' "$repo" >"$work/retire.out")
check "retired unit below a linked systemd directory: the outside unit is not deleted" test -f "$unit"
out=$(cat "$work/retire.out")
check "retired unit below a linked systemd directory: the run warns with the path" warned systemd/nogg-console-repo.service

# "A path that is not inside the repository, and a directory that exists but leads outside" (in process)
new_repo
ln -s "$outside" "$repo/linked-dir"
res=$(cd "$root" && node -e '
  const fsops = require("./bin/lib/fsops");
  const ctx = { targetRoot: process.argv[1], dryRun: false, warnings: [], log: new fsops.ChangeLog() };
  const r = [fsops.allowed("/etc/passwd", ctx), fsops.allowed("../repo-evil/x", ctx), fsops.allowed("a/../../x", ctx),
    fsops.ensureDir(process.argv[1] + "/linked-dir", ctx), fsops.ensureDir(process.argv[1] + "/.git", ctx)];
  process.stdout.write(JSON.stringify(r) + " " + ctx.warnings.length);' "$repo")
check "absolute and .. paths and an existing linked directory are refused, a real directory is not" test "$res" = "[false,false,false,false,true] 4"

# --- review of PR #1425: the manifest read, the dry-run migration, the dry-run remove ---------
# REVIEW-BEGIN
snapshot() { (cd "$repo" && find . -not -path './.git/*' \( -type f -o -type l \) -printf '%p %y %l\n' -exec sha256sum {} + 2>/dev/null | LC_ALL=C sort); }

# "An install manifest reached through a link that leaves the repository is not read"
new_repo
run init "${flags[@]}"
mv "$repo/.nogging/installed-manifest.json" "$outside/target"; ln -s "$outside/target" "$repo/.nogging/installed-manifest.json"
before=$(sha "$outside/target")
run remove "${flags[@]}"
check "remove, linked manifest: the Claude deny rules it records are not taken out" grep -Fq userdata "$repo/.claude/settings.json"
check "remove, linked manifest: the outside manifest is byte-identical" test "$(sha "$outside/target")" = "$before"
check "remove, linked manifest: the run warns with the path" warned .nogging/installed-manifest.json
run update "${flags[@]}"
check "update, linked manifest: exits 0 and the outside manifest is byte-identical" test "$status" -eq 0 -a "$(sha "$outside/target")" = "$before"

# "A dry run changes nothing and reports the migration it would make"
for cmd in init update; do
  new_repo
  mkdir "$repo/.specforge"; printf '{"specforge_version":"1.0.0"}\n' >"$repo/.specforge/config.json"
  before=$(snapshot)
  run "$cmd" --dry-run "${flags[@]}"
  check "$cmd --dry-run, legacy .specforge: exits 0" test "$status" -eq 0
  check "$cmd --dry-run, legacy .specforge: the tree is unchanged" test "$(snapshot)" = "$before"
  check "$cmd --dry-run, legacy .specforge: the report says it would migrate" grep -Fq 'would migrate' <<<"$out"
done

# "remove --dry-run over an outside link"
new_repo
run init "${flags[@]}"
cp "$repo/t3.json" "$outside/target"; rm "$repo/t3.json"; ln -s "$outside/target" "$repo/t3.json"
before=$(sha "$outside/target")
run remove --dry-run "${flags[@]}"
check "remove --dry-run, outside link: exits 0" test "$status" -eq 0
check "remove --dry-run, outside link: the outside file is byte-identical" test "$(sha "$outside/target")" = "$before"
check "remove --dry-run, outside link: the run warns with the path" warned t3.json

# "The 'run init first' error carries the refusal"
new_repo
mkdir -p "$outside/legacy"; printf '{"specforge_version":"1.0.0"}\n' >"$outside/legacy/config.json"; ln -s "$outside/legacy" "$repo/.specforge"
run update "${flags[@]}"
check "update, refused migration: fails" test "$status" -ne 0
check "update, refused migration: the error says run init first" grep -Fq 'run `init` first' <<<"$out"
check "update, refused migration: the error carries the refusal for .specforge" warned .specforge
# REVIEW-END

exit "$fail"
