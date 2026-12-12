# Owner journeys

Each slice includes its operator documentation, upgrade path, refusal states and relevant
contract tests. Check paths include new suites to create. See implementation.md for milestones and interface contracts. Read design §3 for every
write and §7 for recovery. See the dependency table in design.md before allocation.

## 1. Workspace Experience

- [x] TASK-NCW-001 [standard] [~650 loc] Establish the new visual language on the live reference page and login.
  Follow design §1 and the workspace-experience requirement with the same title. Extend token roles, themes and component states. Build reference examples of density, actions, freshness, keyboard focus and actionable messages. Migrate login as the first real screen. Publish a concise UI review skill with examples in docs/console-design-system.md.
  Tests: small (token contrast, focus and busy/error states). Medium (render both themes and login success and refusal). Check: console/test/tokens.test.js, console/test/design.test.js, console/test/login.test.js.

- [x] TASK-NCW-002 [standard] [~780 loc] Navigate the responsive workspace without losing context.
  Follow design §1 and the workspace-experience requirement with the same title. Introduce route metadata in router.js and a responsive app.js shell with desktop rail, drawer and bottom navigation. Keep legacy hash links and hidden design route. Restore focus, scroll and filters and distinguish active parent sections.
  Tests: small (route aliases, invalid paths, history and focus). Medium (360 and 768 px navigation, long names and back from detail). Check: console/test/web.test.js, console/test/contract.test.js.

- [x] TASK-NCW-003 [standard] [~630 loc] See what needs attention and what is in development on Overview.
  Follow design §1 and the workspace-experience requirement with the same title. Compose shared attention, health and release reads into decisions, current feature progress, next eligible work and recent results. Use the existing refreshers and keep Delivery, Discoveries, Usage and Release deep links. Link each row to a concrete next step.
  Tests: small (grouping, ordering, empty and stale sources). Medium (shared reads across tabs and navigation to a decision). Check: console/test/cockpit.test.js, console/test/cockpit-health.test.js.

- [x] TASK-NCW-004 [standard] [~720 loc] Follow a feature from Board to detail with clear action labels.
  Follow design §1 and the workspace-experience requirement with the same title. Adapt Board and ticket views with owner stages, separate technical task filter, stage timeline, one primary action and a disabled reason. Explain rank versus execution priority and routine tickets. Preserve create, defer, restore, drop and reorder with keyboard alternatives.
  Tests: small (stage matrix, routine exceptions, labels and forms). Medium (create, filter, move, reopen and restore selection). Check: console/test/ds-board-ticket.test.js, console/test/ticket-view.test.js.

- [ ] TASK-NCW-005 [standard] [~640 loc] Distinguish agent activity from display and settings controls.
  Follow design §1 and the workspace-experience requirement with the same title. Migrate Agents, Session, Usage and Settings to shared toolbars and status rows. Retain raw output access and historical signals. Name pause as display-only, Refresh as secondary and settings changes as tracked requests. Explain provider availability and project-specific limits.
  Tests: small (activity, freshness, unavailable model and historical signal). Medium (pause and resume, provider request preview and keyboard path). Check: console/test/session.test.js, console/test/settings-request.test.js, console/test/overview.test.js.

- [x] TASK-NCW-006 [standard] [~600 loc] Use the roadmap and dependency graph as two views of the same work.
  Follow design §1 and the workspace-experience requirement with the same title. Provide shared selection, compact change rows, timeline legend, conflict explanations and a text alternative. Retain graph history and the Move menu. Explain that roadmap ordering alone does not authorise starts.
  Tests: small (allowed placements, graph text, selection and suggestions). Medium (drag alternative, stale version, mobile list and node deep link). Check: console/test/graph.test.js, console/test/roadmap-order.test.js.

## 2. Planner Dialogue

