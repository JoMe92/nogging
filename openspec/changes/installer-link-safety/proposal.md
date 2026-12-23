# Keep the installer inside the repository it installs into, and patch one bench pin

## Why

The security assessment of 2026-12-23 at `develop` 3195bfc2 (brief SPEC-j5zm5) confirmed two low
findings. No earlier change owns either: `security-hardening-1222` and `security-review-followups`
were read, and neither mentions installer links.

- **The installer follows links in the target repository.** `bin/lib/fsops.js` reads and writes with
  calls that follow a symbolic link, and a dangling link even counts as an absent file, so it is
  written through. A user who runs `nogg init` or `nogg update` in an untrusted clone that ships such
  a path as a link makes the installer create or rewrite a file outside the repository with Nogging
  content. It is not code execution, but it is an integrity gap on the user's own files. The
  assessment confirmed it for the `t3.json` merge. Reading the code shows the same for the Codex hook,
  Antigravity hook and `.gitignore` merges, and for every verbatim copy, scaffold write, rendered
  systemd unit, the install manifest and the legacy state-root migration. The `.claude/settings.json`
  and `AGENTS.md` merges already refuse links through their own reader. `nogg remove` rewrites the same
  JSON files through the same kind of call.
- **A transitive pin has a ReDoS advisory.** `bench/uv.lock` pins `semver` 3.1.2 under `harbor`
  (GHSA-3qgw-g8j9-rcg4, fixed in 3.1.3).

## What Changes

Bug fixes only; no feature, and none touches dispatch, loops, session wake or Antigravity behaviour.

- One check in the shared file helpers decides, before any read, create, write, copy, backup or mode
  change, whether the destination (and every directory on the way to it) resolves inside the
  repository's real root. One that does not, or that cannot be resolved, is left alone with a warning.
  The merge callers keep their own code.
- `nogg remove`, the manifest write and the legacy state-root migration use the same check.
- The `semver` entry of `bench/uv.lock` moves to 3.1.3; nothing else in the lock changes and the
  benchmark is not run.

## Capabilities

### Modified Capabilities

- `installer`: adds the requirement that install, update and remove never read or write through a link
  that leaves the repository.

## Impact

`bin/lib/fsops.js`, `bin/lib/remove.js`, `bin/lib/manifest-store.js`, `bin/lib/install.js`,
`docs/security-model.md`, `bench/uv.lock` and their tests. No change to the manifest format, to what
an install writes into an ordinary repository, or to the published package contents.
