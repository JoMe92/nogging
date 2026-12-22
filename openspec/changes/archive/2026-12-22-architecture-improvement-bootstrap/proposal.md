# One proven gap in bootstrap: it runs a cut installer and fetches the bd installer from main

## Why

The architecture review of 2026-12-22 (planning id arch68, standing order of 2026-12-15) archived `architecture-improvement-refusals`, then searched `scripts/`, `console/web/` and `console/` for unsafe shell patterns (`eval`, `shell=True`, `curl … | sh`, unquoted `rm`, `innerHTML`), read the 458 pending discoveries (10 blocking) and the last closed Beads. Everything else the search found is deliberate (`eval` in `scripts/session-launch:731` runs a fixed pattern list; `shell=True` in `scripts/nogg_usage.py:1569` runs the user's own statusline command). One gap is proven, on develop `23c73889`:

- **`scripts/bootstrap` runs a half-downloaded installer.** `:270` (nvm), `:343` (Dolt) and `:361-362` (`bd`) run `curl -fsSL <url> | bash`. The script is POSIX `sh` under `set -eu` and has no `pipefail`, so a dropped connection is not even reported: `bash` runs what arrived, exits 0, and the step reports "installed". `architecture-improvement-refusals` (TASK-AIU-001) closed exactly this in the cloud hook; the machine bootstrap, which a first-time user runs, kept the pattern.
- **`scripts/bootstrap:361` fetches the `bd` installer from the `main` branch.** The comment at `:356-359` says only `main` resolves. That no longer holds: `https://raw.githubusercontent.com/gastownhall/beads/v1.2.2/scripts/install.sh` answers 200, and `scripts/hooks/session-start-cloud-bootstrap:50` already uses the tag (TASK-AKB-007). The Dolt and nvm installers are tagged; `bd` is the one that follows a moving branch.

## What changes

1. nvm, Dolt and `bd` installers are downloaded to a private temporary file and run only after `curl` succeeded; a failed or cut download runs nothing, names the tool on stderr and stops.
2. The `bd` installer comes from the pinned tag `v${BD_VERSION}`.

## Not planned

- Checking a release checksum instead of running the upstream installer stays the open Product Owner decision named in `architecture-improvement-web`.
- `scripts/bootstrap:420-421` (`curl … | sudo tee` of the GitHub CLI apt key): a cut key fails apt's signature check, so it fails closed; left alone.
- `.beads/README.md:64` is Beads' own generated file.
- Dispatch, loops, session wake, Researcher, speech, routing and the five open stage-2 Product Owner decisions are not touched.