- [ ] TASK-NCW-007 [complex] [security] [~850 loc] Enrol an owner and resume private planning drafts on paired devices.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Implement owner-scoped draft list, new, rename, search and archive with authenticated reads and named grants. Add owner pairing and revocation without changing existing login privileges. Bind private state to the canonical project and enforce limits.
  Tests: small (ownership, state version, malformed IDs and redaction). Medium (pair, revoke, replay expired code, cross-repository access and restart). Check: console/test/planner-owner.test.js, scripts/console-planner-owner.test.sh.

- [ ] TASK-NCW-008 [complex] [security] [~950 loc] Have a streamed read-only planning conversation with Pi.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Host a dedicated restricted Pi RPC adapter behind nogg. Register only scoped readers and model completion, no implicit extensions. Show available model, effort, quota and running tool name. Build streaming, cancel and retry with sanitised text and no model control over actions.
  Tests: small (frame decoder, capability refusal and unsafe tool requests). Medium (fake Pi child, split frames, cancel, timeout, browser disconnect and child cleanup). Check: console/test/planner-chat.test.js, scripts/console-planner-pi.test.sh.

- [ ] TASK-NCW-009 [complex] [security] [~690 loc] Resume the exact conversation after interruption and manage its lifetime.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Persist turn IDs, model identity, cursor and pending acknowledgements. Restore after an offline gap, replay a bounded snapshot and fork from a selected turn. Support export, retention, archive, deletion and orphan cleanup without deleting formal evidence.
  Tests: small (duplicate IDs, cursor gap, stale edit and tombstone). Medium (exact resume, lost acknowledgement, fork and deletion of private attachments). Check: console/test/planner-recovery.test.js, scripts/console-planner-recovery.test.sh.

- [ ] TASK-NCW-010 [complex] [security] [~810 loc] Attach selected project evidence and files to an idea.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Provide a project chooser for tracked source excerpts, changes, Beads and discoveries with revision labels. Ingest bounded text, Markdown, inert PDF text and validated raster images with previews, removal and visible model limitations. Isolate extraction and reject active or unsupported content.
  Tests: small (type and size validation, symlinks, prompt injection and unsupported media). Medium (upload, strip metadata, choose source range, remove and expire attachments). Check: console/test/planner-context.test.js, scripts/console-planner-context.test.sh.

- [ ] TASK-NCW-011 [standard] [~630 loc] Guide a feature discussion while preserving free chat.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Offer optional interview prompts, suggested answers with tradeoffs, custom text, skip and revise. Remember open questions, decisions and reasons in the project language. Ship a shared planning-interview skill and integrate it with existing exploration guidance.
  Tests: small (language, skip, revise, contradictory answers and advice-only skills). Medium (resume an interview and switch between Explore and Design). Check: console/test/planner-interview.test.js, scripts/planner-skills.test.sh.

- [ ] TASK-NCW-012 [complex] [security] [~770 loc] Use Claude Code as a separately selected planning client.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Adapt the supported native structured stream to the chat contract with explicit capability checks and pinned identity. Confirm model, context transfer and possible charges on an explicit fork. Disable unavailable or overprivileged modes with reasons.
  Tests: small (runtime detection, event normalisation and authority refusal). Medium (stub Claude process, fork, cancellation and exact resume). Check: scripts/planner-claude.test.sh, console/test/planner-runtime.test.js.

- [ ] TASK-NCW-013 [complex] [security] [~770 loc] Use Codex as a separately selected planning client.
  Follow design §2–4 and the planner-dialogue requirement with the same title. Implement the same adapter contract for a supported Codex thread. Verify account and model availability without enabling a logged-out provider. Preserve thread identity, separate browser and CLI context and show unsupported tools.
  Tests: small (thread mapping, read restrictions, provider override and no fallback). Medium (stub Codex stream, exact resume, unsupported version and redacted errors). Check: scripts/planner-codex.test.sh, console/test/planner-runtime.test.js.

## 3. Planner Evidence

