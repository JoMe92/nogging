# Guide diagrams: sources and refresh procedure

Four instructional diagrams, rebuilt for the verified release in the existing Nogging brand
(paper background, dark green and sage, amber for cautions, Poppins headings). Each has an
editable SVG source here and a rendered PNG in `docs/brand/`. This folder is not part of the
published site or the installed package.

| Source | Rendered asset (2x, displayed 1240 px wide) | Replaces |
| --- | --- | --- |
| `quick-start.svg` | `docs/brand/guide-quick-start.png` | `nogging-quick-start.png` |
| `daily-workflow.svg` | `docs/brand/guide-daily-workflow.png` | `nogging-daily-workflow.png` |
| `communication-model.svg` | `docs/brand/guide-communication-model.png` | `nogging-communication-model.png` |
| `tool-map.svg` | `docs/brand/guide-tool-map.png` | `nogging-tool-map.png` |

The four original owner-supplied PNGs stay in `docs/brand/` byte for byte. Their SHA-256 values
are pinned in `scripts/guide-diagrams.test.sh`. They are no longer referenced from the README,
the guide or the home page. Historical direct links still work.

## Release facts the diagrams state

Checked against `v3.10.1` (latest release when written; recheck, see below). The diagrams give no
version pin or long command, so a new release does not make them wrong; the copyable pins live in
`docs/_data/install.yml`, `README.md` and `docs/installation.md`.

| Diagram | Statement checked | Source |
| --- | --- | --- |
| Quick start | Required tool baseline, optional tmux, systemd and agent CLIs, Pi needs Node 22.19+, Antigravity experimental, Linux hosts only | `docs/compatibility.md` |
| Quick start | Bootstrap installs the toolchain then runs `init`; the `init --no-systemd` path; `doctor` installs nothing; `origin` and `develop` needed before planning | `docs/installation.md`, `docs/first-change.md`, `README.md` |
| Daily workflow | Plan, `bd ready`, `session launch --role lead --bead`, `session kickoff`, `nogg test changed\|commit\|bead\|full` moments, restricted default, `--full-access` is trusted authority | `docs/operating-model.md`, `docs/test-control.md`, `docs/running-work-in-sessions.md` |
| Daily workflow | Restricted Lead commits and cannot push; a trusted Lead may push and open a pull request; sync never pushes, closes or archives | `docs/running-work-in-sessions.md`, `docs/architecture.md`, `README.md` |
| Communication model | Roles, the Lead as the Main Worker that commits and closes, the three advisory and three implementing specialists, Orchestration Agent is Claude-only and does not sign acceptance, execution never writes `openspec/`, sync every 30 s | `AGENTS.md`, `docs/operating-model.md`, `.claude/agents/*.md` |
| Tool map | herdr is experimental (0.9.x), tmux is the default, the Orchestration Agent always uses tmux, the read-only `nogg api` behind the Console, which files are records and which are safe to delete | `docs/compatibility.md`, `docs/using-with-herdr.md`, `docs/architecture.md`, `docs/failure-recovery.md` |

Known limits: the daily workflow is illustrative, not a recorded run; per-agent permissions
differ (see `docs/agent-capabilities.md`); third-party tool versions are the validated baseline,
not a promise for newer releases.

## Refresh procedure

1. Check the latest release (`gh release view`) and the tagged files in the table above. If any
   statement changed, edit the matching SVG. If the release only changed pins, leave the images
   alone and bump the pins as `docs/releasing.md` describes.
2. Edit the SVG by hand or in a vector editor. Keep system and Poppins fonts only, no scripts,
   no external fonts or images, status shown by label or border style as well as colour.
3. Render. The pinned Playwright container matches `scripts/docs-site-build`:

   ```bash
   docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e NODE_PATH=/deps/node_modules \
     -v "$PWD":/repo -v <dir-with-node_modules/playwright@1.64.1>:/deps:ro -w /repo \
     mcr.microsoft.com/playwright:v1.64.1-noble node maintainers/diagrams/render.mjs
   ```

   Any Playwright 1.64 install on the host works too: `node maintainers/diagrams/render.mjs`
   with `PW_REQUIRE_FROM` pointing at its parent folder. It writes the four `guide-*.png` files.
4. Inspect the rendered pixels, not only the SVG: open each PNG at full size, then check the
   Pages preview (`scripts/docs-site-build --screenshots <dir>`) at 375 and 1280 px, both colour
   schemes, text zoom and with images blocked. Reading order must still make sense from the text
   equivalents in `docs/guide-diagrams.md`.
5. Run `scripts/guide-diagrams.test.sh`, `scripts/docs-site.test.sh`, `scripts/release-pins.test.sh`
   and `scripts/public-tree.test.sh`, then update the review in `maintainers/public-guide-claims.md`.

## Approval

The replacements are a maintainer proposal, not owner brand or release approval. Nothing here
publishes the site. Record owner sign-off in the Bead or pull request that adopts the images.
