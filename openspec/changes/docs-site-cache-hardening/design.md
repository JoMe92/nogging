# Design: keep the docs site build caches private

## Context

`scripts/docs-site-build` is a maintainer tool (Docker and network) that
builds `docs/` in a `ruby:<version>` container and, with `--screenshots`,
runs a pinned Playwright container. Both containers run with
`--user "$(id -u):$(id -g)"` and mount a persistent dependency cache from a
fixed `/tmp` path. Whoever controls those directories controls code that runs
as the operator.

## Decision 1: the caches live in the user's cache directory

Both caches move under `${XDG_CACHE_HOME:-$HOME/.cache}/nogging/docs-site/`,
one subdirectory each, keyed by the same versions as today so a version bump
still starts a fresh cache. Each directory the build creates there is mode
`0700`. This is the rule the Console PR cache already follows
(`docs/security-model.md`: "used only while its directories are the user's
own, mode `0700`"), so the project keeps one cache-safety rule instead of two.

A throwaway `mktemp -d` cache was considered and rejected: it is safe, but it
re-downloads every gem and the npm toolchain on each run, which makes the
release check slow for no security gain over a private persistent cache.

## Decision 2: refuse, never repair, an unsafe cache directory

Before the first container starts, the build checks each cache directory and
its `nogging` and `nogging/docs-site` parents under the cache root. It refuses
when one is a symbolic link, is not owned by the current UID, or is writable by
group or others. The refusal exits non-zero, names the path and the failed
condition, and says how to fix it (remove the directory or correct its owner
and mode). The build does not `chmod`, `chown` or delete the directory: an
unexpected owner is evidence a maintainer should look at, and silently
repairing it would hide a planted cache that may already have been used.

The readiness marker keeps its meaning. Inside a directory only the operator
can write, the marker can only have been written by the operator's own earlier
run, so it needs no separate check.

## Decision 3: the Ruby image is pinned by digest

The Ruby image becomes a constant beside the Playwright one: `ruby:<version>`
plus `@sha256:<digest>`. The build still reads `pages.github.com/versions.json`
for the `github-pages` gem version, and it compares the reported Ruby version
with the pinned one. On a mismatch it refuses before any pull and names the
pinned and the reported version, so the maintainer updates the pin on purpose
(`docs/releasing.md` says how). Accepting an unpinned pull on a mismatch was
rejected: the point of the pin is that what runs as the operator was chosen,
not fetched.

## Testing

The build tool has no offline test today. One new test file covers the cache
rule and the pin check with the two external programs stubbed at the process
boundary: `docker` (a stub on `PATH` that records its arguments) and the
`versions.json` download. No test needs Docker, the network or a second real
user. The mode and symlink cases run against real directories; a directory
owned by another user cannot be created on a test host without privileges, so
that case is shown by a small in-process test of the safety decision with the
owner, mode and link facts passed in.

## Risks

- A maintainer whose Ruby version moved upstream sees a refusal on the next
  release check. That is intended; the message names the pin to update.
- An old `/tmp` cache is left behind. It is no longer read, so it is harmless
  to the build; deleting it is left to the maintainer.
