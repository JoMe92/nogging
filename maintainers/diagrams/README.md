# Refresh the guide diagrams

The five illustrations explain the workflows on `develop`. The install example uses
the published tag in [install.yml](../../docs/_data/install.yml). Keep release-only
details in the tagged guides. Review the [text equivalents](../../docs/guide-diagrams.md)
and [claims](../public-guide-claims.md) whenever the workflow changes.

| Editable SVG | Output under `docs/brand/` | What to verify |
| --- | --- | --- |
| [Quick start](quick-start.svg) | `guide-quick-start.png` | Bootstrap runs init. Choose one path, review the payload and check the host. |
| [Daily workflow](daily-workflow.svg) | `guide-daily-workflow.png` | Plan, materialize, claim, test and commit. Close the Bead before the completion check. Review before merging. |
| [Communication model](communication-model.svg) | `guide-communication-model.png` | Only the planner writes the plan. The reviewer advises the Lead. Acceptance belongs to the owner. |
| [Tool map](tool-map.svg) | `guide-tool-map.png` | Both execution paths share OpenSpec, Beads and Git. Local locks and mapping checks have a different lifetime. |
| [T3 Code](t3-workflow.svg) | `guide-t3-workflow.png` | Children adopt separate worktrees. The parent checks returns. Questions may need direct attention. |

## Regenerate from the repository root

Edit the SVG by hand or in a vector editor. Keep the integer width and height in
the opening tag, relative reading order, labelled states and self-contained shapes.
Use the local Poppins family. Avoid scripts and external resources. To match
[scripts/docs-site-build](../../scripts/docs-site-build), use the same Playwright
version and container when refreshing the images.

```bash
deps=$(mktemp -d)
npm install --prefix "$deps" --no-fund --no-audit playwright@1.64.1
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/repo -v "$deps":/deps:ro -w /repo \
  mcr.microsoft.com/playwright:v1.64.1-noble \
  node maintainers/diagrams/render.mjs
```

The renderer loads every SVG in this folder, waits for local fonts, checks text
bounds and writes PNGs at twice the source dimensions. It updates `rendered.json`
with SHA-256 digests of the renderer, fonts, sources and outputs. A local
Playwright installation with Chromium also works with `PW_REQUIRE_FROM` set to
the absolute directory containing `node_modules`, including the trailing slash.
Use the pinned container for reproducible pixels.

## Review and commit

1. Inspect each changed image at full size. Check arrows, contrast, line breaks
   and the sequence against the implementation. A checksum only catches file changes.
2. Run `scripts/docs-site.test.sh`, `scripts/release-pins.test.sh` and `scripts/public-tree.test.sh`.
   The first also protects the four original owner-supplied `nogging-*.png` diagrams
   for historical URLs. Leave those originals untouched.
3. Run `scripts/docs-site-build --screenshots /tmp/nogging-pages`. Review desktop
   and mobile in both themes. Verify that captions, text equivalents and full-size
   links work when zoomed and when images are unavailable.
4. Commit sources, PNGs, manifest and matching text together. Publishing and owner
   approval remain separate steps.