- [ ] TASK-NCW-014 [complex] [security] [~760 loc] Find project evidence with verifiable source references.
  Follow design §4–5 and the planner-evidence requirement with the same title. Build project-only lookup over bounded repository snapshots and explicitly allowed Bead and OpenSpec fields. Link claims to paths, commit and exact excerpt. Let the owner inspect, pin, remove and refresh stale evidence. Keep non-selected private history out.
  Tests: small (source deduplication, exclusions and changed commits). Medium (local lookup with outbound network disabled and a missing source). Check: scripts/planner-project-search.test.sh, console/test/planner-sources.test.js.

- [ ] TASK-NCW-015 [complex] [security] [~940 loc] Run opt-in public search and cite verified web excerpts.
  Follow design §4–5 and the planner-evidence requirement with the same title. Add one host-configured search provider and the public-page reader with strict network boundaries. Preview the actual query, consent and allowed data. Separate search snippets from retrieved text, show provenance and allow removing a citation. No mandatory external service.
  Tests: small (URL policy, redaction, redirect, query consent and response limits). Medium (stub search and fetch, timeout, cancellation, malicious text and quoted sources). Check: scripts/planner-web-search.test.sh, console/test/planner-sources.test.js.

- [ ] TASK-NCW-016 [complex] [~700 loc] Compare alternatives with bounded research and a source review skill.
  Follow design §4–5 and the planner-evidence requirement with the same title. Implement Project only, opt-in Auto, Research and separately confirmed Deep research. Preview and enforce aggregate calls, elapsed time and spend. Persist partial findings and distinguish observed fact, inference, uncertainty and conflicting claims. Ship source-quality examples and provider-independent evaluation fixtures.
  Tests: small (budget arithmetic, missing metering, source quality and contradictions). Medium (provider failures, cancel and restart without replay, opt-out and evidence export). Check: scripts/planner-research.test.sh, console/test/planner-research.test.js, scripts/planner-skills.test.sh.

## 4. Planner Transfer

- [ ] TASK-NCW-017 [complex] [~830 loc] Edit a versioned plan alongside the chat.
  Follow design §2, 5 and the planner-transfer requirement with the same title. Add Chat, Plan and Sources panes. Track goals, exclusions, users, options, decisions, risks, source IDs, acceptance scenarios and dependency proposals. Show a proposed section diff and accept or reject individual edits. Support manual edits, comments, comparison and restoration as a new revision.
  Tests: small (revision validity, comment anchors, rebase conflict and missing evidence). Medium (two tabs, phone pane switch, compare and restore). Check: console/test/planner-artifacts.test.js, scripts/planner-revisions.test.sh.

- [ ] TASK-NCW-018 [complex] [~670 loc] Review architecture diagrams and interface alternatives.
  Follow design §2, 5 and the planner-transfer requirement with the same title. Offer bounded graph and screen primitives with text equivalents. Render only validated local nodes and layout data with no raw HTML, scripts or external image loads. Record annotated selection, alternatives and rationale in the draft and preserve it on export.
  Tests: small (invalid graphs, safe text, cycles and missing labels). Medium (keyboard choice, narrow layout, reload and export). Check: console/test/planner-diagrams.test.js, console/test/planner-artifacts.test.js.

- [ ] TASK-NCW-019 [standard] [~660 loc] Review a scoped brief before any formal planning.
  Follow design §2, 5 and the planner-transfer requirement with the same title. Create a revision digest and preview of the exact shared text, public references, suggested task sizes, dependencies, collision warnings and unresolved scope. Select a coherent subset with prerequisites or revise an existing change. Ship a handoff skill that reuses OpenSpec rules and flags frozen work.
  Tests: small (cycle, dependency closure, secret removal, duplicate intent and freeze checks). Medium (redacted preview, existing ticket selection and private history exclusion). Check: console/test/planner-prepare.test.js, scripts/planner-skills.test.sh.

- [ ] TASK-NCW-020 [complex] [security] [~920 loc] Hand one approved revision to the formal planner exactly once.
  Follow design §2, 5 and the planner-transfer requirement with the same title. Extend the ticket planning path with a grant bound to the preview digest, project and target. Persist the request before side effects, create or link one human ticket, launch the established dedicated planner and show the lock owner and retry path. Preserve the existing manual flow.
  Tests: small (digest mismatch, target mismatch, duplicate request and consent). Medium (temporary repository with stub planner, lock contention, lost response and retry). Check: scripts/planner-transfer.test.sh, console/test/planner-transfer.test.js.

