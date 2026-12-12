# Keep the docs site build caches private

## Why

A security assessment confirmed that `scripts/docs-site-build` keeps its two
dependency caches at fixed, guessable paths in the shared `/tmp`: the Ruby gem
cache at `/tmp/nogging-docs-site-bundle-<ruby>-<pages>` and the screenshot
toolchain cache at `/tmp/nogging-docs-site-playwright-1.64.1-axe-4.14.0`. Both
are created with a bare `mkdir -p`, with no owner or mode check, and both are
mounted into containers that run as the operator's UID: the gem cache as the
bundle path of the Jekyll build, the toolchain cache as the Node module path of
the screenshot run, which skips its `npm install` when a readiness marker is
already there.

Another local user can therefore pre-create either directory, add the marker
and a fake `playwright` module (or planted gems), and have code run as the
operator with write access to the built site and the screenshot directory. The
Ruby image is also pulled by a moving tag, `ruby:<version>`, while the
Playwright image is already pinned by digest. Severity is low on a single-user
host and medium on a shared one.

## What Changes

- Both caches move under the user's own cache directory,
  `${XDG_CACHE_HOME:-$HOME/.cache}/nogging/docs-site/`, created mode `0700`.
- Before any container starts, the build refuses a cache directory (or its
  `nogging/docs-site` parents) that is a symbolic link, is not owned by the
  current user, or is writable by group or others, and names the path and how
  to fix it. It never repairs or deletes such a directory itself.
- The Ruby image is pinned by tag and digest, as the Playwright image already
  is. When GitHub Pages reports a Ruby version other than the pinned one, the
  build refuses and names both versions instead of pulling an unpinned image.
- `docs/releasing.md` says where the caches live and how to update the Ruby pin.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `docs-site`: adds two requirements, that the local site build keeps its
  dependency caches private and runs only pinned container images.

## Impact

`scripts/docs-site-build`, one new offline test file for it, and
`docs/releasing.md`. No change to the published site, to GitHub Pages, to the
offline site suite or to any session, dispatch or loop behaviour. An old cache
left in `/tmp` is simply no longer used; the build does not delete it.
