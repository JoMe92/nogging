# Design

## Context

NPG-001, SPEC-rse4, landed in PR #604. Its maintainer review records four
stale images in docs/brand. The README withheld them while docs/_layouts/home.html
still serves the communication and daily workflow images. NPG-003 owns the
separate screenshot tour. NPG-004 owns the landing page redesign. NPG-005 owns
public messaging and the social card. This repair covers the four diagrams.

## Goals / Non-Goals

Show the verified release in consistent English across GitHub and Pages, with
clear human decisions and a readable text route. Preserve the supplied art,
tagline, logo, social card, colour roles, release process and local-only site
assets. No rebrand, screenshots of unshipped functionality or public publishing.

## Decisions

### 1. Verify and correct the four source stories

Use maintainers/public-guide-claims.md, docs/compatibility.md and the matching
release tag as the evidence baseline. At planning time it was v3.10.1. Check
again before capturing and before review. Record the tag, source path, checked
statement and any limitation per image. Keep changing pins and long commands
in copyable guide text. Reuse the empty-search example where it helps.

| Original in docs/brand | Correction | Source to verify on the tag |
| --- | --- | --- |
| nogging-quick-start.png | Remove the obsolete prerelease and v1.6.0 instructions. Distinguish machine bootstrap from repository init, prerequisites, optional services and doctor. | docs/_data/install.yml, installation.md, first-change.md |
| nogging-daily-workflow.png | Show approval, assigned work, checks and review with the real commands and test stages. Distinguish local restricted completion from a trusted PR. | operating-model.md, testing-policy.md, running-work-in-sessions.md |
| nogging-communication-model.png | Show who decides, plans, supervises, implements and advises. Describe implementation specialists separately from advisory roles, including the Lead's commit and closure responsibilities. | AGENTS.md, operating-model.md, agent-capabilities.md |
| nogging-tool-map.png | Account for supported session backends including herdr where verified, CLI and Console roles, stores of record and recoverable caches. Remove blanket advice to delete runtime state. | compatibility.md, architecture.md, using-with-herdr.md, failure-recovery.md |

### 2. Rebuild once and reuse across surfaces

Retain the four existing PNGs byte-for-byte. Keep new editable sources and
a short rendering recipe outside the published and installed trees. Use
distinct local output names, portable image formats, sharp type and correct
dimensions. Use existing brand styling with a clear reading direction,
short steps and explicit decision labels. Keep detailed commands, state
safety and exceptions in accessible text. Avoid status conveyed by colour
alone. No embedded scripts, external fonts, remote images or build workflow.

Place Quick start and Daily workflow beside the corresponding README sections.
Link Communication model and Tool map in the existing conceptual material.
Use corrected Communication model and Daily workflow assets and full-size
targets on the existing home page. Give each a textual equivalent, concise
alt text and a stable link to the right guide. Avoid duplicate long images on
phones. Preserve existing anchor and theme behaviour, image dimensions and
lazy loading below the fold. Coordinate the home layout edit with NPG-004.
Keep a single set of reviewed assets across pages.

### 3. Prove the result and maintain it

Inspect the rendered pixels as well as the sources. Verify the four original
hashes, source-to-output mapping, real link targets, current installation
references, both colour modes and reading order without images. Check narrow
375 and desktop 1280 widths, text zoom, clipping, focus and full-size links.
Use the existing local site preview and screenshot harness. Record blocked
checks honestly if dependencies are unavailable. Keep regression checks
focused on asset identity, references and release facts. Avoid prose snapshots
or a new toolchain in the public build. Record the review and refresh process
in maintainer material. Keep release and brand approval with the owner.

### Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-GDR-001 | TASK-NPG-001 | Use the integrated claims review and revised README as the baseline |

The prerequisite is already integrated in 4b73a3a3. Check current base for
NPG-004 and NPG-006 before editing shared files. Coordinate layout and test
changes through the orchestrator. No dependency on future workspace features
or on either Lead completion repair.

## Risks / Trade-offs

Older illustrations may remain reachable by historical direct links. Keep
the originals intact and remove stale references from current user journeys.
A pin can drift while artwork is reviewed. Retain a single documented source
of release commands and withhold inaccurate assets pending correction.

## Migration Plan

Review the replacements and link changes together in a PR against develop.
Revert references and withhold inaccurate images if a check fails. Preserve
sources and original files. No live Pages deployment or owner sign-off.