- [ ] TASK-NCW-021 [complex] [security] [~850 loc] Follow the formal plan through reviewable integration and recovery.
  Follow design §2, 5 and the planner-transfer requirement with the same title. Show evidence for validation, commit, task mapping, dependency wiring and base inclusion. Compare the result against the approved brief. Expose a safe continuation for failed materialisation, divergence or a missing integration. Reuse existing planning commands and never sign or force merge.
  Tests: small (commit ancestry, task identity, mismatched mapping and redacted errors). Medium (crash after commit, repeat materialisation and verify fast-forward recovery). Check: scripts/planner-integration.test.sh, console/test/planner-transfer.test.js.

- [ ] TASK-NCW-022 [complex] [security] [~790 loc] Release only an explicitly reviewed implementation scope.
  Follow design §2, 5 and the planner-transfer requirement with the same title. Show the actual plan, change, task list, parallel groups, access profile, cap, likely starts and unavailable costs. Let the owner keep work in backlog or separately approve a bounded release. Reuse ticket.release and store versioned scope, rechecking it at launch. Keep manual release available.
  Tests: small (scope, changed SHA, capacity, access and non-task Beads). Medium (concurrent manual release, denied grant and ineligible partial plan). Check: console/test/ticket-release.test.js, scripts/planner-release.test.sh.

## 5. Workspace Delivery

- [ ] TASK-NCW-023 [standard] [~690 loc] Triage decisions in one actionable Inbox.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Group existing facts by owner decision, review, operational problem and watch. Provide age, source, impact, explanation, recommendation, affected work and contextual action. Link CI, quota, discoveries and credentials to safe resolution paths. Keep deferred and superseded history distinct from resolution.
  Tests: small (dedupe, age, severity, stale sources and history). Medium (phone deep link, defer, restore and reconcile a resolved fact). Check: console/test/workspace-inbox.test.js, scripts/lib/console_api_attention_test.py.

- [ ] TASK-NCW-024 [complex] [security] [~910 loc] Answer one current worker question with a verified receipt.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Build typed option, free answer and defer controls for an eligible live Lead. Confirm target, instance, task, question and quoted answer. Revalidate at send, use existing verified transport, display queued, started, unknown and resolved separately. Keep unsupported targets read-only. Expose an explicit discussion link to a new private draft.
  Tests: small (role restrictions, stale identity, text limits, duplicate answer and unknown receipt). Medium (stub Pi inbox and supported CLI transports, timeout, retry reconciliation and wake dedupe). Check: scripts/console-decision.test.sh, console/test/workspace-inbox.test.js.

- [ ] TASK-NCW-025 [complex] [security] [~750 loc] Intervene in a running task or return a scope decision to planning.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Add bounded current-task guidance with a preview and verified receipt. Scope changes fork a draft. A separate stop action shows dirty state and preserves the worktree. Require confirmation and refuse unknown ownership. A stopped task returns through ordinary eligibility checks. Never expose a general terminal.
  Tests: small (target classification, scope changes, permissions and explicit stop). Medium (stale recipient, dirty tree, interrupted response and return to Planner). Check: scripts/console-intervention.test.sh, console/test/session.test.js.

- [ ] TASK-NCW-026 [complex] [~780 loc] Explain the real execution queue and let owners order eligible work.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Show running, eligible, waiting and unreleased groups with one next-step explanation. Preview and confirm an adopted roadmap revision. Persist queue priority separately from cosmetic rank. Provide drag and keyboard moves, optimistic version checks, blocked paths and a read-only selection preview.
  Tests: small (stable sorting, ties, dependencies, conflicts, adopted step and rank independence). Medium (stale reorder, mobile alternatives, changed roadmap and cold restart). Check: scripts/console-queue.test.sh, console/test/workspace-queue.test.js.

