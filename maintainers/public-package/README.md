# Public package kit (DRAFT for owner review)

**Status: draft. Nothing here has been posted, published, released, signed or applied.**
Prepared 2026-12-12 for TASK-NPG-005 of change `nogging-public-guide`. Committing these files
does not approve them. Every setting below is a **proposal** until the owner decides.

This folder is repository-only maintainer material. It sits outside `docs/` (so the Jekyll site
never serves it) and outside the `package.json` `files` list and `bin/lib/manifest.js` (so
consumers never receive it). Keep it there.

## What is in the kit

| File | Content |
| --- | --- |
| `README.md` | This page: status, audience, proof, owner decisions, links, evidence |
| [`github-profile.md`](github-profile.md) | About line, homepage, topics, social preview card review and alt text |
| [`release-copy.md`](release-copy.md) | Short and long release copy, limitations, support and security links |
| [`demo-and-assets.md`](demo-and-assets.md) | One-minute demo script and the asset list with rights |
| [`rollback.md`](rollback.md) | How to undo each live change the owner might make |

## Proof base

Check the [current claims and sources](../public-guide-claims.md) against the
chosen tag before publication. The installer targets `v3.69.0`. The development
guide includes changes to task status and T3 delegation that this tag lacks.
Use only the chosen release's own commands, supported roles and release notes.

| Id | User outcome | Audience |
| --- | --- | --- |
| C1 | Install from GitHub with services off and check prerequisites | New operator |
| C2 | Plan, assign a Bead and inspect commits | Product owner or operator |
| C3 | Run a restricted Lead or grant trusted authority on purpose | Operator |
| C4 | Use Claude Code, Codex or Pi and identify experimental integrations | Operator |
| C5 | Inspect task status in Beads and evidence in Git | Operator |
| C6 | Compare related tools | Evaluator |

The empty-search example illustrates a workflow. It provides no benchmark or live acceptance evidence.

## Owner decisions needed

None of these is taken by this draft. Each is the owner's.

| # | Decision | Recommendation (proposal) |
| --- | --- | --- |
| D1 | Replace or keep the live About line | Replace, see `github-profile.md` |
| D2 | Keep the homepage `https://jome92.github.io/nogging/` | Keep after checking the deployment |
| D3 | Change topics after checking the current list | Optional swap of duplicates only |
| D4 | Upload a social preview image | Optional; use the existing 1280×640 card after the brand check in D5 |
| D5 | Confirm authorship and reuse rights of the brand images | Required before any upload or post |
| D6 | Verify GitHub private vulnerability reporting | Check before announcing a reporting route |
| D7 | Publish release copy and where (release notes, Discussions, social) | Owner choice; nothing prepared for a channel |
| D8 | Record a demo video | Optional; script only, no video exists |
| D9 | Approve the drafts and sign off | Owner only; Signed-off-by stays blank |

## Before publication

1. Confirm the private reporting route in [the security policy](../../SECURITY.md).
   Use the documented fallback if GitHub's form is unavailable.
2. Recheck the live About line and topics. Mark Antigravity as experimental.
3. Check all five [guide diagrams](../diagrams/README.md) against the target
   release. The older original diagrams are retained for existing links only.
   Confirm brand and social card rights separately.

## Links proposed for the package

Recheck these targets against the deployment before posting.

| Purpose | Target |
| --- | --- |
| Install | `https://jome92.github.io/nogging/installation/` (page `docs/installation.md`) |
| Documentation home | `https://jome92.github.io/nogging/` |
| Release notes | `https://github.com/JoMe92/nogging/releases` and `release-notes/<version>.md` |
| Changelog | `CHANGELOG.md` |
| Questions and show and tell | `https://github.com/JoMe92/nogging/discussions` (enabled) |
| Bugs and feature requests | `https://github.com/JoMe92/nogging/issues` (templates in `.github/ISSUE_TEMPLATE`) |
| Security reporting | [Security policy](../../SECURITY.md) and its private reporting routes |
| Contributing | `CONTRIBUTING.md` |
| Citation | `CITATION.cff` |

## Evidence of exclusion and checks

- The folder is not under `docs/`, so Jekyll (`docs/_config.yml` source) does not see it.
- It is not in `package.json` `files`, nor in `bin/lib/manifest.js`.
- Run `scripts/public-tree.test.sh`, `scripts/docs-site.test.sh` and `scripts/package-manifest.test.sh`.
- No private content: no address, token, hostname or home path appears in these files.
