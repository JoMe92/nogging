# Design

## Context

The public project already has a brand, a GitHub-only installer, English guides,
a Just the Docs site and release checks. On 2026-12-12 the latest stable tag was
v3.10.1. The existing Console is present in that tag. The new Planner workspace
is in development. Recheck the tag when work starts. A local checkout, a merged
pull request, a tested release candidate and a published release are separate.

## Goals / Non-Goals

A visitor can explain what Nogging does, find a compatible path, see its output
and verify a first task. An existing operator can recover from a problem. Keep
the brand, the Linux support policy, the command name nogg, the current host,
the existing site sections, release mechanics and the permissions model.
All public copy is English. No rebrand, extra framework, analytics, publishing,
host provisioning, repository setting changes or promotion to main.

## Decisions

### 1. Begin with a concrete outcome

Keep the banner, badges and “Structure for a team of agents.” Working copy for
the introduction, subject to the tagged capability check:

> Plan a change with a coding agent, give each task a clear owner, and review
> the commits and checks behind the result. Nogging connects OpenSpec, Beads
> and Git so you can pick up work across sessions.

Use one example throughout, a small change to a sample app's empty search results.
Show the request, an observable criterion, a plan, one assigned task, a check
and a review decision. Illustrate what happens when the check fails. Keep
terminology consistent across README, site, CLI and Console. Name the human
decision at every handoff. Retain the mandated README order, short introduction,
safety links, at most eight numbered Quick Guide steps with copyable commands,
both pinned installation routes, everyday actions and reference anchors. Move
extended comparisons to their existing home and check old internal anchors.
State the required origin/develop setup before the first worktree command.
Describe restricted completion and the trusted PR path separately. Keep the
npm name warning. Offer a low-risk first step with background services off.

At execution record a short dated claims table in maintainer material. Each
claim names a user outcome, audience, channel (released, experimental,
development or proposal), verified tag/source and check. Reuse compatibility.md
and docs/_data/install.yml. Never invent release pins. Confirm exact commands
in the tagged code and review known limitations. No assumed support for every
role on every agent. Keep undocumented or unverified capabilities out of the
release story. Review diagrams and alt text against the same table, including
the older specialist wording. Retain owner-supplied originals and flag any
asset requiring a separate brand decision.

### 2. Route by what a reader wants to accomplish

Keep Getting started, Concepts, Guides, Operations, Reference and Project &
maintainers in the current order. Revise docs/README.md, getting-started.md,
first-change.md and the relevant overview links. Route a newcomer to install
and doctor, a product owner to plan and review, an operator to agent setup,
permissions and recovery, and a contributor to the existing contribution guide.
Show a short “I am stuck” route from each journey. Preserve durable URLs and
section anchors. Give actual expected output, recovery and stop conditions for
missing prerequisites, routing or access, missing origin/develop, pending CI
and failed checks. Keep CLI prompts separate from shell commands.

Use the released Console to illustrate observation, available ticket actions,
confirmation and limitations. Give the CLI equivalent where it exists. Clearly
distinguish a human ticket, task, change, session, pull request, merge, acceptance
and release. Explain the difference between planning with an agent and supervising
execution. Link the security model before elevated access. Include update,
rollback and troubleshooting links. Copied consumer docs must work offline
inside docs/nogging. Verify bin/lib/manifest.js and package contents before
adding any shipped file. Prefer the existing guide pages and link targets.

### 3. Supply proof that can be inspected without signing in

Create a short, static tour on the existing site using the sample project and
a tagged release. Capture at least three genuine states from an isolated
fixture, such as a plan, progress on Board and test evidence in review.
Label the source and version of each. Include one uncertainty or failure and
the action the operator can take. Provide a complete text path, captions and
descriptive alt text. No external video, generated product screens, prototype
presented as live, real customer repository, token, QR code, address, prompt
history or tracking ID. Strip metadata, review the actual pixels and give
operators a repeatable recapture recipe. If the required build or clean
evidence is unavailable, record the gap and withhold the affected asset.