- [ ] TASK-NCW-027 [complex] [security] [~820 loc] Control which releases are eligible for automatic work.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Add a disabled-by-default Automation panel with per-revision enrolment and withdrawal, time zone and start window, budget, allowed routing, quota, capacity and pause of new starts. Expose policy preview, audit and configuration errors. Manual commands keep their own authority. Never implicitly authorise merges.
  Tests: small (time windows including DST, budget unknown, enrolment drift and missing setup). Medium (two owners changing policy, grant replay, revoke and refresh). Check: scripts/console-enrolment.test.sh, console/test/workspace-automation.test.js.

- [ ] TASK-NCW-028 [complex] [security] [~960 loc] Process authorised work through the existing orchestrator and launch path.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Provide a bounded admission command and explicit operator setup guide for an existing approved standing instruction. Reuse the common launch lock, live count, usage and supervised kickoff. Recheck release, snapshot, caller and scope at the last responsible moment. Record receipts and show why an item ran or waited. No scheduler, dispatch or wake changes.
  Tests: small (selector parity, no grant, pause, revoked approval, forecast and stable identity). Medium (stub supervisor concurrency, uncertain launch, restart and independent ready work). Check: scripts/workspace-admission.test.sh, console/test/workspace-automation.test.js.

- [ ] TASK-NCW-029 [standard] [~730 loc] Review a feature with evidence and request specific rework.
  Follow design §6–7 and the workspace-delivery requirement with the same title. Group scoped PRs, CI, screenshots, summaries, acceptance gaps and changed requirements in Reviews. Keep test proof, human judgment and Git status separate. Confirm accept, reject, defer, return to Planner or send to Leads using existing ticket paths. Link the original revision and history.
  Tests: small (partial evidence, stale CI, unsafe links, missing screenshot and verdict wording). Medium (review a changed plan, repeated rejection and confirmation on phone). Check: console/test/ticket-review.test.js, console/test/ticket-rework.test.js, console/test/ticket-results.test.js.

## 6. Workspace Readiness

- [ ] TASK-NCW-030 [complex] [~670 loc] Complete the mobile and accessible owner journey.
  Follow design §1–7 and the workspace-readiness requirement with the same title. Exercise and fix end-to-end keyboard and touch flows through the responsive shell. Add deterministic browser fixtures at 320, 360, 768, 1024 and 1440 px, both themes, zoom and long German text. Keep screenshots synthetic. Review semantic announcements, visible focus, live update stability and reduced motion.
  Tests: small (landmarks, names, focus restoration and reduced motion). Medium (browser visual comparison and keyboard-only journey across all five widths). Check: console/test/workspace-layout.test.js, scripts/console-workspace-browser.test.sh.

- [ ] TASK-NCW-031 [complex] [security] [~730 loc] Upgrade and recover an installed workspace without losing owner data.
  Follow design §1–7 and the workspace-readiness requirement with the same title. Verify all client assets, API schemas, skills, prompts, disabled defaults and adapter checks in the packed installer. Preserve user edits, isolate repositories and surface capability and migration diagnostics in doctor. Test backup, export and rollback with synthetic state and incompatible revisions.
  Tests: small (schema versions, missing provider, disabled feature and manifest coverage). Medium (two temporary repositories, interrupted migration and downgrade). Check: scripts/packed-console-workspace.test.sh, scripts/manifest-doctor.test.sh.

- [ ] TASK-NCW-032 [complex] [~180 loc: bounded live acceptance and evidence only] Prove the product journey on a disposable install and paired phone.
  Follow design §1–7 and the workspace-readiness requirement with the same title. Record a dated unsigned report with build, device, model, trace IDs, redacted screenshots, unresolved issues and teardown. Check owner onboarding, research with explicit budget, two drafts, contention, release, queue, pause, one answered blocker, CI failure, review, rework and recovery. No production loop, live customer data or self-signature.
  Tests: small (evidence checklist and redaction). Large (live scratch install with paired device and confirmed test provider only). Check: scripts/packed-console-workspace.test.sh, scripts/console-workspace-browser.test.sh.
