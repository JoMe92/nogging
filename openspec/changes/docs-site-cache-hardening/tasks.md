# Tasks

One small security fix to a maintainer tool. Follow `design.md` Decisions 1
to 3 and the two added `docs-site` requirements. The build tool has no offline test
yet; the new test file stubs `docker` and the `versions.json` download at the
process boundary and needs no Docker, network or second user.

## 1. Private build caches

- [x] TASK-DSC-001 [standard] [security] [~70 loc: security fix below the range on purpose; one script and one docs paragraph, reviewed on its own] `scripts/docs-site-build` keeps its gem and toolchain caches in the user's own cache directory, refuses an unsafe cache directory before any container starts, and runs a Ruby image pinned by digest.
  Follow design Decisions 1 to 3. Move both caches from the fixed `/tmp/nogging-docs-site-*` paths to `${XDG_CACHE_HOME:-$HOME/.cache}/nogging/docs-site/`, keyed by the same versions, each created mode `0700`. Before the first `docker run`, refuse a cache directory or its `nogging`/`nogging/docs-site` parents that is a symbolic link, not owned by the current UID, or group- or other-writable, naming the path, the condition and the fix; never chmod, chown or delete it. Pin the Ruby image by tag and digest beside the Playwright pin, and refuse before any pull when `versions.json` reports a different Ruby version, naming both. The `--serve` path gets the same caches and checks. Update `docs/releasing.md` step 7: where the caches live and how to bump the Ruby pin. Leave an old `/tmp` cache untouched. A new test file states in its header the boundary it protects (the docs site build's cache and image trust).
  Tests: medium (first run with an empty `XDG_CACHE_HOME` creates both caches mode 0700 and the stub `docker` sees only mounts under it, none under `/tmp/nogging-docs-site-*`; a group-writable cache, an other-writable parent and a symlinked cache each refuse with the path named, the stub `docker` never runs, and the directory and a planted readiness marker stay unchanged; a reported Ruby version that differs from the pin refuses with both versions named before `docker` runs; `--serve` refuses the same unsafe cache). Small (the safety decision over owner, mode and link facts passed in, covering foreign owner, which a test host cannot create without a second user). Check: scripts/docs-site-build.test.sh, scripts/docs-site.test.sh.