Put the new tour under Guides via _config.yml defaults with metadata and
overview links. Keep the GitHub version readable as plain Markdown. Keep site
assets local, bounded, responsive and lazy-loaded below the fold. Use a single
hero with two paths, “Get started” and “See a change through review”. Retain
the pinned first command in the initial 1280×800 view. Show what the operator
controls, evidence and compatibility before deeper conceptual material.
Preserve existing search, diagrams, support links, local fonts, colour modes,
keyboard order, reduced motion and a usable narrow viewport. Reuse the theme
and brand tokens. Keep the existing Jekyll and GitHub Pages pipeline.

### 4. Prepare an owner-reviewed public package

In repository-only maintainer material outside the served and installed trees,
draft a GitHub About line, homepage and topic recommendations, checked social
card and alt text, short and long release copy, a screenshot list, a one-minute
demo script, limitations and a rollback checklist. Check the existing homepage
and topics before recommending changes. Give evidence and target audience for
claims, including comparison statements. Include proposed links for support,
security reporting, contributing and release notes. The kit is a draft even
when committed. No posting, changing profiles, tags or topics, signing,
publishing, opening Discussions or modifying live Pages.

Add a concise maintainer review routine to the existing release guidance.
Use release-pins, docs-site and package checks. Close actual gaps with focused
offline assertions for example commands, link targets, public metadata and
private content, avoiding a snapshot of marketing prose. Run the existing
docs-site-build --screenshots outside the repository when the environment
supports it, preserving the current local-only site build policy. Record
desktop and phone, both themes, keyboard and accessibility results, including
blocked checks. A clean local fixture should reproduce the documented path.
Do not start a paid provider, public PR or real autonomous run to test copy.
Keep simulated steps explicit. Record release, build, evidence and outstanding
owner decisions in a dated unsigned report excluded from the site.

### 5. Document the workspace when its evidence exists

NCW-032 delivers the workspace acceptance record. After that record and the
claims review, prepare a separate candidate guide for the Planner conversation,
optional research and citations, preview, formal plan, explicit release,
Inbox decision, steering, pause, Reviews, recovery and opt-in automation.
Use verified screens, naming and limitations from the candidate. Keep it
outside published and consumer paths until a matching release and public
approval. Distinguish the existing ticket planner from the new guided chat.
Show where research needs a provider and consent. Note partial or unavailable
agent support. An unsigned report is evidence of checks only. Include a
promotion checklist covering replaced screenshots and obsolete instructions.

### Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-NPG-001 | None | Establish the tagged sample and public README |
| TASK-NPG-002 | TASK-NPG-001 | Reproduce that sample through the guides |
| TASK-NPG-003 | TASK-NPG-002 | Capture the verified walkthrough |
| TASK-NPG-004 | TASK-NPG-003 | Link real tour assets from Pages |
| TASK-NPG-005 | TASK-NPG-001 | Reuse the verified message for a private draft |
| TASK-NPG-006 | TASK-NPG-004, TASK-NPG-005 | Check all final surfaces and the draft together |
| TASK-NPG-007 | TASK-NPG-006, TASK-NCW-032 | Candidate-only supplement needs completed review inputs |

Check the worker base for each dependency. Keep the stable guide independent
of future Console delivery. Keep the public example in README, First change, the tour and guide indexes.
Link to docs/console.md and console-api.md. Those operator references stay
with the Console work. Use package-manifest.test.sh as an existing check only. A missing candidate feature cannot delay
corrections to released instructions.

## Risks / Trade-offs

Another release during preparation can invalidate screenshots and pins. Check
the target tag again before review. Resolve drift or explicitly hold promotion.
No public coverage claims from historical tests alone. Prefer a small tour with
verified images to an unmaintained video. Preserve user-facing anchors across
edits to avoid breaking installed docs.

## Migration Plan

Review changes on develop and use a local preview. Restore the previous pages
and assets as a unit if navigation or links regress. A maintainer separately
decides on release and promotion to main. Owners retain sign-off and publication.
