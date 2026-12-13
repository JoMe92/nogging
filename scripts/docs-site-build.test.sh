#!/usr/bin/env bash
# Boundary protected: the docs site build's cache and image trust. The build
# runs containers as the operator with a persistent dependency cache mounted in,
# so whoever controls that cache controls code that runs as the operator. This
# test shows the cache lives in the user's own private cache directory, an
# unsafe cache directory (link, group- or other-writable, foreign owner) is
# refused without being changed before any container starts, and a Ruby version
# that differs from the pinned image is refused before any pull. `docker` and
# the versions.json download are stubbed at the process boundary; no test needs
# Docker, the network or a second real user.
set -euo pipefail

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
tmp=$(mktemp -d)
cleanup() { chmod -R u+rwX -- "$tmp"; rm -r -- "$tmp"; }
trap cleanup EXIT

fail=0
pass() { printf 'ok   - %s\n' "$1"; }
fail_() { printf 'FAIL - %s\n' "$1" >&2; fail=1; }

stubs="$tmp/stubs"
mkdir -p "$stubs"
cat >"$stubs/docker" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >>"$tmp/docker.log"
STUB
chmod +x "$stubs/docker"
cat >"$stubs/mkdir" <<'STUB'
#!/usr/bin/env bash
last=${!#}
if [[ -n ${RACE_MKDIR_PATH:-} && $last == "$RACE_MKDIR_PATH" ]]; then
  ln -s -- "$RACE_LINK_TARGET" "$last"
  exit 0
fi
exec /usr/bin/mkdir "$@"
STUB
chmod +x "$stubs/mkdir"
mkdir -p "$tmp/build-tmp"

pinned=$(sed -n "s/^ruby_pin_version=//p" "$root/scripts/docs-site-build")
printf '{"ruby": "%s", "github-pages": 232}\n' "$pinned" >"$tmp/versions.json"
printf '{"ruby": "9.9.9", "github-pages": 232}\n' >"$tmp/versions-other.json"

# run_build <xdg> <versions file> [args...]: output in $tmp/out, status in $status.
run_build() {
  local xdg=$1 versions=$2
  shift 2
  rm -f "$tmp/docker.log"
  status=0
  PATH="$stubs:$PATH" HOME="$tmp/home" TMPDIR="$tmp/build-tmp" XDG_CACHE_HOME="$xdg" DOCS_SITE_VERSIONS_URL="file://$versions" \
    bash "$root/scripts/docs-site-build" "$@" >"$tmp/out" 2>&1 || status=$?
}
mode_of() { stat -c %a -- "$1" 2>/dev/null || stat -f %Lp -- "$1"; }

# --- first run: both caches under the user's cache directory, mode 0700
xdg="$tmp/xdg1"
run_build "$xdg" "$tmp/versions.json" --screenshots "$tmp/shots"
bundle="$xdg/nogging/docs-site/bundle-$pinned-232"
playwright=$(ls -d "$xdg"/nogging/docs-site/playwright-* 2>/dev/null | head -n1 || true)
if [[ -d $bundle && -d $playwright && $(mode_of "$bundle") == 700 && $(mode_of "$playwright") == 700 \
      && $(mode_of "$xdg/nogging") == 700 && $(mode_of "$xdg/nogging/docs-site") == 700 ]]; then
  pass 'first run creates both caches and their parents mode 0700 under XDG_CACHE_HOME'
else
  fail_ 'first run creates both caches and their parents mode 0700 under XDG_CACHE_HOME'
fi
if grep -q -- "-v $bundle:/bundle" "$tmp/docker.log" \
   && ! grep -q '/tmp/nogging-docs-site-' "$tmp/docker.log"; then
  pass 'docker sees the bundle cache mount under the cache directory and none under /tmp/nogging-docs-site-*'
else
  fail_ 'docker sees the bundle cache mount under the cache directory and none under /tmp/nogging-docs-site-*'
fi
if grep -q -- "-v $playwright:/deps" "$tmp/docker.log"; then
  pass 'docker sees the screenshot toolchain cache mount under the cache directory'
else
  fail_ 'docker sees the screenshot toolchain cache mount under the cache directory'
fi
if [[ -z $(find "$tmp/build-tmp" -mindepth 1 -maxdepth 1 -print -quit) ]]; then
  pass 'the build removes its temporary directory when TMPDIR is set'
else
  fail_ 'the build removes its temporary directory when TMPDIR is set'
fi
if grep -q "ruby:$pinned@sha256:[0-9a-f]\{64\} " "$tmp/docker.log"; then
  pass 'the Ruby image runs pinned by tag and digest'
else
  fail_ 'the Ruby image runs pinned by tag and digest'
fi

# --- unsafe caches refuse with the path named, docker never runs, nothing changes
expect_refusal() {
  local label=$1 path=$2 condition=$3
  if [[ $status -ne 0 && ! -e $tmp/docker.log ]] && grep -q -- "$path" "$tmp/out" && grep -q -- "$condition" "$tmp/out"; then
    pass "$label"
  else
    fail_ "$label (status $status): $(cat "$tmp/out")"
  fi
}

xdg="$tmp/xdg2"
bundle="$xdg/nogging/docs-site/bundle-$pinned-232"
mkdir -p "$bundle"
chmod 700 "$xdg/nogging" "$xdg/nogging/docs-site"
chmod 770 "$bundle"
echo planted >"$bundle/.nogging-ready"
run_build "$xdg" "$tmp/versions.json"
expect_refusal 'a group-writable cache refuses, names the path and the condition, and docker never runs' "$bundle" 'writable by group or others'
if [[ $(mode_of "$bundle") == 770 && $(cat "$bundle/.nogging-ready") == planted && $(ls -A "$bundle" | wc -l) -eq 1 ]]; then
  pass 'the refused group-writable cache and its planted marker are unchanged'
else
  fail_ 'the refused group-writable cache and its planted marker are unchanged'
fi

xdg="$tmp/xdg3"
mkdir -p "$xdg/nogging/docs-site"
chmod 700 "$xdg/nogging/docs-site"
chmod 777 "$xdg/nogging"
run_build "$xdg" "$tmp/versions.json"
expect_refusal 'an other-writable parent refuses with the parent named' "$xdg/nogging" 'writable by group or others'
[[ $(mode_of "$xdg/nogging") == 777 && ! -e $xdg/nogging/docs-site/bundle-$pinned-232 ]] \
  && pass 'the refused parent keeps its mode and no cache is created in it' \
  || fail_ 'the refused parent keeps its mode and no cache is created in it'

xdg="$tmp/xdg4"
mkdir -p "$xdg/nogging/docs-site" "$tmp/elsewhere"
chmod 700 "$xdg/nogging" "$xdg/nogging/docs-site"
ln -s "$tmp/elsewhere" "$xdg/nogging/docs-site/bundle-$pinned-232"
run_build "$xdg" "$tmp/versions.json"
expect_refusal 'a symlinked cache refuses with the path named' "$xdg/nogging/docs-site/bundle-$pinned-232" 'symbolic link'
[[ -L $xdg/nogging/docs-site/bundle-$pinned-232 && -z $(ls -A "$tmp/elsewhere") ]] \
  && pass 'the refused symlink is kept and its target untouched' \
  || fail_ 'the refused symlink is kept and its target untouched'

# --- a link planted between the pre-check and mkdir is caught by the post-check
xdg="$tmp/xdg-race"
mkdir -p "$xdg/nogging/docs-site" "$tmp/race-target"
chmod 700 "$xdg/nogging" "$xdg/nogging/docs-site"
bundle="$xdg/nogging/docs-site/bundle-$pinned-232"
status=0
rm -f "$tmp/docker.log"
PATH="$stubs:$PATH" HOME="$tmp/home" TMPDIR="$tmp/build-tmp" XDG_CACHE_HOME="$xdg" \
  DOCS_SITE_VERSIONS_URL="file://$tmp/versions.json" RACE_MKDIR_PATH="$bundle" RACE_LINK_TARGET="$tmp/race-target" \
  bash "$root/scripts/docs-site-build" >"$tmp/out" 2>&1 || status=$?
expect_refusal 'a link created during mkdir is refused by the post-creation check before docker runs' "$bundle" 'symbolic link'
[[ -L $bundle && -z $(ls -A "$tmp/race-target") ]] \
  && pass 'the link planted during creation and its target are left untouched' \
  || fail_ 'the link planted during creation and its target are left untouched'

# --- the same post-check protects a missing cache parent
xdg="$tmp/xdg-parent-race"
mkdir -p "$tmp/parent-race-target"
parent="$xdg/nogging"
status=0
rm -f "$tmp/docker.log"
PATH="$stubs:$PATH" HOME="$tmp/home" TMPDIR="$tmp/build-tmp" XDG_CACHE_HOME="$xdg" \
  DOCS_SITE_VERSIONS_URL="file://$tmp/versions.json" RACE_MKDIR_PATH="$parent" RACE_LINK_TARGET="$tmp/parent-race-target" \
  bash "$root/scripts/docs-site-build" >"$tmp/out" 2>&1 || status=$?
expect_refusal 'a link created as a cache parent is refused by the post-creation check before docker runs' "$parent" 'symbolic link'
[[ -L $parent && -z $(ls -A "$tmp/parent-race-target") ]] \
  && pass 'the link planted as a parent and its target are left untouched' \
  || fail_ 'the link planted as a parent and its target are left untouched'

xdg="$tmp/xdg4"
run_build "$xdg" "$tmp/versions.json" --serve
expect_refusal '--serve refuses the same unsafe cache' "$xdg/nogging/docs-site/bundle-$pinned-232" 'symbolic link'

# --- a Ruby version that differs from the pin refuses before docker runs
xdg="$tmp/xdg5"
run_build "$xdg" "$tmp/versions-other.json"
if [[ $status -ne 0 && ! -e $tmp/docker.log ]] && grep -q '9\.9\.9' "$tmp/out" && grep -q "$pinned" "$tmp/out"; then
  pass 'a reported Ruby version that differs from the pin refuses with both versions named before docker runs'
else
  fail_ "a reported Ruby version that differs from the pin refuses (status $status): $(cat "$tmp/out")"
fi

# --- small: the safety decision over owner, mode and link facts (a foreign owner
# cannot be created on a test host without a second user)
# shellcheck source=docs-site-build
source "$root/scripts/docs-site-build"
decide() { cache_dir_problem "$@"; }
[[ -z $(decide 0 1000 700 1000) ]] && pass 'the decision accepts the current user'"'"'s mode 0700 directory' || fail_ 'the decision accepts own 0700'
[[ -z $(decide 0 1000 755 1000) ]] && pass 'the decision accepts an own directory readable by others' || fail_ 'the decision accepts own 0755'
[[ $(decide 0 0 700 1000) == *'owned by uid 0'* ]] && pass 'the decision refuses a foreign owner' || fail_ 'the decision refuses a foreign owner'
[[ $(decide 0 1000 770 1000) == *writable* ]] && pass 'the decision refuses a group-writable mode' || fail_ 'the decision refuses group-writable'
[[ $(decide 0 1000 707 1000) == *writable* ]] && pass 'the decision refuses an other-writable mode' || fail_ 'the decision refuses other-writable'
[[ $(decide 1 1000 700 1000) == *'symbolic link'* ]] && pass 'the decision refuses a link even when owner and mode are right' || fail_ 'the decision refuses a link'

exit "$fail"
