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

Claims come from the dated claims table of TASK-NPG-001, `maintainers/public-guide-claims.md`.
At preparation time that file existed only on branch `feat/nogging-public-guide` (pull request
#604, open), not on `develop`. **Before the owner reviews this kit, confirm #604 is merged or
re-read the table from that branch.** Where this kit says "claim C1" to "C6" it means a row of
that table, in order:

| Id | User outcome | Audience | Channel |
| --- | --- | --- | --- |
| C1 | Install from GitHub with services off; check prerequisites | New operator | Released |
| C2 | Plan, assign a Bead, inspect commits, mirror evidence | Product owner / operator | Released |
| C3 | Run a restricted Lead, or choose trusted authority on purpose | Operator | Released |
| C4 | Use Claude Code, Codex or Pi; try Antigravity | Operator | Released (first three), experimental (Antigravity) |
| C5 | Observe work in the Console | Operator | Released |
| C6 | Compare related tools | Evaluator | Released |

Recheck on 2026-12-12: `gh release view v3.10.1` reports the release published
2026-12-11T23:57:17Z, not a draft, not a prerelease. `docs/_data/install.yml` pins `v3.10.1`.
A checkout, a merged pull request, a release candidate and a published release are different
evidence; all copy below speaks only of **released v3.10.1** behaviour. The Planner workspace is
in development and is deliberately **absent** from this kit (see TASK-NPG-007).

Not claimed anywhere in the kit: that every role works on every agent, macOS or Windows
support, a benchmark, usage numbers, or that the sample "empty search results" change is a
recorded run (it is illustrative).

## Owner decisions needed

None of these is taken by this draft. Each is the owner's.

| # | Decision | Recommendation (proposal) |
| --- | --- | --- |
| D1 | Replace or keep the live About line | Replace, see `github-profile.md` |
| D2 | Keep the homepage `https://jome92.github.io/nogging/` | Keep; it answers HTTP 200 |
| D3 | Change topics (the repository is at GitHub's limit of 20) | Optional swap of duplicates only |
| D4 | Upload a social preview image | Optional; use the existing 1280×640 card after the brand check in D5 |
| D5 | Confirm authorship and reuse rights of the brand images | Required before any upload or post |
| D6 | Enable GitHub private vulnerability reporting | Recommended **before** any announcement; see "Gaps found" |
| D7 | Publish release copy and where (release notes, Discussions, social) | Owner choice; nothing prepared for a channel |
| D8 | Record a demo video | Optional; script only, no video exists |
| D9 | Approve the drafts and sign off | Owner only; Signed-off-by stays blank |

## Gaps found while preparing the kit

1. `SECURITY.md` still says the repository is in its "private pre-release phase" and promises to
   enable private vulnerability reporting "when the repository becomes public". The repository
   is public, and `gh api repos/JoMe92/nogging/private-vulnerability-reporting` returned
   `{"enabled":false}` on 2026-12-12 (read-only call). `.github/ISSUE_TEMPLATE/config.yml` points
   security reporters at `/security`. A visitor reaching this link from release copy would find no
   private route. This is a **non-blocking discovery** for planning (the fix to `SECURITY.md` is
   outside this task's scope) and decision D6 for the owner.
2. The live About line names Antigravity next to the supported agents without "experimental".
   C4 says it is experimental. See D1.
3. The four README diagrams were withheld for staleness (claims review); the social cards were
   not part of that review and are checked here, see `github-profile.md`.

## Links proposed for the package

These are existing targets, checked on 2026-12-12 unless marked.

| Purpose | Target |
| --- | --- |
| Install | `https://jome92.github.io/nogging/installation/` (page `docs/installation.md`) |
| Documentation home | `https://jome92.github.io/nogging/` |
| Release notes | `https://github.com/JoMe92/nogging/releases` and `release-notes/<version>.md` |
| Changelog | `CHANGELOG.md` |
| Questions and show and tell | `https://github.com/JoMe92/nogging/discussions` (enabled) |
| Bugs and feature requests | `https://github.com/JoMe92/nogging/issues` (templates in `.github/ISSUE_TEMPLATE`) |
| Security reporting | `https://github.com/JoMe92/nogging/security/advisories/new` **only once D6 is done** |
| Contributing | `CONTRIBUTING.md` |
| Citation | `CITATION.cff` |

## Evidence of exclusion and checks

- The folder is not under `docs/`, so Jekyll (`docs/_config.yml` source) does not see it.
- It is not in `package.json` `files`, nor in `bin/lib/manifest.js`.
- Checks run for this Bead: `scripts/public-tree.test.sh`, `scripts/docs-site.test.sh`,
  `scripts/package-manifest.test.sh`; results are in the Bead's evidence note.
- No private content: no address, token, hostname or home path appears in these files.
