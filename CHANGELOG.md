# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/). Entries
before `v1.6.0` are not retroactively reconstructed here; see the Git tags
and GitHub Releases for that history.

## [Unreleased]

### Breaking: the Console, the dashboard and `nogg api` are removed

- Nogging no longer has the Console, the dashboard, `nogg console`, `nogg dashboard`, `nogg api`,
  `nogg ticket`, `nogg roadmap` or `nogg evidence`. The docs `console.md`, `console-api.md`,
  `console-design-system.md` and `dashboard.md` are gone, as are the Console and dashboard text of the
  other docs, the Console rules of the orchestrator prompts and the Console image section of the
  planning and Lead prompts; the tool map and daily workflow diagram sources no longer draw the Console.
  `update` removes the installed copies of the four docs under `docs/nogging/`
  and retires a leftover Console service and its secrets. The security model keeps the residual risk of
  a leftover Console state, including the trusted Codex level, which has no path rule. No 3.x release
  is cut from `develop`; a 3.x fix is branched from `v3.69.0`. (TASK-T3R-010)

### Three short skills for a Lead

- `nogging-ui`, `nogging-design-review` and `nogging-debugging` (each at most 60 lines) ship under
  `templates/skills/` and are installed under `.claude/skills/` and `.agents/skills/` in every
  `ceremony.mode`. The design review says so first when no browser or screenshot tool is available
  and never describes a screen it did not see; the debugging skill stops after three failed fixes with
  a breadcrumb and a discovery. `scripts/instruction-budget.test.sh` keeps the three files at 60 lines
  and the `templates/skills` group at 3,900 words. (TASK-LIS-009)

### Claude denies in every chat

- The tracked `.claude/settings.json` denies the command floor and `Read`/`Edit` of `~/.t3/userdata/**`,
  the Nogging bytecode key and `.nogging/state/console/**`, so a Claude chat T3 starts refuses them.
  `init` and `update` merge the same rules into a consumer's `.claude/settings.json` once, beside its
  own; `remove` takes out only those. The floor spells `mkfs.*` as `Bash(mkfs.*)`, the form Claude
  Code matches. These denies also reach the old orchestrator session until it is retired.
  (TASK-TCO-001)

### Orchestrator role for a T3 chat

- `templates/t3/roles/orchestrator.md` (at most 60 lines) is the role a Product Owner opens one T3 chat
  with: it opens planner and Lead children with `delegate_task`, records their returns with `nogg plan
  return` and `nogg bead return`, and holds the tier-to-model table. `init` and `update` install it under
  `.nogging/templates/t3/roles/`. `docs/using-with-t3.md` gains "Orchestrating in T3": opening children,
  returns, a child that asks, fails or never returns, entering a running child, models per tier, the guards
  and their limits, and what no longer holds compared with the session-based orchestrator. Two points stay
  unproven until TASK-TCO-004. (TASK-TCO-003)

### Planner hand-off for a T3 chat

- `nogg plan delegate <brief-bead> <planning-id> <description>` prints the one text a T3 `delegate_task`
  planner child gets for an open brief Bead, and `nogg plan return <brief-bead> --file <path>|-` checks the
  planner's return (change, planning commits on local `develop`, materialized Beads of that change, open
  questions) and records it as a `return:` note on the brief Bead; a refusal names the wrong part and writes
  nothing. The hand-offs of `plan delegate` and `bead delegate` each carry one line on how a child treats a
  message the Product Owner writes into its chat. (TASK-TCO-002)

### 4.0 migration for installed repositories (breaking)

- Nogging no longer writes `CLAUDE.md`. `update` takes the Nogging block out of it and deletes the
  file when nothing else is left. A `CLAUDE.md` with your own text stays, and Nogging makes Claude
  Code load `AGENTS.md` beside it: its Nogging block now only imports `AGENTS.md`. A `CLAUDE.md`
  that `bd init` writes during `init` with nothing but its Beads block is deleted again. Claude
  Code 2.1.277 or later is needed, and `doctor` warns about an older one and about a `CLAUDE.md`
  that hides `AGENTS.md`. This repository's `CLAUDE.md` and the shipped
  `templates/claude-block.md` and `templates/claude-block-lean.md` are gone. (TASK-LIS-006)
- `update` replaces the Nogging block in `AGENTS.md` with one block of at most 80 lines, in every
  `ceremony.mode`: an earlier full or lean block is replaced, and `templates/agents-block-lean.md`
  is gone. A local edit inside the markers is replaced as before; edits belong outside the
  markers. An `AGENTS.md` that is a link, not UTF-8 text or not a regular file, or whose markers do
  not pair up, is left unchanged with a warning. (TASK-LIS-002)
- The Nogging skills are now installed under `.claude/skills/` and `.agents/skills/` in every
  mode. (TASK-LIS-002)
- `update` removes the unmodified OpenSpec workflow skills, `.agents/skills/.openspec-target`, the
  Beads skill and `planner-handoff`, which Nogging no longer ships, and a skill directory once it is
  left empty. Unmodified means it matches the installed manifest or, without one, a release
  baseline. An edited copy, a link and an unreadable file are kept and named; a link is never
  followed; a same-named file Nogging did not record stays. Run `openspec init` or `bd setup
  codex` to get the upstream skills back. (TASK-LIS-004)
- Only the `code-reviewer` specialist ships. `update` removes the unmodified `architect`,
  `ui-ux-designer`, `backend-engineer`, `frontend-engineer` and `test-runner` definitions from
  `.claude/agents/`, decided by the installed manifest or a release baseline, and keeps and names
  an edited one, which no Nogging tool offers any more; Claude Code itself still loads every file
  in `.claude/agents/`, so delete a kept copy to be rid of it. A same-named file Nogging did not record
  stays. Pi's `specialist` tool and `session launch --agent pi --role specialist:<type>` know only
  `code-reviewer` and refuse any other type. The five personas leave the shipped config; persona
  entries for them in an installed `.nogging/config.json` stay and do no harm. (TASK-LIS-008)
- `doctor` no longer warns about a block that does not match the mode. (TASK-LIS-002)
- Rules that changed: `nogg test bead` runs in CI. A Lead pushes its own branch and opens a pull
  request, and never self-merges. A one-Bead session stops on a blocking discovery. There is no
  commit line range and no SHA list in the evidence note, and `AGENTS.md` (80 lines) links the
  README and the operating model instead of requiring them before work. (TASK-LIS-002)

### Fixed

- The task brief of `nogg bead context` now removes terminal control and bidirectional characters from a Bead's title, dependency titles, status and assignee, and labels the title as Bead data, not an instruction. (TASK-SH-001)

### Added

- Document planning and delegated Bead work in T3 threads without a Nogging session.

### Security

- `scripts/bootstrap` and the cloud session-start hook now check each downloaded nvm, dolt or bd installer against a SHA-256 pinned beside its version, and refuse (naming the tool and both digests, exiting non-zero) a download that differs. (TASK-SH-002)
- Pin `tar` to `^8.1.5` through a `package.json` override so `npm audit` reports no high-severity finding on the dev dependency tree. (TASK-SH-003)

## [3.69.0] - 2026-12-22

### Fixed

- If verification fails after `nogg worktree rebase --continue`, Nogging now reports the failure and records `verification-failed` instead of crashing. Each journal update replaces the file atomically. (ARD-001)

### Changed

- Console ticket, diff, work-record and plan routes now share the same bounded read helper. Their responses are unchanged. (ARD-002)
- Added regression tests for Tailscale Serve safety checks and for Console routes when required state or services are unavailable. (ARD-003, ARD-004)

## [3.68.0] - 2026-12-22

### Fixed

- Bootstrap now downloads the nvm, Dolt and `bd` installers in full before running them. If a download fails, bootstrap stops and names the affected tool. (ABS-001)
- Bootstrap now fetches the Beads installer from the same release tag as the pinned `bd` binary instead of the `main` branch. (ABS-002)

## [3.67.0] - 2026-12-22

### Changed

- Console Settings and usage pages now render update times from structured values without changing the displayed text. (AIU-004)
- New browser tests verify that chat never sends the original photo if decoding fails or the browser returns the wrong image format. (AIU-003)

### Fixed

- Cloud startup now downloads each Dolt and `bd` installer in full before running it. If a download fails, startup stops and names the affected tool. (AIU-001)
- The Console no longer submits notification changes or dismisses “Wartet auf dich” items if the CSRF token request fails or returns no usable token. (AIU-002)

## [3.66.0] - 2026-12-22

### Changed

- Console routes now share one source for owner identity and secrets. Separate modules handle ticket plans, results, release and review. (AKB-001, AKB-005, AKB-006)
- New browser tests cover page loading and cleanup, Queue drag handling, notification CSRF checks and image processing failures. (AKB-003, AKB-004)

### Fixed

- Console Settings now shows relative ages using the same formatting as other panels. (AKB-002)
- Cloud sessions fetch the Beads installer from a pinned tag. Version mismatches and failed version checks for `bd` or Dolt warn without stopping startup. (AKB-007)

## [3.65.0] - 2026-12-22

### Changed

- Four Console planner routes now share an owner check, and twelve snapshot routes share a read handler. (ACN-001, ACN-002)

### Fixed

- The orchestrator now replaces its stop record atomically so an interrupted write leaves the previous record intact. (ASE-001)
- The Console localizes usage counts and the pending Bead heading. The work record now explains that retries happen automatically instead of pointing to a missing button. (ACN-004)

## [3.64.0] - 2026-12-22

### Changed

- The CLI, planning and release tools, and Console share ID validation rules. Six Console routes now use the same parser for optional JSON bodies. (AOC-002, AOC-003, AIQ-001)
- Dedicated modules now handle token usage, orchestrator commands, Happier integration and recovery scans. The Console separates ticket and roadmap readers from evidence and roadmap updates. (AOC-004–012, AIQ-003–007)

### Fixed

- Seven CLI command loaders now preserve import errors inside a module instead of reporting the module itself as missing. (AIB-002)
- The orchestrator rejects noncanonical conversation IDs before looking them up in storage. (AIB-003)

## [3.63.0] - 2026-12-21

### Changed

- On the ticket page, reject without a browser dialog. The page now refreshes alongside the Board without overwriting typed text. Both views explain action results in plain German. (CS2-001, CS2-004, CS2-005)
- The release section drops the redundant Keep in backlog action. Review cards link to changes, and roadmap rows show Plan lesen alongside the plan details. (CS2-002, CS2-003)
- Each Wartet row has one way to open its ticket. Zurückgeben shows the note field immediately, and Ablehnen declines a Pi search request directly. Common Board moves are available on the card itself. (CS2-006, CS2-007)
- Chat offers Neuer Chat and retry from the landing page. Wide screens use the same reading and sending controls as phones. At the recording limit or when you tap Senden during recording, the transcript goes into the input field without sending a message. (CS2-008–010)
- The plan draft page has one creation action and keeps unsaved edits when reopened. Sitzung directs you to chat, and settings ask for confirmation only when starting a Lead. (CS2-011–013)
- Failed page loads offer a retry or a way back. Verbrauch updates without a manual refresh button. (CS2-014, CS2-015)
- Device registration uses Registrieren rather than Anmelden and offers Zurück after registration or pairing. On a registered device, turn on notifications with one tap under Dieses Gerät on Mehr. (CS2-016)
- A hidden Console tab can load a new build automatically when there are no unsaved changes. (CS2-017)

## [3.62.0] - 2026-12-21

### Added

- Senden opens the starting conversation at its own address; it shows the owner's bubble and becomes the real chat. (SNC-006)
- The conversation list is one flat list with titles and a collapsed Beendet line; chat landing rows carry the conversation title. (SNC-007)

### Fixed

- An unchanged resend of a start text keeps its key, since the text is trimmed once. (SNC-006)

## [3.61.0] - 2026-12-21

### Added

- A new chat defaults to the first ready planning runtime, and the + opens one Neuer Chat sheet that starts with one Senden. (SNC-001, SNC-002)
- The sheet hands its text to the Board form; the Planer create button is renamed Neuer Entwurf. (SNC-003)
- Pending chat starts are kept per tab and resumed on load; only running starts count toward the cap. (SNC-004)
- A worker question is answered with one tap or one Senden, with no confirmation. (SNC-008)
- A Wartet row defers one day with one Später. (SNC-009)
- A review is given back in one step after the note. (SNC-010)
- A Board card is dropped in one inline step with a required reason. (SNC-011)
- Mehr is one flat list with Hilfe and theme rows. (SNC-013)
- A new chat is the first entry of the conversation list at once. (SNC-005)

### Changed

- A ticket is rejected without a destination choice. (SNC-012)
- Live pages drop the manual Refresh; failed reads retry. (SNC-014)
- `@fission-ai/openspec` is bumped from 1.14.3 to 2.4.1.

### Fixed

- Codex rollouts are found by start day and with large headers. (HS6-001)
- Machine-made Claude and Codex user rows are shown as System. (HS6-002)
- A quiet chat tail reads the newest messages instead of resetting. (HS6-003)
- A sending bubble settles once on gap, page and latest reads. (HS6-004)
- Chat reads, form-token reads and send POSTs end after 25 s. (HS6-005)
- A bounded recovery keeps the dropped range as a gap. (HS6-006)
- Gap, older and latest reads stay anchored at the top visible message. (HS6-007)
- The first open uses the baseline; the switcher re-reads sessions itself. (HS6-008)
- Inline code and table cells wrap on a phone, and every unread row is marked. (HS6-009)
- Chat Markdown renders tables after paragraphs, nested lists, list fences and in-word underscores. (HS6-010)
- Markdown in chat rows keeps code blocks, lists and emphasis. (HS6-010)

## [3.60.0] - 2026-12-21

### Changed

- Five unreferenced functions, the unused Bead detail view and the retired dashboard Bead and change list views are removed. (AVG-001, AVG-002)
- One Bead id rule is shared in `scripts/lib/bead_id.py`. (AVG-003)
- `nogg discoveries` and its acknowledgement ledger move to `scripts/lib/discoveries_cli.py`. (AVG-004)
- The `nogg planner` verbs, host builders and login probes move to `scripts/lib/console_planner_cli.py`. (AVG-005, AVG-006)
- `nogg bead context`, `progress`, `discovery`, `checks` and `handoff` run from `scripts/lib/bead_cli.py`; behaviour is unchanged. (AVG-007, AVG-008, AVG-009)

### Fixed

- The bead context start hook stays fail-open when `bead_cli.py` fails to import.

## [3.59.0] - 2026-12-21

### Changed

- One shared chat-send contract fixture is run by the Python and the JS tests. (AKJ-001)
- Unused `dashboard_cache` code is removed. (AKJ-002)
- `nogg ticket chat-send`, `answer` and `intervene` move to `scripts/lib/console_send_cli.py`; behaviour is unchanged. (AKJ-003, AKJ-004)

### Fixed

- Paging far up in a very long conversation leaves no unmarked hole, and "Zur neuesten Nachricht" re-reads the latest snapshot. (HS5-001)

## [3.58.0] - 2026-12-21

### Added

- A "Ganzen Text lesen" button on a shortened chat row reads the whole message. (HS4-003)
- The open chat's title shows a dot and the count of other conversations with unread messages. (HS4-004)

### Changed

- The security docs word the resend rule precisely. (HS4-001)

### Fixed

- The resend timer test uses a fixed clock.

### Security

- `nogg api chat --message` and `GET /api/v1/chat/<id>/message` read one shortened message whole. (HS4-002)

## [3.57.0] - 2026-12-20

### Added

- A session started from this device marks its first reply unread. (HS3-008)
- An end-to-end test walks the + sheet start through to the new session's first reads, and the docs state the stage-3 chat hub rules. (HS3-012)

### Changed

- A conversation whose read failed keeps an inactive composer with the reason and the orchestrator fallback. (HS3-007)
- Going offline keeps the page and the draft and shows a compact line. (HS3-009)
- A refused planner-draft turn keeps the text. (HS3-011)

### Security

- An unconfirmed send offers one resend with the same idempotency key, from 90 s until 8 min. (HS3-010)

## [3.56.0] - 2026-12-20

### Added

- Start progress, a German sentence per refusal code, and a link to an undelivered first message. (HS3-004)

### Changed

- The + sheet offers only runtimes the planning routing lists at the chosen tier. (HS3-001)
- A young session shows "Sitzung startet" and retries by itself. (HS3-003)
- The conversation switcher re-reads the session list and says when it cannot. (HS3-006)

### Security

- `session.start` refuses an unlisted runtime with `agent_not_listed` before any grant. (HS3-002)
- The first message of a Console-started session shows as the owner's. (HS3-005)

## [3.55.0] - 2026-12-20

### Fixed

- Console restart signals are handled without an inherited signal mask. (CHF-001)
- The model switch shows only fixed words, never nogg error text. (CHF-002)
- Chat image reads tidy old copies at most once a minute. (CHF-003)
- Stale temporary index files are removed, and a failed save is logged safely. (CHF-004)
- Session stop removes the session's chat image copies. (CHF-005)
- Chosen options are clearly filled in the other menus. (CHF-006)
- Under reduced motion the chat follows a new message at once. (CHF-007)

## [3.54.0] - 2026-12-20

### Added

- Chat images reach a running Planner or Lead as a git-ignored copy in its worktree. (CAI-001)
- The uploading device sees its own sent images as thumbnails through an authenticated read. (CAI-002)

### Fixed

- The + sheet shows the chosen option clearly, preselects nothing and shows the Weiter result. (SPEC-bsfp2)
- The page uses the shared Bead id rule. (AKH-002)

## [3.53.0] - 2026-12-20

### Added

- Attach a photo or screenshot in the Console chat; metadata is stripped and the image reaches the agent as a file path. (CIM-002)
- Chat images are retained for 1 hour while unsent and 14 days once sent, capped at 200 MiB or 500 files. (CIM-003)
- The orchestrator's model can be switched from the ⋯ menu; each switch is audited. (CIM-004)
- A Planner can be started from the + sheet with Claude, Codex or Pi, and stopped from the chat menu. (CIM-005)

### Fixed

- Chat bubbles stay inside the pane. (CIM-001)
- The phone composer fits the pane again, and the CSP allows blob: thumbnails. (SPEC-xzop0)

## [3.52.0] - 2026-12-19

### Added

- Arbeit › Agenten lists the agents as rows, and an agent strip with a sheet sits above the chat composer; Fähigkeiten moved to Einstellungen. (CFT-002)
- A chat switcher sheet picks a named target; a target that is not running falls back without sending anything. (CFT-003)
- The ticket page is segmented into Überblick, Plan, Änderungen, Nachweise and Details, with "Mit dem Agenten sprechen". (CFT-004)
- A desktop layout from 1024 px adds a side panel, and from 1440 px a ticket opens as a pair. (CFT-006)

## [3.51.0] - 2026-12-19

### Fixed

- Chat send works again: the "+" quick-capture sheet no longer stays over the chat composer. It closes on a scrim tap and on any route change, and the chat "+" closes the ⋯ menu first. (SPEC-f5dam)

### Added

- Console Stage 3 first slices: Arbeit › Aufgaben groups tasks by stage with "Braucht dich" pinned on top, following the work-stage rule. (CFT-001)
- A planner draft opens in chat first, with Plan and Quellen as sheets. (CFT-005)

## [3.50.0] - 2026-12-19

### Added

- Console Stage 2 of the chat-first concept, "Antworten, wo es fragt": Pi search requests and the questions of blocked Leads appear as cards on Wartet and pinned above the chat composer; one shared Pi search read feeds the Wartet badge. (CST-001)
- A review is judged on its Wartet card with accept, reject and a merge hint; a one-shot prefill hands text only to an explicit orchestrator conversation and never sends by itself. (CST-002)
- A "+" quick-capture sheet opens from the shell and chat headers and offers five outcomes behind Weiter; its prefill never sends. (CST-003)
- A notification tap lands on Wartet's newest card, also after a cold start, through an allow-listed pending target. (CST-004)

## [3.49.0] - 2026-12-19

### Added

- Console Stage 1 of the chat-first concept: navigation by four destinations, Chat, Wartet, Arbeit and Mehr, with an Arbeit segment row and a Mehr page. (CFS-001)
- "Wartet auf dich" gets one health row, and Mehr › Lieferung & Verbrauch groups delivery and usage in tabs; old addresses redirect. (CFS-002)
- Mehr › Reihenfolge: Queue, Roadmap and Automation become tabs with a Graph button. (CFS-003)

### Security

- A Pi search approve or decline now needs the enrolled owner device; an ambiguous owner is refused with `owner_required`, and the approval card posts to the owner path. (CFS-004)

### Changed

- The Console code is split further without changing behavior: chat row adapters, sender and paste classification, transcript line processing, display sanitization, the unread reader, inline-image removal (`console_chat_images`), the attention session reader, the API envelope contract, reader framing and lifecycle, a shared event-line reader, and the watch transport, sources and comparison each live in their own module. The package ships and checks each new module. (AJD..AJQ)

## [3.48.1] - 2026-12-17

### Security

- The Console API identifier checks (Bead IDs, change names, session names, task IDs and ticket tokens) now anchor at the true end of input, so a value with a trailing newline or trailing whitespace is refused instead of accepted; every shared ID copy is bound to the `console_ids` module. (CIA-001)

### Changed

- The Console chat code is split further without changing behavior: time presentation in `chat-time.js`, row presentation in `chat-rows.js`, status and question presentation in `chat-status.js`, the chat question reader in its own server module, and source-time normalization in `console_chat_time`; the package ships and checks each new module. (AIY-001, AIZ-001, AJA-001, AJB-001, AJC-001)

## [3.48.0] - 2026-12-17

### Added

- A Console chat message appears at once when sent and settles one to one with its confirmed copy; a send without a confirmed reply (a server error or a reply without a result) is marked unconfirmed, and that mark fades after a bounded time. (COS-001)

### Changed

- The Console chat code is split into clearer modules: one sender entry point for every chat adapter, shared identity and line-ending rules, a guarded sender lookup, chat read state in `chat-read-state.js`, alignment in `chat-alignment.js`, and API identifier patterns bound to a shared `console_ids` module. (CCA-002, CCA-003, CWA-001, CWA-002, CWA-003, CWA-004)

## [3.47.0] - 2026-12-17

### Added

- A chat message that carries screenshots shows how many images it holds, read without loading the image data, and a text the transcript cut short is marked as cut. (CX5-004)

### Changed

- The Console documentation explains the limit of chat digest replay and that the "Du" label is not proof of authorship. (CXH-001)
- New tests cover the chat CLI send receipt location, the sender wrapper for specialists, hidden characters and pastes, and an unread state that sender wrapping and receipts leave unchanged. (CXH-002, CXH-003, CXH-004)

## [3.46.0] - 2026-12-17

### Added

- A Claude runtime error shows as a notice of the runtime instead of as the agent's reply, and a usage limit or a dialog waiting at the terminal shows one compact line at the newest end of the conversation. (CX5-002)

### Changed

- On a phone the reply field is the dominant element of the reply area, starts at about three lines and grows before scrolling; the dictation explanation shows on demand instead of as a persistent sentence. (CX5-005)

### Fixed

- Every transcript adapter removes hidden characters before the sender rule, so a zero-width character or byte-order mark before a delivery can no longer make it show as the owner's message. (CX5-001)

## [3.45.0] - 2026-12-17

### Added

- A long Console conversation shows its first message at the top, with its sender and time, and "Zum Anfang" reaches it. (CX4-002)
- While the selected agent is working, the chat shows one compact working line that names it. (CX4-004)

### Changed

- The unread read and the conversation selector put conversations that have not ended first, so running Planners and Leads get unread marks and are listed at the top. (CX4-003)

### Fixed

- The Claude transcript adapter reads only conversation rows and removes a runtime paste wrapper before the sender rule, so deliveries no longer show as the owner's messages and repeated rows no longer mark read replies unread. (CX4-001)

## [3.44.0] - 2026-12-17

### Added

- The Console conversation selector marks conversations with unread agent replies, and the Chat tab counts them, from a bounded read of each agent's newest cursor. (CX3-004)
- Devices that opt in get a notification for a new Orchestrator reply; Mehr offers the reply choice, and tapping the notification opens the chat. (CX3-005)

### Fixed

- A transcript line too long to read counts as unknown instead of breaking the unread read, and one bad transcript no longer spoils the others. (CX3-005)

## [3.43.0] - 2026-12-17

### Added

- The Console chat shows a message queued for a busy Claude agent at its place in the conversation, once, with the usual sender rules. (CX3-001)
- A question dialog a runtime opens appears in the chat as one compact question with its choices, then its answer; while open, the chat says it is answered at the terminal. (CX3-003)

### Changed

- The Claude Orchestrator asks the Product Owner in plain chat text with numbered choices instead of the terminal question dialog. (CX3-002)

## [3.42.0] - 2026-12-17

### Changed

- **Breaking:** Node.js 22 is the minimum. Node 18 (end of life 2025-04-30)
  and Node 20 (end of life 2026-04-30) are no longer supported: the
  installer preflight refuses them with an upgrade hint, `engines` declare
  `>=22`, and `nogg doctor` names Node 22+ as the baseline. The bootstrap
  now accepts any Node major of 22 or newer and upgrades only a missing or
  older Node (to 22). Upgrade Node, e.g. with `nvm install 22`, before you
  update. (AIP-003)
- An enrolled device that dictates or gives consent in the Console needs no step-up code any more; the unused chat step-up grant, route and view state are removed. (AIP-002)
- The Console lists stamped scripts and styles only under the build prefix. (AIP-004)

### Fixed

- Dictation and consent requests are rate-limited per session and per Console. (AIP-001)

## [3.41.0] - 2026-12-16

### Changed

- An enrolled, logged-in device can dictate into a Console chat without a step-up code; dictation still needs an installed local recognizer. (CVD-001)
- A Console chat read error shows as a compact notice that clears itself once reading works again, with automatic retry; the transcript and composer stay usable. (CERCHAT-001)
- An open Console page detects that the Console restarted with a new build and offers one safe reload that keeps the draft; each build serves its assets under its own path, so no stale shell stays cached. (CERCHAT-002)

## [3.40.0] - 2026-12-16

### Changed

- On a phone (below 768 px) an open Console chat conversation fills the visible screen without the app header, bottom bar and running strip; the composer sits on the keyboard, and a one-row header shows back, agent name and status dot with the rest in an overflow menu. (CPY-003)
- Scrolling up in a Console chat conversation loads older messages in pages, keeping the reading position. (CPY-004)

## [3.39.0] - 2026-12-16

### Changed

- The Console chat opens a conversation at the newest message and keeps the reader pinned there on every width; a pill offers the jump back when new messages arrive while scrolled up. (CPY-002)

## [3.38.0] - 2026-12-16

### Changed

- The Console chat composer is in view from the first paint, and the send tap is the confirmation: no separate confirm row or second tap. (CPY-001)
- After a send the page shows the sent message instead of a success notice; the sending state resets even when a send fails.
- The chat view is split into landing and conversation, and the chat route builds its error answer in one place. (AIK-005)

### Fixed

- The chat poll reads its own record, opens the transcript once and redacts only what it answers. (AIK-002)
- Chat date formatters are reused and the chat history's ordered list stays frozen until it changes. (AIK-001)
- Push contacts are restricted to printable ASCII and a plain mailto local part. (AIK-003)

## [3.37.0] - 2026-12-16

### Added

- The Console shows a sent text as a pending owner message at the transcript end and hands started, queued and unverified sends to the transcript. (CPX-007)
- The Console chat appends new messages instead of rebuilding the list. (CPX-008)

### Changed

- The config docs advise a role mailbox for the push contact instead of a literal address.

### Fixed

- Session emit, signal, completion check, `session_store` and `launch_scope` refuse a malformed `NOGG_SESSION_NAME` before using it in a path. (AIJ-004)
- Console chat headings and table separators parse in linear time, also on CR and Unicode line separators. (AIJ-002)
- Console harness-tag rows are classified by a linear forward scan. (AIJ-001)
- The Console push contact requires a host and is checked again before signing.

## [3.36.0] - 2026-12-16

### Added

- The Console chat shows day labels, short times and grouped bylines, with day words and a beginning marker in German and English. (CPX-006)
- Console messages render safe headings, pipe tables, quotes, rules and a copy row above code. (CPX-005)
- The Console chat header is one row, with a frameless pane, the idle strip hidden and placeholder and empty text. (CPX-004)
- Machine-made transcript rows are classified as system, shown folded and kept out of unread. (CPX-003)

### Changed

- The `nogg api` verbs live in `scripts/lib/api_cli.py`. (AIH-003)
- A plain session emit hook is served from `scripts/lib/session_emit.py`, with one secret-redaction rule in `scripts/lib/secret_redaction.py`. (AIH-001)
- `scripts/nogg` drops dataclasses and defers rarely used imports for a faster start.

### Fixed

- The session hook path defers a bare `.git`, `core.worktree` or an include to Git. (AIH-001)

### Changed

- The `nogg api` verbs move into `scripts/lib/api_cli.py`, which only `nogg api` loads; the attention and health reads share one session classifier. (AIH-003)

## [3.35.0] - 2026-12-16

### Added

- The Console chat shows a 44 px mark-read control and the latest count badge; on a phone a message counts as read once it was fully shown, never past an unseen message or an open gap. (CPX-002)
- `nogg api version` reports a validated `console.notifications_contact`, and push authorisations are signed with it. (AIH-005)

### Changed

- The Console chat composer is shown at once as one compact row, with no Reply step for a ready conversation. (CPX-001)

### Fixed

- The Console starts its one reader only while serving; the reader leaves any compile failure to the child and waits out closed outputs. (AIH-002)

## [3.34.0] - 2026-12-16

### Added

- The Console chat landing says when no orchestrator runs and lists the recorded conversations. (AIG-004)

### Changed

- The ticket board and plan verbs move into `scripts/lib/ticket_cli.py`; the live-Lead rule and Lead start are defined once, and release, rework and settings move out of `scripts/nogg`. `concurrent.futures` and `urllib.parse` are imported only where used. (AIG-005)

### Fixed

- The Console chat keeps its transcript when a poll brings nothing new; a retry clears a failed first read's card and busy chat reads are waited out. (AIG-001)
- The reader inherits compiled library code, guards its fork and ends its process group before reaping. (AIG-002)
- A send whose token step fails keeps the draft and says nothing was sent; the composer is drawn at once. (AIG-003)

## [3.33.0] - 2026-12-16

### Changed

- `nogg doctor` and its diagnostics move from `scripts/nogg` into `scripts/lib/doctor_cli.py`, loaded only when doctor, audit or validate's report runs; a missing module is named. (AID-003)
- The write guard resolves canonical state with at most three Git processes, and the CLI imports `urllib.request` only for the GitHub App request. (AID-005)
- The waiting record builds its live keys only past its bound and on dismiss. (AID-006)

### Fixed

- The composer drops a spent dictation grant and offers the step-up again; a grant covers one recognized utterance. (AID-001)
- The Console API's diff read stops Git at its bound, and the bounded reader keeps only a bounded part of stderr. (AID-002)
- A live redraw keeps the release disclosure open. (AID-004)
- A chat send without an owner cookie names the enrol fix; `owner_required` and `login_required` have their own reply text.

## [3.32.0] - 2026-12-16

### Changed

- The Console keeps one reader process that compiles `scripts/nogg` once and runs each `nogg api` read in a fresh forked child; `caller`, `watch`, `ticket` and `planner` calls and any read the reader cannot serve still run as separate processes. (AIC-001)
- `scripts/nogg` loads every library module lazily through one rule, from the running copy's `scripts/lib`, with no `__pycache__` read or written; the duplicate constant is removed. (AIC-006)

### Fixed

- A ticket's title, description and move reason and the planner source path are refused for every hidden character of the one Console rule; chat send, voice draft and Pi search are tested against the shared fixture. (AIC-002)
- A live ticket page redraws the "Nächster Schritt" card and keeps a running action's controls disabled; the Board applies its roadmap, sessions and delivery reads only when newer than the last applied. (AIC-003)
- A full waiting record drops expired deferrals first, then keys no row of the waiting list holds, then the oldest; a return time must be an ISO date and time with a zone. (AIC-004)
- The default confirmation question and the Roadmap move reasons come from the message table in German and English; each message key is written once per catalog. (AIC-005)

## [3.31.0] - 2026-12-16

### Fixed

- Every Console server module and Console script takes hidden characters from the one Console rule (Unicode `Cc`, `Cf`, `Zl`, `Zp`), each keeping its own line-feed, tab, replace-or-refuse and length choices. (AIX-001)
- The diff read hides a branch file whose earlier name in the branch's commits is sensitive, or whose history could not be read; it finds copies, weak and merge renames and runs Git in the C locale. (AIX-002)
- A push notification counts the rows the phone bar shows beside "Wartet auf dich", and only a new or changed waiting row triggers one. (AIL-001)
- A quiet Chat page reads at most every 15 s and at once on news; browsers asking for the same session and cursor share one read. (AIL-002)
- A dismissal that could not be saved shows its row again; return times are bounded to seven days and expired deferrals are dropped first; a notification tap reaches the list beside an uncontrolled window. (AIL-003)
- Diff comments lose hidden characters, so a quoted reject note passes its check; the changes page says why comments are unavailable. (AIL-004)
- An unverified send offers its exact text back to the composer; first-run guide links name their page as the phone bar does. (AIL-005)
- `nogg api plan` reads each Git answer only up to its bound, so a very large file on `develop` no longer passes through memory. (AIL-006)

## [3.30.0] - 2026-12-16

### Added

- The Console speaks German: a `lang=de` page takes every Console-owned text from the message table, from the ticket, inbox, session, overview, create and planner views to login, build, roadmap and search, and a fixture check keeps Console text in the table. (CAX-009)
- A five-step first-steps guide, starter ideas and empty-state actions with a folded terminal command. (CAX-009)

### Fixed

- The English catalog carries no German copy; plan tabs and push texts come from the message table. (CAX-009)
- Test-integrity diffs split at line feeds only, so a U+2028 in a line can no longer hide removed checks. (AIX-003)

## [3.29.0] - 2026-12-16

### Added

- Read one Bead's changed files in the Console at `#/ticket/<id>/changes/<bead>`, each diff scrolling in its own box, through the new read-only `nogg api diff <bead>` and `GET /api/v1/diffs/<bead>`; the verb is bounded, cuts at a whole line and hides sensitive and credential files, even when renamed later. (CAX-005)
- Comment on diff lines in the Console and quote them into the reject note. (CAX-006)

### Changed

- The Console watch reads session liveness once per rebuild, and `doctor` and `recover` read worktree integrity, the upstream tree and the session store once per call. (AIN-001, AIN-002)
- The write guards start isolated with `python3 -I -B`; `update` carries the isolated Antigravity guard command.

### Fixed

- One hidden-character rule now covers owner-facing Python text, Console scripts, the diff reader, stored diff-comment paths and planner deltas, so invisible format characters such as U+2028 never reach the owner; file names in comments and diffs stay on one line. (AIN-004)

## [3.28.0] - 2026-12-15

### Added

- Open a ticket in the Console on a **Nächster Schritt** card that holds the next action with the section's own control; Board cards of human tickets show task progress, a running Lead and CI badges, and Chat shows a read-only **Läuft gerade** strip. (CAX-003, PR #866)
- Add **Ideen** to the Console phone bar (Chat · Wartet auf dich · Arbeit · Ideen · Mehr) and a **Neue Idee** form that takes an idea to a planner draft or a prefilled New ticket form; `#/planner/new?q=` prefills the idea as text and never acts. (CAX-002, PR #868)
- Install the Console as an app: a German web manifest and a service worker that caches only the running build's app shell, never `/api/` or login; offline it shows *Keine Verbindung zur Console*. The CSP adds only `manifest-src 'self'` and `worker-src 'self'`. (CAX-007, PR #870)
- Read a plan in the Console at `#/plan/<change>` (Vorschlag, Design, Aufgaben, Anforderungen) through the new read-only `nogg api plan <change>` and `GET /api/v1/plans/<change>`; *Kommentar an Planer* opens a prefilled Neue Idee and sends nothing. (CAX-004, PR #871)
- Opt in to Console push notifications for *Braucht dich* and *Info* on an enrolled device; off by default. A push carries no payload: the service worker fetches only counts over the tailnet, and a tap opens Wartet auf dich. Pushes go only to allow-listed push services. (CAX-008, PR #874)

### Changed

- Make **Wartet auf dich** the one Console list for decisions, reviews and failures; old Inbox and Reviews addresses open it with the matching row expanded, and dismissals and deferrals are held per enrolled owner across devices. (CAX-001, PR #867)
- Run `writer-check`, `task-tick-check` and `fast-lane-check` from small `scripts/lib` modules without compiling `scripts/nogg`; every `nogg` command starts as `python3 -I -B`. (AIE-002, PR #865)

## [3.27.0] - 2026-12-15

### Added

- Warn in `nogg doctor` when Git does not run Nogging's pre-commit, commit-msg, pre-push or pre-rebase hook; never a failure, exit code unchanged. (AIW-002, PR #856)

### Changed

- Read each source once per call in `doctor`, `validate`, `audit` and `recover`, with output unchanged; `doctor` and `recover` start far fewer processes. (AIV-003, PR #851)
- Keep compiled launcher code in the Git common directory for every caller; the sandbox broker, task-tick check, session launch and the Antigravity guard compile from source. (AIS-001, PR #853)
- Read Claude and Codex transcripts for usage collection through a per-transcript cursor that streams only newly appended lines. (AIW-003, PR #857)
- Classify each Bead once per call in archive readiness and the completion check; the commit check walks history only for changes missing from HEAD. This repository's CI job pattern is `^checks$`. (AIE-003, PR #860)
- Decide the OpenSpec write boundary in the Claude and Antigravity guards from the small `scripts/lib/openspec_guard.py` module instead of all of `scripts/nogg`. (AIE-001, PR #861)

### Fixed

- Find the planning lock, OpenSpec sentinel and Console ticket locks from the current root, so tests cannot lift a live planning lock. (AIW-001, PR #855)
- Stop and name processes a test leaves running, and give each test its own tmux directory. (AIS-002, PR #858)

## [3.26.0] - 2026-12-15

### Added

- Check one change with `nogg validate <change>`; planners validate their own change. (AIV-002, PR #846)
- Index pending discoveries in `nogg discoveries` with one tracker read and one short line each; `--show <id>...` prints whole notes, `--full` the previous output and `--change <name>` one change's discoveries. The `/discovery-review` and `/plan` prompts read the index first. (AIV-001, PR #844)

### Changed

- Read session records, secrets and canonical state once per `nogg` call, bound the launcher caches, and make `nogg api` reads faster. (AIT-002, PR #838)
- Run every `scripts/**/*_test.py` exactly once in the Nogging repository's full test run, so all Python tests run in CI. (AIF-001, PR #840)
- Move the `worktree` and `pr` commands into `scripts/lib/worktree_cli.py`, with behaviour unchanged. (AIF-003, PR #847)
- Poll six Console views through one shared poller: at most one read at a time, an immediate read when the tab becomes visible, older answers ignored and hung reads given up after 25 s; after an idle period the server waits up to 5 s for the refresh. (AIV-005, PR #845)

### Fixed

- Keep the launcher's persistent bytecode cache private and per trust level, use it only for lowest-trust callers, and never load a symlinked or foreign-owned entry. (AIF-002, PR #841)
- Make Console actions never throw: a network failure ends with a visible error, a failed status read is retried, a retried form reuses its idempotency key, and every action button leaves its busy state. (AIV-004, PR #843)

## [3.25.0] - 2026-12-15

### Added

- Name failed suites in test run records, and list the most often failing suites in `nogg test report`. (AIR-004, PR #822)
- Add an unsigned screenshot re-acceptance report for the updated Console chat. (CCC-005, PR #827)

### Changed

- Lay out Console chat messages calmly: agent messages full-width and frameless, owner messages compact right-aligned bubbles, unread shown as an accent dot. (CCC-003, PR #819)
- Load usage reports (`nogg api usage`, `nogg token-usage report`) only for their window, in one Dolt call. (AIR-001, PR #823)
- Move the ceremony command family into its own module, and compute the Roadmap's change history in one pass. (AIR-005, AIR-006, PRs #824, #825)

### Fixed

- Unstall the token usage import: the time budget bounds store setup and every Dolt call, a stuck batch is passed over, and `doctor` warns when usage waits longer than 24 hours. (AIR-002, PR #826)
- Refuse loop management, `nogg pause`/`resume` and remote token-usage sync to a caller outside the host PID namespace. (AIR-003, PR #821)
- Give the Console chat header and jump controls 44 px touch targets, and keep the header from wrapping at 360 px. (PR #828)
- Refuse operator authority to a fenced caller that plants its own session record (defence in depth). (PR #830)
- Make `scripts/test --only` run only the named Console test files instead of the whole Console suite. (AIT-004, PR #832)
- Compact the usage store, drain the whole spool on request with `nogg token-usage collect --drain`, and show store sizes in `token-usage status` and `doctor`. (AIT-001, PR #833)

## [3.24.0] - 2026-12-15

### Added

- Render a safe Markdown subset in Console chat, with a **Kopieren** control for code blocks and command-like inline code. (CCC-001, PR #807)
- Make help-only `nogg` calls fast by skipping repository state and caching rendered help. (AIM-002, PR #810)

### Changed

- Send Console chat messages from an enrolled, logged-in device with an in-app confirmation instead of a per-message terminal code; dictation keeps its step-up. (CCC-004, PR #805)

### Fixed

- Compose Nogging's Git hooks with `.beads/hooks` when Beads owns `core.hooksPath`, and refuse unrecognized hooks without changing them. (AIM-001, PR #811)
- Improve Board accessibility and touch targets on phones. (AIM-003, PR #813)
- Keep the Console chat jump controls clear of the transcript text: **Zum Anfang** moves to the compact header and **Zur neuesten Nachricht** sits in a reserved gutter, shown only away from the bottom. (CCC-002, PR #815)
- Make `install-hooks` refuse a symlinked `.beads/hooks` directory and clean up its temporary files. (PR #814)
- Cap the inline nesting depth of Console chat Markdown. (PR #816)
- Spend the dictation step-up grant on a successful transcription, so it cannot be reused for the rest of its lifetime. (PR #812)

## [3.23.0] - 2026-12-15

### Added

- Make the selected conversation the primary full-height Console Chat surface, with a compact header, inline unread divider and docked composer. (CCL-001, PR #799)
- Add unsigned screenshot review reports for the Console chat experience and chat-first layout. (PRs #796, #800)

### Fixed

- Keep the chat transcript between the header and dock on phones, open at the newest message, make jump-to-latest reliable, and avoid pulling readers back when they scroll up. (PR #801)

## [3.22.0] - 2026-12-15

### Added

- Browse long Console chat histories across pages and reconnects without losing messages. (CCU-004, PR #790)
- Show chat messages as readable bubbles with sender and source time. (CCU-005, PR #793)
- Keep the chat reply area docked and reachable on desktop and phone, with the existing step-up and confirmation protections. (CCU-006, PR #794)

## [3.21.0] - 2026-12-15

### Added

- Send messages from Console chat to Planner and Lead sessions with the existing protections, and choose recorded Orchestrator, Planner or Lead conversations. (CAG-002, CCU-003, PRs #778, #788)
- Open Orchestrator chat from desktop navigation and the Console home page, with clear access states and safe next steps. (CCU-008, CCU-009, PRs #785, #786)

### Documentation

- Add a partial, unsigned session-stability re-acceptance report; the tmux host checks remain unavailable and the namespace probe defect is unresolved. (PR #781)

### Fixed

- Pass chat text to `nogg` through stdin without persisting it, and add coverage that scans logs for message text. (CCU-001, PRs #784, #787)
- Explain the operator fix when Tailscale Serve denies access. (PR #782)

## [3.20.0] - 2026-12-14

### Added

- Dictate German messages in the Console chat composer with an operator-installed local recognizer that passes the documented accuracy and latency gate. Cloud recognition stays off unless the Product Owner enables it; there is no speech output. (CVS-003, PRs #772, #774)
- Read the bounded conversation for any supervised agent session in the Console, including Lead, Planning and specialist sessions. (CAG-001, PR #776)

## [3.19.0] - 2026-12-14

### Added

- A trusted, writable Pi planning session with `web-fetch` enabled can use `web_search {query}` once the owner approves the exact, secret-scrubbed query in the Console Inbox; a Pi dialog cannot approve it. The host broker reads a per-launch copy of the Brave key file once and deletes it, never from argv or the environment; Pi's guard refuses the key file and the Console secret; Pi and the process left as its parent run with an explicit environment allowlist without `NOGG_ROOT`; broker reads are capped at 4 KiB and 5 s with two searches at a time. Up to five bounded, untrusted snippets return with citation URLs; restricted, read-only and loop sessions do not get the tool. Without OS isolation, another process of the same user can still bypass the approval. (SPEC-ayap, SPEC-0sgl)
- Add German message coverage across the Console. (CMF-007, PR #768)
- Let the Console read orchestrator chat and send messages after step-up confirmation. (CVS-002, PRs #769, #770)
- Prefer Pi in agent routing. (RTG-007, PR #700)
- Add acceptance drafts for the Console workflows. (PRs #620, #629, #717)

### Fixed

- Include the Dashboard API verbs in packed installs, serve both Console Dashboard pages, and direct the retired `nogg dashboard` command to the Console. (CDB-007)
- Fix reading Console chat history. (PR #769)

## [3.18.0] - 2026-12-14

### Added

- Make Console chat the phone landing page and show only open items in “Wartet auf dich”. (CMF-001, PR #749; CMF-002, PR #752)
- Give the Console session page a compact layout without dead controls. (CMF-003, PR #751)
- Add German messages across the shell, chat, waiting list and session details. (CMF-004, PR #754)

### Changed

- Move operator-terminal checks into their own module without changing behaviour. (CDB-004, PR #746)
- Retire the standalone dashboard; use the Console Dashboard page instead. (CDB-005, PR #753)

## [3.17.0] - 2026-12-14

### Added

- Record benchmark results for local German speech recognition on Raspberry Pi 5, including the measured models and hardware. (CCH-001, PR #737)
- Read orchestrator conversations in the Console, with bounded transcript access and a mobile conversation view. (CCH-002, PR #736)
- Add the Console Dashboard Work page with read-only Bead status, project age and delivery history, shared five-minute insights reads, and accessible charts with table views. (CDB-001, PR #739)
- Add Dashboard Usage history with agent sessions, requested and observed models, known tokens, commits, test time and Work activity; budget and cache the slow Git and token sources. (CDB-002, PR #740)
- Show a Work record on every Console ticket page: the Bead's commits with lines and totals, its sessions on this host, its known tokens or "No usage event", and its test time per stage, read from the new `nogg api work-record <id>` after the ticket's fields so it never delays them. (CDB-003, PR #742)

## [3.16.0] - 2026-12-14

### Added

- Improve Console phone navigation with shared bar and drawer destinations, reachable Settings tabs, and touch targets at least 44 px high across Cockpit, Inbox, Ticket, Roadmap and Graph, including compact lists. (CUX-002, CUX-006, CUX-008; PRs #722, #727, #725)
- Make Console Board workflows clearer with release progress and results, a desktop horizontal-scroll cue, one diagnostic for an initial Board read failure, and visibly grouped card actions with actionable ticket form validation. (CUX-001, CUX-003, CUX-004, CUX-005; PRs #724, #723, #726, #731)
- Show completion results for Inbox deferrals and session answers, add section navigation and collapsible sections to long Tickets, and offer a filtered text-list view of the Graph on phones while preserving the selected node. (CUX-007, CUX-009, CUX-010; PRs #728, #730, #732)

### Fixed

- Make the service-confinement test probe whether a read-only bind remount is available before running, so restricted hosts report the missing capability accurately. (SPEC-yfwe, PR #734)

## [3.15.0] - 2026-12-13

### Added

- Limit a Console release to a versioned, explicitly reviewed set of plan tasks, and inspect its scope, prerequisites, access profile and task groups before starting Leads. (NCW-022, PR #711)
- Guide or stop the current Lead with bounded, confirmed interventions; hand scope changes to the Planner without copying intervention text. (NCW-025, PR #713)
- Review open feature work in the Console with scoped pull requests, CI, summaries, screenshots, test evidence, plan comparisons, acceptance gaps and review history. Owners can defer a ticket or return rejected work through the existing ticket paths. (NCW-029, PR #715)
- Review private evidence against approved plan criteria, including its source, tested revision, result and age, and identify missing, failed, conflicting or superseded proof. (WDT-004, PR #716)
- Enrol or withdraw a reviewed release for optional automatic work under an owner-configured schedule, budget, harness and capacity policy. Drifted scopes, unknown facts and paused starts fail closed; this controls eligibility and does not itself release or launch work. (NCW-027, PR #714)

### Planned

- None.

## [3.14.0] - 2026-12-13

### Added

- Prepare a scoped brief from a Console planning ticket, hand one reviewed brief to the formal planner as a single-use ticket-bound transfer, and compare the resulting plan with the approved brief before release. (SPEC-dc5b, SPEC-fuab, NCW-021)
- A trusted Pi planning session with `web-fetch` can read bounded text from a public GitHub repository through a shallow, read-only clone outside the checkout. The repository is confirmed before access, returned text is marked untrusted, and scratch files are removed on exit. (SPEC-br35)
### Planned

- The Pi planning research plan covers consented web search and bounded repository analysis, while deferring Pi orchestrator support. (PR #702)
- The Pi search consent plan places approval in the owner-authenticated Console and binds it to one normalized query, one Pi session and a short expiry; the provider credential stays outside the Pi process. (PR #706)

### Security

- Pi public-repository analysis strips invisible Unicode tag characters, U+2028/U+2029, variation selectors and soft hyphen; refuses scratch paths under the working directory, session root or Git checkout; and enforces receive, tree and process-group bounds including grandchild cleanup. (SPEC-xbo9)

## [3.13.0] - 2026-12-13

### Added

- The Console Planner can run query-bound web research through a host-side Brave search adapter. Each search needs a one-use consent grant for the exact query; requests are pinned to verified public IPv4 addresses, redirects are rechecked, and response size and total time are bounded. Citations stay private to the draft, provider snippets are kept apart from retrieved page text, and owners attach or remove citations. The host configures the key through `NOGG_PLANNER_BRAVE_API_KEY`. (SPEC-p9n5)
- The Planner compares alternatives with bounded research in Project, opted-in Auto, Research and separately confirmed Deep modes, with aggregate budgets, partial results that resume without replay, and evidence export. Public spend-capped research stays fail-closed until the search adapter meters cost reliably. (SPEC-knff)
- A versioned plan sits alongside the chat: owner-scoped immutable revisions with section suggestions, stale-base conflict checks, comments, comparison and restore as a new revision, plus Chat, Plan and Sources panes; a completed reply can be staged as a proposed Goals edit, and plan source IDs are checked against the draft's evidence. (SPEC-66uu)
- The Console Planner can use Codex as a separately selected planning client. The isolated adapter pins and resumes exact thread IDs, checks the signed-in account and model, refuses unsupported tools, and never falls back to another provider. (SPEC-dfga)
- Plan revisions can carry bounded graph and screen alternatives, rendered as a fixed SVG vocabulary with plain text labels and an equivalent accessible node and connection list; owners choose one by keyboard with a rationale, and the choice travels in the portable export without owner identifiers. (SPEC-5wo7)

### Security

- PDF evidence classification finds image dictionaries by their last object header and checks active names after decoding Flate, ASCIIHex and ASCII85 filter chains; unknown filters stay unread and bounded. (SPEC-b88l)
- Planner source search refuses more credential files (`.netrc`, `.npmrc`, `.pgpass`, `.git-credentials`, `.ssh`, `.aws`, `.gnupg`, `.kube/config`, `.docker/config.json`), matches against scrubbed text, keeps a dash-led query as text, and strips control and bidi characters from displayed claims. (SPEC-xdle)
- Source freshness checks run at most four reads at once while keeping result order and per-source state. (SPEC-t4x4)

### Fixed

- An unbound herdr session record is recovered as live only when its label, workspace and working directory match, and `session stop` can close that proven pane. (SPEC-2lq8)

## [3.12.0] - 2026-12-13

### Added

- The Console Planner now records durable chat turns with resumable cursors and deduplicated retries, recovers and forks conversations, and supports export, permanent deletion and retention. It can guide a planning interview, attach validated files and project records, and use either Pi or Claude Code with an explicit client selection and consent before forking between them. Owners can also search committed project text offline, pin and inspect source evidence with exact path, commit, blob and excerpt references, and review or propose refreshes without silently changing existing citations; lookup excludes Bead history.
- Per-agent `session_limits` cap concurrent launches for one project on one host. Launches reserve slots under a lock, return reservations after failed starts, and show counts in `doctor` and `session list`; unknown liveness counts as live and lowering a limit stops nothing.
- `nogg test report` can show read-only costly-test review candidates and an advisory ratio, and comparable full-run timings now include their provenance.

### Security

- The installed pre-commit hook verifies planning and sync writer authority before allowing changes to `openspec/`. It binds planning locks to the committing checkout and supervised owner, checks sync evidence against staged bytes, logs and closed-Bead ticks, and refuses without changing the index when evidence does not match.
- Bead notes are filtered before entering execution logs, with bounded matching and checks against forged event keys. Planner readers refuse credential files and directories; planner turns and attached material are bounded, owner updates are locked, revoked devices end turns, and attachment handling validates bytes and strips image metadata.
- Console owner records are locked and pruned safely, interview and revision growth is capped, planner ledger writes and forks are bounded and locked, and docs-site caches are private and rechecked after creation to close creation races.

### Changed

- Release comparison binds its summary to the commits displayed and bounds tree reads.
- `session list` and `session log` have compact, filtered read forms; managed Bead writes report contention instead of hiding delayed recovery.
- The Planner adds a guided interview alongside free chat, and its documentation describes the configured clients and commands.

## [3.11.0] - 2026-12-12

### Added

- The Console is a product workspace with one shell. Its seven parent sections sit in a rail on a
  wide screen, a drawer on a tablet and a bottom bar on a phone, each page knows its parent
  section, and Back returns to where you came from. Overview shows the decisions that wait, the
  running work, the next work and the results; a ticket's page has "Where this stands" with the
  owner's stage, a timeline, the next step and a reason for every step that is not available, and
  the Board shows the owner stage, a routine mark and a technical task filter. Agents and Session
  separate what an agent does from display controls, and Usage and Settings explain why a request
  is unavailable and preview it first. The Roadmap shares a change selection with the Graph,
  explains the order of work and opens the Graph on the selected change with a text alternative.
  `docs/console.md` describes the sections and the responsive navigation, and
  `docs/console-design-system.md` the v2 roles, density tokens and freshness and priority rows.
  (SPEC-p8wi, SPEC-g9jc, SPEC-eguz, SPEC-ijik, SPEC-ongl, SPEC-ky40)
- The Console has a Queue (`#/queue`), and `nogg ticket queue --adopt <version>` and `--move
  <change> --top|--before|--after` order what runs next. The page shows one next-step sentence, the
  revision preview with a confirmed adoption, a read-only preview of what nogg would select and the
  running, eligible, waiting and unreleased groups; eligible work moves among its step's peers by
  drag, by the Move menu or by Alt and the arrow keys, and waiting work says why. The command runs
  behind the ticket gate and the roadmap write lock, writes only the plan record's `nogg_queue`
  (never a ticket rank), and refuses a stale queue version, a changed roadmap and an ineligible
  change without writing. `nogg api roadmap` carries a `queue` section. (SPEC-a60j)
- The Console has a Planner with private drafts. An owner is enrolled explicitly, another device
  joins with a single-use pairing code valid five minutes, a login no longer stands for a person,
  and a revoked device is refused at once. Drafts are owner-scoped and versioned under the Console
  state directory (private directories and files, a project binding that refuses state copied
  under another root), with search, New chat, archive and restore. The routes sit behind the
  login, CSRF and an HttpOnly owner cookie, and an owner key survives a port move.
  `docs/console.md` has the Planner section and `schemas/console-api/v1/planner.schema.json` the
  contract. (SPEC-z4x3)
- Settings shows which page, service and CLI are running: the Console serves a build digest and a
  signed-in `/api/v1/build` diagnosis, and `docs/console.md` explains how to recover from a
  mismatch. (SPEC-n79v)
- A task's progress counts exact change and task Bead pairs, and the Roadmap and a ticket's plan
  list unresolved, reopened and pending-tick tasks. `nogg api ticket` carries a `plan.comparison`
  that compares the released and current plan trees for content, so the release dialog explains a
  plan commit that moved since the release and shows a progress-only commit as that; a tick after
  the dialog was read still needs a new confirmation. (SPEC-4bb5, SPEC-ew0d)
- `nogg doctor` notes a likely slow test temporary directory under WSL, detected from mount
  metadata. (SPEC-h73i)
- `recover`, `doctor` and `worktree implement` name the slow phase they are in (tracker, Git,
  session or fetch) on stderr before it blocks, rate limited and silent for pipes and quiet runs.
  (SPEC-wd1s)
- Heavy tests read a host-local capacity file, `.nogging/state/testing/host-capacity.json` of the
  canonical checkout, with `max_parallel_heavy` and `slot_wait_seconds` validated against the
  tracked bounds; `doctor`, the `nogg test` stages, the nightly run and `run-quiet` use it.
  (SPEC-jjmn)
- The Console answers one current worker question from the Inbox: a blocked Lead's report offers its listed options or a free answer, a confirmation names the worker, launch, task, question and quoted answer, and nogg checks them again just before the existing verified send, so a replacement worker or a changed question receives nothing. The receipt shows queued, received, unknown and resolved separately and an unknown answer is never resent. Planners, dialogs and agents without a verified transport stay read-only. New: `nogg api question <session>`, `nogg ticket answer` and the `ticket.answer` action.
- A branch may name exactly one mapped task: `<type>/task-<area>-<number>[-<description>]`, for example `feat/task-gar-003-request-layer`. `scripts/check-branch-name` resolves the ID against live and archived `tasks.md` rows from repository files only (no Beads server), so allocation, `pre-push` and CI agree; absent, duplicated, prefix-only or ambiguous IDs are refused with a correction, and `worktree implement` also requires the supplied Bead to map to that live task.
- The Console has an Inbox (`#/inbox`) that groups what waits for the owner by decision, review, operational problem and watch, with age, risk, impact, a recommendation, the work affected and one safe next step. A deferred report only hides in this browser, a report that leaves the list stays in a history as resolved, superseded or later activity, a stale or unreadable source resolves nothing, and `#/inbox/<kind>/<ref>` opens one report on a phone. `nogg api attention` items carry the matching fields.
- Operators can see and install both orchestrator runtimes: `orchestrator status` (and its new
  versioned `--json`, `schemas/orchestrator-status/v1`), `session list`, `doctor` and `recover` show
  the selection, its exact-trust preflight, the authority and retained floor of the live record, the
  conversation and Happier IDs, readiness and whether exact resume is verified for that selection
  (not yet for an established Codex/happier conversation). Usage is source-attributed or reported
  unknown, never zero. The package ships the Codex entry point `.codex/prompts/orchestrate.md` beside
  the Codex profile and the shared persona; update and remove keep a saved selection, its checkpoints
  and a stopped service and start nothing. `docs/using-with-codex.md` covers explicit trust setup,
  a denied action escalated to the operator, and recovery.
- A reversible Pi-first routing preset previews conditional or Bead-specific decisions and prefers Pi, then Codex and Claude, for Lead and specialist launches without changing the shipped default.
- `doctor` checks Pi's prerequisites when `pi` is on `PATH`, as NOTEs that never change its exit
  status: a Pi older than 1.4.0, a Node that runs `pi` older than 22.19.0, a missing lifecycle,
  context or specialists extension, a project with no Pi trust decision (naming `/trust` and
  `--approve`) or one marked untrusted, the personal and project extensions and packages that a
  supervised session skips, and such an extension that requests automatic continuation beside
  Nogging's lifecycle extension. It also states that Pi has no OS isolation under any profile.
- A new docs page, [agent capabilities by runtime](docs/agent-capabilities.md), shows what Claude
  Code, Codex, Pi and Antigravity each enforce and with which mechanism, including OS isolation
  and the model providers each can reach. It is linked from the compatibility page, the docs index
  and the guides.
- A Pi Lead runs the six specialists in process, like Claude's Task tool: the new
  `.pi/extensions/nogging-specialists.ts`, loaded by every supervised Pi launch, gives it a
  `specialist` tool. The tool runs one of the six stock `.claude/agents/<type>.md` entries, read
  from a read-only copy in the launch snapshot, as a child Pi in JSON print mode. The child has no
  session, no MCP, only the guard and the entry's mapped tools, and the Lead's provider, model and
  thinking level. At most two run at once and at most one of them writes; a read-only Lead offers
  only the reviewers. Each child has a wall time (`pi_specialists.timeout_seconds`, default 1800)
  and is killed on abort and on shutdown or `/reload`. It returns at most 64 KiB, between nonce
  markers as untrusted data, with its usage and the commit and worktree state hash it started from.
  The guard keeps every Pi specialist out of commits and Beads changes. That includes inline code,
  a script the specialist could have written, another agent runtime, a trap or a program that
  runs commands out of its sight, an option that runs a command (sed `e`, tar checkpoint actions,
  `sort --compress-program`, `ssh`, `rsync -e`, `man -P`), environment changes such as `BASH_ENV`,
  `LD_PRELOAD` or `PATH` (also through `read`, `printf -v` and `mapfile`), `git config` writes,
  and writes to `.git/`, `.beads/`, the Git configuration or the launch snapshot, links resolved.
  Below the guard, a read-only layer from the launch snapshot puts git, bd, dolt and mysql shims
  first on the specialist's `PATH`. It also pins `core.hooksPath` to a hook that refuses commits,
  ref changes and HEAD changes in the Lead's repository, even with `--no-verify`, and the tool
  refuses every child once the guard or the layer changes. `docs/pi-extensions.md` lists what
  remains without an OS sandbox. An
  out-of-process Pi specialist session gets its roster text in its launch prompt, and `session
  capabilities --agent pi` reports the specialists. (SPEC-hplr)
- `nogg bead context <id>` prints a Bead's task brief for any runtime, read-only: the Bead and
  its holding session, the mapped task line, the design Decisions and requirements it cites as
  excerpts with path and line range, the non-goals, the dependencies and whether their commits
  are on `develop`, discoveries, the hard rules and matching `.claude/rules/` files, the newest
  progress and hand-off, the newest `nogg test` runs and the next step, each section naming its
  source. It is capped at 16 KiB (`--section <name> --full` reloads a cut section), `--json`
  carries `schema_version: 1`, and it says "no task mapping", "the plan changed after this Bead
  was created" and "Beads unreachable" (exit 3, the OpenSpec sections still printed). See
  `docs/work-context.md`. (SPEC-kkkc)
- `nogg bead progress <id> "<text>"` and `nogg bead discovery <id> [--blocking] "<prose>"` write a
  Bead's progress note and discoveries through one validated path: inside a supervised session
  only its own Bead (the refusal names it), never from a planning, loop, specialist or read-only
  session, prose only (no JSON, not mostly `key: value` or `key=value` lines), at most 4 KiB, a
  discovery of at least 40 characters, from the Bead's worktree or the main checkout, and `bd`
  called with an argument list. A supervised Pi session gets them as tools: the new
  `.pi/extensions/nogging-beads.ts` offers `bead_context`, `bead_progress` and `bead_discovery`
  by role (a Lead all three for its Bead, a planner `bead_context` for any Bead, other roles
  `bead_context` for their own), and the guard lets them run. AGENTS.md hard rules 4 and 5 name
  the commands as the preferred form; raw `bd update` stays valid. (SPEC-z2ku)
- A session with a Bead gets its task brief by itself, at start, at resume and after compaction,
  on Claude Code, Codex and Pi alike. Claude's and Codex's `SessionStart` hooks (sources
  `startup`, `resume` and `compact`) run the new `nogg bead context --hook claude|codex`, and Pi's
  context extension adds `--hook pi`'s text to its replaceable `bd prime` message. All three
  carry the same text, cut at 9 KiB. A session without a Bead gets nothing, and a failure is one
  line with exit 0. `--section` can now be repeated. A Pi specialist child gets sections 1 to 4
  of its Lead's brief (the Bead, the task, the requirements and the non-goals) at the end of its
  appended prompt, from the launching checkout's `nogg`, bounded to 10 s. In a hook brief the
  lines from Bead notes (discoveries, progress, a next step from a note) arrive quoted as data
  between markers with a fresh nonce, under a line saying that no orchestrator, Product Owner or
  operator authority speaks through them. See `docs/work-context.md` *The brief arrives by
  itself*. (SPEC-40tn)
- `nogg bead checks <id> [--json]` says which `nogg test` stages a recorded run proves on the
  Bead's current worktree state: `proven` (also after a docs-only change), `stale` naming the
  relevant changed files, `failed`, `missing` or `unknown`, with the task's `Tests:` scenarios as
  a checklist; the hand-off (committed, pushed, pull request, CI; "committed, not pushed" is
  complete for a restricted session) and the human decision apart and read only; the time since
  the claim, the Bead's tokens and "repeated failure". A note never proves a stage. Each
  `nogg test` run record now holds the worktree `state` it tested (head, diff hash, untracked
  hash; at most 2 s, else `unknown`). The brief's section 9 carries the summary, and `nogg api
  ticket` and the Console ticket's results show the same view. See `docs/work-context.md`.
  (SPEC-4aca)
- A Bead has one live writer per host: `session launch --role lead --bead <id>` refuses, before
  any record or backend session, while another Lead record holds the Bead (launched for it, or a
  whole-change kickoff that has not signalled `done`) in an active state and its backend session
  is live or of unknown liveness, naming the holder and `session stop <name>`. A stopped or failed
  holder does not block; a specialist for the Bead is not a second Lead. With `multi_machine` on,
  a Bead assigned to a session name this host has no record of is refused too, naming the
  assignee. See `docs/failure-recovery.md`. (SPEC-4cjy)
- `nogg bead handoff <id> [--next "<text>"]` lets a Bead move between runtimes without moving a
  transcript: the holding Lead (proven by process ancestry) or the operator appends a prose note
  headed `handoff:` with the owner, the Git reference, the open criteria from the check view, the
  evidence, the failed attempts and the next step, and the next Lead's brief shows it. `nogg bead
  checks` flags a commit carrying the Bead's token on another branch after the newest hand-off as
  a "late commit from an earlier holder". See `docs/work-context.md`. (SPEC-4cjy)
- A Pi session starts with the same project context as Claude and Codex: the new
  `.pi/extensions/nogging-context.ts`, loaded by every supervised Pi launch, primes it with
  `bd prime` at start, at resume and after compaction (10 s, 32 KiB, one message that a later
  prime replaces) and appends a `.claude/rules/*.md` body to the first `read`, `edit` or `write`
  result whose path matches the rule's `paths:`. A missing extension only warns. (SPEC-qhf1)
- `nogg token-usage` now counts supervised Pi sessions like Claude and Codex, exactly from the
  session's own file: every billed entry once (assistant messages, `usage` entries such as cache
  warming, compactions, branch summaries and abandoned branches), a fork without its parent's
  entries, and a Pi Lead's in-process specialist runs as usage of the Lead's session and Bead. A Pi
  record without a session ID is reported unsupported, never guessed. See `docs/token-usage.md`
  *The Pi source*. (SPEC-85g5)
- A supervised Pi session can be resumed exactly: a cold launch starts Pi with `--session-id`
  and records `pi_session_id`, and `session launch --agent pi --resume <uuid>` reopens only that
  session's verified file with the cold launch's authority and recorded model, sending no
  message. A missing, empty, duplicate, foreign or concurrently owned session, and a Pi older
  than 1.4.0, are refused before any side effect; a resumed session that opens another session
  is stopped before input. (SPEC-3u1z)
- A trusted Pi session can read web pages: the opt-in `.pi/nogging/extensions/web-fetch/`
  extension registers `web_fetch {url, max_chars?}` only when the session is trusted, writable
  and not a loop. It fetches `http`/`https` on ports 80, 443, 8080 and 8443 only, never follows a
  redirect from `https` to `http`, refuses loopback, private, link-local, CGNAT,
  unique-local, multicast, unspecified and cloud-metadata addresses on every hop (at most five
  redirects), connects to the address it checked, stops at 20 s or 2 MiB, reduces HTML to text
  without `hidden` elements,
  refuses non-text types and sends no cookie, authorization or proxy credentials. The text comes
  without control, bidi or zero-width characters, between untrusted-content markers that carry a
  random nonce. This repository enables it in `pi_extensions`. (SPEC-ba9w)
- `nogg session capabilities --json` carries `schema_version: 2`: every answer names the control
  that enforces it (`enforced_by`: `profile`, `sandbox`, `guard`, `launch` or `none`), a new
  `isolation` answer reads `yes` only behind Codex's sandbox and `no` for Claude Code and Pi, and
  `effective_authority` gives the profile, read-only, the command floor and the `openspec/` fence;
  every earlier key stays. The new `nogg api capabilities` serves the same answer for every agent,
  and the Console's Agents page ends with "What each agent may do". Missing isolation is reported,
  never enforced. See `docs/agent-capabilities.md`. (SPEC-yt8v)
- A Pi session can run Claude and GPT models, or any provider Pi supports: each Pi tier of the
  model-selection table gains `anthropic` and `openai-codex` rows beside its `zai` default, and
  `tier_overrides.<tier>.pi.providers` orders them while `.rows.<provider>` adds or replaces a
  row. With two or more providers a `--tier` launch, or a routed Pi entry, takes the first one
  `pi auth check` reports ready (10 s, never asking for the credential), records it with its
  source and every skipped provider with its state, and refuses before any side effect when
  none is ready; `--model <provider>/<model>` sets both and skips the check. Without an order
  nothing changes. `nogg models --agent pi` names the provider in effect, the `nogg api` models
  answer carries the rows and the order, a routed Pi entry may name `provider`, and `doctor`
  notes a provider whose credential is not ready, never showing it (`PI_NOGG_AUTH_CHECK=0` turns
  that check off). This repository orders `complex` as Anthropic then Z.ai and `standard` as
  OpenAI Codex then Z.ai, so it keeps running on Z.ai until a credential is registered.
  (SPEC-mxjz)

### Changed

- The public guide is routed and drawn again: the README, the docs and the Pages home point at four
  rebuilt diagrams (quick start, daily workflow, communication model and tool map), owners,
  operators, newcomers and contributors are sent to one reviewable first change that follows
  failure recovery and boundaries, and the public guide's release claims are recorded. Release
  copy, a demo script, an asset list, a rollback checklist and GitHub profile and social card
  proposals are drafted for the maintainers. (SPEC-dxo4, SPEC-2hhu, SPEC-rse4, SPEC-qvgc)
- `task-done` binds the tick to the assigned Bead, and a Lead commits the staged tick unchanged
  with its last work: the tick path runs its Git calls without hooks, fsmonitor or inherited `GIT_*`
  variables, only the generated checkbox is staged and verified, and a refusal names its reason.
  AGENTS.md, the agent blocks, the operating model and the Pi guidance say so. (SPEC-67nk)
- Planned, not yet built: the Console Dashboard page replaces `nogg dashboard`; nothing in this
  release runs it.
- `scripts/docs-site-build` keeps its gem and toolchain caches in `${XDG_CACHE_HOME:-$HOME/.cache}/nogging/docs-site/` (mode `0700`) instead of fixed `/tmp` paths, refuses a cache directory that is a symbolic link, not yours or group- or other-writable before any container starts, and runs a Ruby image pinned by digest, refusing when `pages.github.com` reports a different Ruby version.
- A Codex lead, planning or specialist launch under a host-access profile (`sandbox =
  "danger-full-access"`) is now refused before any side effect, and `session capabilities` answers
  `no` for it, enforced by `launch`: only `--role orchestrator` receives Codex host access, through
  the new `orchestrator.codex.toml`, with its command floor verified and retained (`HOST-ACCESS
  (command floor retained)`). Pick `trusted` or `restricted` for an ordinary Codex session.
- This repository's Pi tiers run OpenAI models through the `openai-codex` sign-in: `routine`
  and `standard` order `openai-codex`, `anthropic`, `zai` with GPT-6.1 Terra (`low`, `medium`),
  and `complex` orders `anthropic`, `openai-codex`, `zai` with GPT-6.2 Sol (`low`) behind Claude.
  The `openai` API provider is in no order. The `anthropic` and `zai` rows keep their values.
  GPT-6.3 Astra is in no tier and runs only on an explicit `--tier complex --model
  openai-codex/gpt-6.3-astra` (`docs/model-selection.md`). (SPEC-6kg4)
- Pi now takes part in tier selection like Claude and Codex, where `--tier` and `--effort`
  used to refuse it. The model-selection table has a Pi entry per tier (`zai` with GLM 5.3 Flash
  at `low` and `medium`, GLM 5.3 at `high`; `table_version` 2026-12-12), and `session launch
  --agent pi --tier <tier>` forwards its provider, model and thinking level. `--effort` on Pi and a `.pi.toml` `thinking` key set Pi's thinking level
  (`off` to `max`); `tier_overrides`, routing entries, `nogg models --agent pi` and the Console
  models row accept Pi. An installed table without Pi entries stays valid; merge them from
  `templates/model-selection.json`. The wrapper's new `pi-thinking` capability is required.
  (SPEC-ysoa)
- A message to a supervised Pi session now goes through the session's own inbox. The lifecycle
  extension takes it once and acknowledges it, so `session kickoff`, `send` and `nudge --message`
  report `delivered (started)` or `delivered (queued)` and never type into Pi's pane on that path.
  Kickoff first waits until Pi writes its readiness marker. A message Pi never takes is withdrawn
  and reported `unverified`; one it took without acknowledging is never sent again, even across a
  crash. Without the marker (an older payload), the pane path runs as before and says
  `unverified`. See `docs/using-with-pi.md` *Delivery*. (SPEC-i1l2)
- A restricted Pi Lead no longer pushes: the Pi guard now denies what Claude's restricted profile
  denies (`git push`, `gh`, remote Git and Dolt sync, `git config`, `chmod -R`, `curl`, `wget`) and
  MCP tools, keyed by the authority the launch exports, and a supervised session without one is
  treated as restricted. A supervised Pi no longer loads personal extensions or packages: it starts
  with `--no-extensions` and only Nogging's guard, lifecycle and context extensions from a hashed
  launch snapshot, the enabled `pi_extensions` and, on herdr, herdr's Pi integration. Restricted and
  read-only sessions get `--no-mcp` (read-only and restricted loop runs also only the read tools),
  a trusted one keeps MCP, a flag Pi cannot honour refuses the launch, and `session capabilities`
  and the launch notice follow the authority and state that Pi runs without OS isolation, by
  decision. (SPEC-6dy1)

### Fixed

- A Lead whose rebased branch was pushed under a second name (`git push -u origin HEAD:<branch>-v2`)
  is no longer nudged again and again for unpushed work. A configured remote feature branch at
  exactly HEAD proves the push, and a replacement pull request counts as delivery only when it is
  the one the latest explicit `done` names, in this repository, based on `develop`, with the full
  head SHA and this Bead only, open or merged; an acknowledgement covers only its own pull request.
  `docs/failure-recovery.md` says how to compare HEAD, the stale same-name ref and the upstream.
  (SPEC-os44)
- Session wake and dispatch keep what a Lead said: an explicit `done` without a pull request is
  reported and kept until delivery or an answer, an explicit blocker survives a restarted rule clock
  until its session answers it, a cleared item is explained from verified delivery evidence, and
  each fixed reason is audited. (SPEC-zbib, SPEC-has0, SPEC-uax2, SPEC-aptu)
- A Claude usage-limit screen is resumed once after its reset, never early and never after the
  session went on: one durable resume marker per limit is shared by dispatch and
  resume-when-ready, and the reset is anchored to the hook event or the first sighting of the
  screen. (SPEC-k3kx, SPEC-niec)
- `worktree implement` retires an abandoned allocation reservation without touching any work, and
  `docs/failure-recovery.md` covers a failed or interrupted allocation. (SPEC-nr7j)
- A hostless multi-machine loop rule is validated as a whole before any `loop add` write and can be
  repaired by `loop remove`. (SPEC-a7f0)
- A dispatch observation that found no checks now says it reported no checks and not a pass.
  (SPEC-xvob)
- The package ships the startup progress module, so `doctor` runs in an installed repository.
  (SPEC-wd1s)
- `sync` no longer copies a Bead note into the tracked `execution-log.md` as written (GitHub #382).
  The note first passes a privacy filter that replaces secret values, secret-named assignments, token
  shapes, private mail and network addresses and home paths, and escapes raw HTML so a note cannot
  forge another Bead's event key; it keeps commit SHAs, task and Bead IDs and placeholders. A note
  the filter cannot clear is withheld whole and stays in Beads. Existing logs are not rewritten; see
  `docs/security-model.md` "Bead notes in tracked evidence".
- A supervised Pi session launched with the `openspec/` fence can be kicked off again.
  `session kickoff` used to wait 120 s and refuse, because Pi's readiness marker named a process
  in the fence's own PID namespace, which was judged stale. Nogging now finds that process under
  its host process ID and checks it like any other. A marker whose process is gone stays stale.
  The same check now lets a fenced Pi prove which session it opened, and a resume sees a live
  fenced Pi that already holds the session.
- The docs no longer name Pi 0.85.0 as the validated version (it is 1.4.0), no longer say a Pi
  session's turn state is read from the pane, and `AGENTS.md` no longer calls Pi's `restricted`
  level floor-only.
- The Pi `glm-usage` footer shows the real Z.ai quota again: current plans answer with
  `CREDIT_LIMIT` windows, whose 5-hour window has no reset time, and the footer said
  `GLM usage unavailable (malformed)`. It now reads both windows (`5h 63% free | week …`); the
  shared snapshot leaves the undated window out for `nogg usage`. (SPEC-85g5, discovery SPEC-ykda)

## [3.10.1] - 2026-12-12

### Changed

- The Console guide gives each page one job in a table (Cockpit, Agents, Board, Roadmap, Graph,
  Settings, with its address and what it does not show), README.md links the Cockpit, the Agents
  page, the Roadmap's order of work and the Graph, and `docs/commands.md` lists every read-only
  `nogg api` verb, `roadmap`'s order of work and `graph` included. An unsigned live acceptance of
  `console-flow-and-graph` is recorded in `docs/acceptance/2026-12-11-console-flow-and-graph.md`
  and waits for the Product Owner's sign-off. (SPEC-xxoa)
- The Console guide starts at the Cockpit: its path from install to phone opens on "Today" and a
  login opens the Cockpit instead of the overview. README.md, the docs index, the guides page and
  the site descriptions link the Cockpit and its Usage page. An unsigned live acceptance of
  `console-observability` is recorded in `docs/acceptance/2026-12-11-console-observability.md` and
  waits for the Product Owner's sign-off. (SPEC-6aie)
- The Console guide is complete for the Settings area, settings requests and the session page:
  README.md, the docs index and the guides link them, `docs/console.md` links the commands
  reference, Model selection and the Console API, and `docs/console-design-system.md` lists every
  page as moved. An unsigned live acceptance of `console-settings-and-polish` (stage CSP-005) is
  recorded in `docs/acceptance/2026-12-11-console-settings-and-polish.md` and waits for the
  Product Owner's sign-off. (SPEC-tf4q)
- Planned, not yet built: the OpenSpec changes `pi-harness-parity` and `pi-primary-runtime` carry
  the Product Owner's decisions of 2026-12-11. Pi gets no OS sandbox, now or later, so
  `pi-primary-runtime` drops its isolation switch and reports missing isolation without enforcing
  it; Pi may run every provider's models, with Anthropic and OpenAI rows beside the default Z.ai
  GLM row and a per-tier provider order that falls back by credential readiness; Pi becomes a
  selectable Orchestration Agent after `dual-runtime-orchestrator`; and Lead and specialist go
  Pi-first, with planning following after the comparison report, which now includes a planning
  run.

### Fixed

- A packed install (`npx github:JoMe92/nogging#<tag> init` or `update`) now has every Console module
  the installed `nogg` imports: the Python modules behind the Cockpit, the Graph, the Roadmap's order
  of work and the Board's ticket actions. v3.10.0 left eleven `scripts/lib/` modules out of
  `package.json` `files` and the installer manifest, so in a target repository `nogg api tickets`,
  `roadmap`, `graph`, `attention`, `health`, `usage`, `delivery`, `discoveries` and `release` answered
  `source_error`, the Console's Cockpit, Board, Roadmap and Graph showed that error, and the
  `nogg ticket` verbs that use them could not load; a checkout was not affected. A package check now
  refuses an installed script that imports a module the installer leaves out, and the packed-install
  test checks that every imported module is installed, that the installed Cockpit verbs and
  `nogg api graph` answer, and that the Console serves the Cockpit, `#/agents` and `#/graph`.
  (SPEC-6aie, SPEC-xxoa)
- The Console guide installed in a target repository (`docs/nogging/console.md`) links the
  `nogg ticket settings` reference on the documentation site, because the installer does not ship
  `docs/commands.md` and the relative link led nowhere. (SPEC-tf4q)

## [3.10.0] - 2026-12-11

### Added

- The Console opens on a Cockpit. Its "Today" page (`#/`, `#/cockpit`) lists everything that waits for
  the Product Owner, act-now items first and each linked to where it is handled: sessions waiting for
  input or blocked, plans and results waiting on a ticket, blocking discoveries, blocked Beads,
  unsigned acceptance reports and a diverged `develop`. The navigation shows the number of act-now
  items. It is read-only, backed by the new `nogg api attention`. The Overview moves, unchanged, to
  `#/overview`. (SPEC-bjpv)
- The Cockpit has a "Delivery" sub-page (`#/cockpit/delivery`): the open pull requests against
  `develop` with their check state and tickets, the recent merges, CI on `develop`, the 7-day test
  trend with the time runs waited for a test slot, and `develop` against `origin/develop`. It is
  read through the new `nogg api delivery`, which makes one cached `gh` call for every reader. A
  pull request with failing checks is a new `ci-failing` item under "Needs you", read from that
  cache. The page changes nothing. (SPEC-a5gi)
- The Cockpit has a "Usage" page (`#/cockpit/usage`, backed by the new `nogg api usage`): each
  harness's 5-hour and weekly quota as a bar with its used share, reset time and the age of the
  reading, and the tokens spent today and in the last 7 days per runtime and model, with the ten
  Beads that used the most. It reads local files only and never probes a provider: an unknown or
  stale window is said in words (never shown as zero), and Pi and Antigravity show their cached
  snapshot or `not sampled` with the terminal command that samples it. Tokens only, no currency.
  (SPEC-l8pg)
- The Cockpit has a "Discoveries" page (`#/cockpit/discoveries`). It lists the discoveries that wait
  for the next planning session, blocking first, each with its Bead (linked to the ticket page),
  change, age and the latest note as text, filterable by group and change, and says how many wait. It
  is read-only: nothing is acknowledged from the Console, which names `/discovery-review` for
  triage. It is backed by the new `nogg api discoveries`, which leaves out any owner. (SPEC-m321)
- The Cockpit's "Today" page has a health panel: one line each for the host's load and memory, the
  test slots (holders by stage and age, the queue, the last nightly run), the loops (next due run,
  latest failure), a global pause and its end, the sessions per group as `running`, `idle` and
  `ended`, and local `develop` against `origin/develop` with the age of the last fetch, each with a
  level in words. It is backed by the new `nogg api health`, read every 15 seconds; it reads local
  state only, changes nothing it reads, and a part it cannot read says Unknown. (SPEC-usvv)
- The Cockpit has a "Release" page (`#/cockpit/release`): a release checklist with a level in words for
  each check and "N of M checks pass". It shows the commits on `develop` since the latest version tag
  by type, the entries under `[Unreleased]` in the changelog, changes ready to archive, the state of
  each active change's acceptance report, CI on `develop` and its sync. It decides nothing: it never
  says a release is ready and has no control that cuts one. It is backed by the new `nogg api
  release`, which reuses the delivery cache for CI and sync. (SPEC-f1mg)
- A fast-lane Bead that outgrows its limits is stopped with `needs-spec`: when
  `ceremony.mode` is not `always-full`, the commit hook refuses a commit for a
  `ceremony:fast` Bead whose branch changes more than 2 production files or 200 production
  lines from its merge point with `develop` (test files do not count), `nogg test commit`
  and `nogg test bead` print the same finding, and `task-done` refuses. The refusal names
  the counts, the limit and the Lead's steps. The new `nogg fast-lane-check <bead>` is the
  check the hook calls; with no tracker the hook warns and allows. (SPEC-2cz5)
- Choose the model as well as the effort for a tier: `tier_overrides.<tier>.<agent>` for `claude`
  and `codex` accepts `model`, `effort` or both. Launches with `--tier` use the override
  (explicit `--model` still wins) and record `selection_tier_model_source`, `models` prints
  `model=<m> (project; table <t>)`, `models check` counts each overridden entry once, and
  `nogg api routing` adds `model_source` and, when overridden, `table_model` to every cell.
  Antigravity and Pi stay refused. A model is 1 to 120 characters, a letter or digit and then only
  letters, digits and `. _ : / @ + -`, in the configuration and in a Console settings request,
  and a refusal never repeats the rejected value. (SPEC-xak7, SPEC-gz1n)

### Changed

- The shipped orchestrator guidance no longer carries a Codex cost policy or fixed Codex model
  spellings. `.nogging/launch-prompts/orchestrator.md`, `/orchestrate`, `docs/operating-model.md`,
  `docs/model-selection.md` and `docs/using-with-codex.md` now state one generic routing
  procedure: classify the tier and launch with `--tier` and no `--agent`; copy the reason and the
  launch's `routing=` line into the Bead note; pass `--agent` only on Product Owner instruction,
  for an exact resume or for an allow-listed model whose `note` holds; relaunch with
  `--skip-agent <agent>` after a provider runtime limit; and change the routing file only on
  explicit instruction. `docs/model-selection.md` keeps the table values with a neutral rationale
  and documents route precedence and tier recording for an agent without a table entry.
  `scripts/runtime-guidance-docs.test.sh` requires the routing phrases and fails on the old policy
  wording.

  **Upgrade note.** A deployment that relied on the removed policy to default Codex to a fixed
  model should state that preference in its own agent routing file. This is an equivalent
  `.nogging/agent-routing.json` (or the file `agent_routing_file` names):

  ```json
  {
    "schema_version": 1,
    "roles": {
      "lead": [
        {"agent": "codex", "backend": "tmux",
         "models": {"routine": {"model": "gpt-6-luna", "effort": "low"},
                    "standard": {"model": "gpt-6-luna", "effort": "medium"},
                    "complex": {"model": "gpt-6.1-sol", "effort": "low"}},
         "allow": [{"model": "gpt-6-luna"},
                   {"model": "gpt-6.1-sol", "efforts": ["low"],
                    "note": "extremely hard tasks only"}]}
      ]
    }
  }
  ```

  Check it with `nogg route check` and preview a launch with `nogg route --role lead --bead <id>
  --tier standard`. Without a routing file nothing changes. (SPEC-xjcc)
- The session page shows the live status first, local times with their age, a compact lifecycle
  and the output in its own scrolling pane that keeps your place, and reads itself every 10 s
  while the session runs (with Pause and Refresh). A `done` or `blocked` signal older than the
  live state no longer decides the status, and a running session is never listed `done` from its
  record alone (a working Lead whose backend did not answer was shown `done`); `nogg api session`
  adds `signal_is_current`. (SPEC-nonu)
- The Console has a Settings area with the sub-pages "Models per tier", "Routing" and "Defaults"
  (`#/settings`, `#/settings/models|routing|defaults`). The Agents page moves into it, and
  `#/agents` still opens Routing; the navigation is Overview, Board, Roadmap, Settings. A model or
  effort a project overrides is marked "project, table: ..."; Defaults shows the default harness
  and backend, the Lead cap and the Lead access with where each is set. (SPEC-u57p)
- The Console has one design system: shared tokens (feedback roles, type, radii, elevation, focus
  ring, motion that stops under reduced motion) and shared components with hover, focus, active,
  disabled and busy states, shown on a reference page at `#/design`. The app shell, the login and
  the Overview use them, and a stylesheet scan keeps view stylesheets to layout. What each page
  reads, says and does is unchanged. (SPEC-jl9o)
- The session page and the three Settings sub-pages use the shared components (buttons, times,
  notice, chips, tabs, tables and the empty and failed states) and their stylesheets keep layout
  only. What each page reads, says and does is unchanged. (SPEC-zjkf)
- The Board, the Roadmap and the ticket page with all its forms use the shared Console components:
  the Board tabs, filters, "New ticket" form, card controls and chips, every ticket form and
  status chip, and the empty, waiting and failed states. Their stylesheets keep layout only, and a
  control whose action runs now says so. What each page reads, says and does is unchanged.
  (SPEC-z45k)
- The Roadmap shows the ready frontier and the flow: a flow line on top (Beads closed in 7 days,
  tickets per stage, the oldest work in progress), and per change the counts, a "Ready now" line
  and, for a waiting Bead, the Beads it waits for as links. `nogg api roadmap` adds `ready`,
  `in_work`, `blocked`, `waiting` and `closed` per change, `ready` and `blockers` per task and a
  `flow` section; no existing field changes. (SPEC-qg50)
- The Product Owner requests a model or effort change for one tier and harness from the
  Console's "Models per tier": after a confirmation naming the exact `tier_overrides` key and
  value, `nogg ticket settings` (new; the operator or a Console grant) makes one tracked Bead
  labelled `nogg:settings` and, when asked, starts one Lead on it within `console.max_leads`. The
  Console writes no file; the change lands through the Lead's pull request. A repeat returns the
  same Bead, a different value while one is open is refused (`settings_pending`), and `nogg api
  routing` lists the pending requests (`pending_settings`). (SPEC-vl9g)
- The Roadmap shows the order of work beside its list (above it on a phone): the open changes in
  numbered steps, parallel within a step, with suggested placements, the dependencies between changes
  and their evidence, and recorded conflicts; no date or duration, and it does not yet steer which
  work starts. `nogg api roadmap` adds `order`, derived from the open Beads' `blocks` edges and one
  plan record (label `nogging:roadmap-plan`) that no list or count includes. `nogg roadmap conflict
  add|remove|list` records conflicts for the operator and planning sessions only; no existing field
  changes. (SPEC-r41r)
- Every session has one state, `running`, `idle` or `ended`, from one rule: `nogg api sessions`,
  `session` and `watch` carry `state` (and a running session a `last_output` line), the Board's live
  Lead count uses it, and `status` stays as the note ("idle · signalled done"). The Console's
  Overview becomes the **Agents** page at `#/agents` (`#/overview` still opens it): the only page that
  lists and counts sessions, with group counts like "3 running · 4 idle" and ended sessions apart. Its
  Loops group shows the loop definitions with their last and next run (new `nogg api loops`).
  Settings › Routing lists no session and `nogg api routing` drops its `sessions` part. The session
  page's lifecycle list is a fixed-height scrollable pane. (SPEC-q6uc)
- The Console has a Graph page (`#/graph`, after Roadmap): a 2D map of the whole Beads graph,
  drawn as SVG with no library. It opens on the changes as cards with their open and closed counts,
  opens a change into its Beads in a layered layout, pans, zooms and pinches, and every node is
  reachable by keyboard with a panel of its fields, its edges and a link to its ticket. The new
  read-only `nogg api graph` returns the nodes (no person, titles cut to 120 characters), the typed
  edges, the clusters and a deterministic layout, cut to 5000 nodes with `truncated` and `total`.
  (SPEC-ofxl)
- The Product Owner moves a change in the Roadmap's order of work, by dragging its handle onto a step
  or a gap between steps, or through a "Move" menu that needs no drag (join step N, new step before
  or after N). A target that must not be used is marked with its reason before the drop and is never
  sent. The move runs the named action `ticket.roadmap` and `nogg ticket roadmap` (new; the operator
  or a Console grant holding change, placement, step and version), which checks it against the Beads
  of that moment and refuses `must_not_run_in_parallel`, `would_run_before_prerequisite`,
  `plan_changed`, `unknown_change` or `unchanged` with both changes and the evidence; an allowed move
  is one Beads update of the plan record and writes no change Bead. (SPEC-tsz5)
- The Console's Graph page replays history: a timeline from the first Bead's day to today, with "A
  week back", "A week forward" and "Today", shows the Beads created by that day and marks closed
  those closed by then, without moving any node; it says that a past day shows a Bead as open between
  its creation and its closing. A "Show" filter chooses "Open only" (the default on a phone), "All"
  or one change, an empty result is said in words, and a list view under the map lists the same
  Beads as text with their ticket links. No new API field. (SPEC-7796)
- The testing policy adds "Keep the suite small": no test file runs another test file, one packed
  end-to-end path, one or two representative cases per rule at the command level, no documentation
  wording unless the words are the contract, and a stated time budget for pull-request CI.
  `CONTRIBUTING.md` states that budget (the `checks` job under 5 minutes, its `scripts/test` step
  under 4) with the latest measured run, the code reviewer checks new tests against the rules, and
  `scripts/suite-shape.test.sh` fails on a test that runs another `*.test.sh` or runs `npm pack`
  outside `cli.test.sh`. The packed Console start moves into that one packed path and
  `scripts/packed-console.test.sh` is removed. (SPEC-iweq, SPEC-4ybi)
- The packed install path in `scripts/cli.test.sh` covers routing: `init` scaffolds
  `agent_routing_file` and writes no routing file, `update` keeps a config without the key and an
  existing routing file unchanged, an install without a routing file launches Claude, Codex, Pi
  and Antigravity with no route, and one with a routing file routes, pins and previews.
  (SPEC-vtbv)
- This repository runs its sessions on herdr (`session_backend: herdr`) and enables the
  `glm-usage` Pi extension (`pi_extensions`); the shipped defaults stay `tmux` and no extension.
  (SPEC-03rw, SPEC-wyhz)
- Planned, not yet built: the OpenSpec changes `pi-harness-parity` (Pi authority, context,
  resume, model and effort, token accounting, input delivery, specialists and web access on a par
  with Claude Code and Codex) and `pi-primary-runtime` (a versioned capability contract, a
  Pi-first routing preset and a comparison run) are on `develop` with their Beads.

### Fixed

- A routine ticket (type `bug`, `chore` or `task`) with no linked change and no planner run says
  "No change needed for a routine ticket" in its Plan section instead of listing empty planner
  sessions and change; "Release and progress" and "Results" say there is nothing to release or
  report, and "Hand to planner" stays a secondary action. (SPEC-paab)
- Settings › Routing no longer prints `[object HTMLElement]` in place of its sections. (SPEC-2ptg)

## [3.9.0] - 2026-12-11

### Added

- Create a ticket from the Console: the Board's "New ticket" form runs the named action
  `ticket.create`, which reaches `nogg ticket create --grant <g>` with its title, description,
  type and priority only inside the single-use grant. Fields have fixed limits (`bad_field`), a
  repeated idempotency key creates nothing, the ticket gets no label, every Beads write of a
  ticket verb passes a fixed actor, and the audit holds no ticket text. The action frame now
  checks a body rule per action name. (SPEC-z2cg)
- Move and order tickets from the Board: a human ticket's card offers "Make next", up, down,
  priority, "Later", "Back to open", "Drop" (with a reason and a confirmation) and "Reopen",
  through the actions `ticket.move` and `ticket.order` and the new verbs `nogg ticket move` and
  `nogg ticket order`. A move follows an allow-list by stage; the order is a `nogg_rank` metadata
  rank, normally one write. `nogg api tickets` adds `rank` and `next` to each entry and lists the
  entries in board order; the next ticket carries a "Next" mark, which starts nothing.
  (SPEC-600m)
- Accept or reject a ticket's result from the Console: at stage `review` the ticket view offers
  "Accept" (confirmed with the line that it does not sign the change's acceptance report) and
  "Reject" with a note of up to 4096 bytes, through `nogg ticket accept` and `nogg ticket reject`.
  A verdict is a review round in the ticket's `nogg_review` metadata that names `console` or
  `operator`, never a person; accepting closes only the ticket, rejecting keeps it open at the new
  stage `rejected`, and neither commits or touches `docs/acceptance/`. `nogg api ticket` adds the
  `review` section. (SPEC-0kvf)
- Send a rejected result back from the Console: the reject dialog asks whether it goes back to the
  planner, back to the Leads or waits, shows that send-back's role, routing, access and lock or
  Lead room in its one confirmation, and posts it only after the reject is done; at stage
  `rejected` "Back to planner" and "Back to Leads" stay. `nogg ticket plan` starts a revision
  planner `ticket-<id>-r<N>` for a rejected linked ticket without quoting the note, and the new
  `nogg ticket rework` (action `ticket.rework`) makes one rework Bead per rejection round with the
  note as quoted data and starts one Lead on it within `console.max_leads`. (SPEC-fg1g)
- Console board actions, complete: a packed install refuses `nogg ticket create` without a grant
  (`not_allowed`) and serves a logged-in session a Board with the "New ticket" form
  (`scripts/packed-console.test.sh`); README.md, the docs index and the guides link the new
  Console headings; the Console section of `docs/security-model.md` drops its stale "Not yet in
  place" note for a pointer to "Console actions"; an unsigned live acceptance is recorded in
  `docs/acceptance/2026-12-11-console-board-actions.md`. (SPEC-v0it)
- `nogg route --role <role>` previews a launch's routing decision: it runs the same probes with a
  read-only admission over the usage reservation ledger, exits 0, 75 or 1 as the launch does and
  writes no record, log, worktree or reservation. `nogg models --agent <agent> --tier <tier>`
  names the routing entries that override the tier and adds `routes` to its JSON. (SPEC-382x)
- Test runs wait in an ordered queue for a shared test slot and say where they stand (`waiting for
  a test slot (position k)`); a gated run gives its tests an even share of the cores
  (`NOGG_TEST_JOBS` = cores / slots, unless set) at `nice 10`, and `nogg run-quiet` takes a slot
  when it wraps a suite or a build. This repository lists all four stages in
  `testing.heavy_stages`; the shipped default stays `bead` and `full`. See
  [test control](docs/test-control.md). (SPEC-0aig)

### Changed

- A Lead runs only `nogg test changed` and `nogg test commit` locally and leaves `nogg test bead`
  to CI unless it records a reason in the Bead note. `AGENTS.md` hard rule 3, `CLAUDE.md`, the
  tests path rule and [the testing policy](docs/testing-policy.md) say so; the rule on weakening a
  test is unchanged. (SPEC-0aig)

### Fixed

- An outage of the Beads store no longer counts toward token-usage batch quarantine: a Dolt
  timeout, or an error followed by a failing store probe, leaves the batch pending, so three
  outages no longer quarantine a valid batch. (SPEC-ie0a)
- A Lead rebases and cleans the worktree it allocated for its own Bead, under the branch the
  worktree is really on (the allocated name is kept); the rebase broker accepts a Lead launched at
  the repository root for that worktree. (SPEC-kb6l)

## [3.8.0] - 2026-12-11

### Added

- Console stage two, tickets: the Board, the Roadmap and a ticket view that hands a human ticket
  to a planner, releases its plan to at most five Leads and shows their results, each step a
  confirmed, CSRF-protected and audited action (the entries below). A packed install runs
  `nogg api tickets` against a stub `bd` and serves the ticket views
  (`scripts/packed-console.test.sh`); `docs/console.md` and `docs/console-api.md` cover stage two,
  README.md and the docs index link them, and an unsigned live acceptance is recorded in
  `docs/acceptance/2026-12-11-console-tickets.md`. (SPEC-fpt7)
- Results on a ticket: per Bead of its change, the Console shows the pull request link and CI
  state (one cached `gh pr view`, `unknown` without `gh`), the Lead's summary as text and its
  screenshots. `nogg evidence add` stores them for the Bead's own Lead or the operator (UTF-8
  summary up to 16 KiB; PNG, JPEG or WebP by magic bytes, up to 5 MiB and 10 per Bead; `0600`
  files under `.nogging/state/evidence/`); `nogg api evidence` returns one screenshot, and
  `/api/v1/evidence/<bead>/<sha256>` serves it only to a logged-in browser with a fixed type,
  `nosniff` and a sandboxing CSP.
- The Console has a read-only Board page (every Bead in its status column, human tickets by
  default, filters by kind, change, label, priority, type and text), a Roadmap page (OpenSpec
  changes with task progress and the recently archived ones) and a ticket detail view
  (`#/ticket/<id>`). They read `/api/v1/tickets`, `/api/v1/roadmap` and `/api/v1/tickets/<id>`,
  answered from single refreshers (30 s and 60 s) so browsers start no process, and show every
  Bead and repository text as text.
- The Orchestration Agent can start, bind, log in to and switch off the Console for the
  Product Owner: `nogg api caller` reports a caller `class` proven from the session record,
  and the Console's gated acts admit only `operator` and `orchestrator`. An orchestrator
  link is printed once, lives 5 minutes and kills the previous one; every gated act is
  appended to `audit.jsonl` and shown by `nogg console service status`. A process inside
  two sessions' trees gets no class. The file-tool fence around `.nogging/state/console/`
  arrives with Console actions below (SPEC-wgph), before any state-changing action. See
  `docs/security-model.md`. (SPEC-rznf, SPEC-gtlq)
- Console actions: a state-changing request is a named action (`ticket.plan`,
  `ticket.release`) with a CSRF token (`GET /api/v1/csrf`, header `X-Nogg-Csrf`), an
  idempotency key, `202` and a status at `/api/v1/actions/<id>`, at most one per ticket and two
  in total, and a start and result line in `audit.jsonl` without secrets for every action that
  starts (requests refused before that are not audited). It reaches Nogging only through
  `nogg ticket plan|release` with a single-use grant; `nogg ticket` refuses every agent session
  it can identify, the orchestrator included. A file-tool fence around `.nogging/state/console/`:
  `Read`, `Edit` and `Write` deny rules in the restricted and trusted Claude profiles and a
  refusal in the Pi guard and `agy-guard` (whose shell-text match is an early guard, not a
  sandbox). Shell access stays a stated residual: a trusted Claude session can still drive an
  action, a restricted Codex can read the secret, and a trusted Codex is not fenced. See `docs/security-model.md`. (SPEC-wgph)
- Hand a human ticket to a planner from the Console: the ticket view shows "Hand to planner" at
  the stages `none` and `planner-ended`, confirms the planning routing order, access level and
  planning lock holder, and shows the plan (planner sessions with live status, the linked change
  and its tasks). `nogg ticket plan` launches and kicks off one planner through `nogg session
  launch|kickoff` (planning id `ticket-<id>`, `-r<N>` on a retry), never a second one, never
  waiting for the planning lock; `nogg ticket link` lets only the ticket's own planner or the
  operator link its change. See `docs/console.md`. (SPEC-2rs3)
- Release a ticket's plan from the Console: "Release plan" at `plan-review` and "Start next
  ready tasks (N)" afterwards confirm the ready Beads, the room under `console.max_leads`, the
  Lead routing order, the access level and the plan commit. `nogg ticket release` records the
  release against that commit (`plan_changed` when the plan moved on), then launches one Lead
  per ready Bead no live Lead holds, at most `console.max_leads` (1 to 5, default 5) live at
  once, and reports each Bead it left waiting. The ticket's progress panel shows each Bead's
  Lead and its live status without a reload. The `console.*` keys are documented in
  `docs/configuration.md`. (SPEC-3oyx)
- `nogg api tickets`, `nogg api ticket <id>` and `nogg api roadmap` print the Console's board
  (every Bead as a ticket, with a derived ticket stage for human tickets, the planning lock and the
  `console.max_leads`, `console.lead_access` and `console.planning_access` settings), one ticket
  with its plan and progress, and the roadmap from OpenSpec. Read-only (`bd --readonly --sandbox`,
  `beads_unavailable` when Dolt is down), with no person-name field and addresses replaced by
  `<address>`; schemas and examples under `schemas/console-api/v1/`. (SPEC-tg86)
- `nogg console --bind <address>` serves a literal private address (loopback, RFC 1918,
  `169.254.0.0/16`, `100.64.0.0/10`, IPv6 unique-local, link-local with a zone), and
  `nogg console service enable|disable|status` keeps the Console running as an always-on
  user service (`Restart=always`) on the recorded address. Both are operator acts at a
  login terminal: a supervised session is refused and binds, writes and enables nothing.
  (SPEC-5hkm)
- The Console overview updates live: the Console runs one `nogg api watch`, restarts it with
  capped backoff when it ends, and pushes snapshots and changes to logged-in browsers on
  `GET /api/v1/events` (Server-Sent Events, behind the session check, closed within one heartbeat
  of a secret rotation, capped apart from the request cap). The page shows when the data was last
  confirmed, a banner after 30 seconds of silence, and reconnects by itself; polling pauses while
  live data flows. See `docs/console.md`. (SPEC-tbzg)
- Permission rule sets, one spelling per runtime: `FLOOR_COMMANDS` in `scripts/nogg` is the
  single command-floor list (the `rm -rf` spellings, `sudo`, `dd`, `mkfs`, `mkfs.*`, `shutdown`,
  `reboot`). The restricted and trusted Claude profiles stop repeating it (the launch merge adds
  it), the Codex rules, the Pi guard and the Antigravity guard cover the same list including the
  fork bomb, and `scripts/floor-parity.test.sh` checks them against each other. The `restricted`
  profile also denies the GitHub CLI. A restricted session now ends by committing and signalling
  `done "branch <name> committed, not pushed"` (hard rule 6, the agent blocks, the lead-workflow
  skill and the `no-autonomous-claim` prompt say so). `docs/security-model.md` gains a *Permission
  rule sets* section that maps each rule set to what enforces it. (SPEC-2cdn)
- `nogg doctor` prints NOTE lines, never failures, for local permission rules in
  `.claude/settings.local.json` that a tracked allow already covers, that are malformed, that name
  a missing script or directory, or that spell a floor deny non-canonically (a count and at most
  three examples each; a credential-looking rule is masked; the file is never edited). It also
  notes a model table whose `researched_at` is older than `model_selection.review_after_days`
  (default 42) and the top-level `.nogging/state/` entries no command owns, each with its age.
  Both are read-only. (SPEC-2cdn, SPEC-dqwc)
- A sandboxed Codex Lead launched with `--bead` gets exactly two writable roots beyond its
  sandbox: the worktree path that `nogg worktree implement` allocates for that Bead (created empty
  at launch; `worktree implement` accepts an empty directory) and
  `$XDG_CACHE_HOME/nogging/usage/reservations`. The launch output and the session record list
  every writable root. A write that meets a read-only file system prints one message with the
  path, the sandbox and the next step instead of a traceback; an `openspec/` path points to a
  discovery note. See `docs/using-with-codex.md`, `docs/security-model.md` and
  `docs/failure-recovery.md`. (SPEC-lmju)
- `.claude/rules/openspec.md` and `.claude/rules/tests.md` carry Claude-only guidance for their
  paths, and `scripts/instruction-budget.test.sh` keeps the instruction files within their size
  budgets, the `@AGENTS.md` import in place, the placeholders out and each path rule's `paths:`
  list intact. (SPEC-sj2e)

### Removed

- The Claude-only `pre-tool-use-lead-launch-guard` hook and its `Bash` `PreToolUse` entry, and the two
  legacy files `.nogging/session-launch-profile.json` and `.nogging/session-launch-prompt.md`.
  `session launch` still refuses a Lead or specialist launch for a Bead with an unmet blocking
  dependency and names the blocking Bead IDs. `npx nogging update` removes the unmodified hook file
  and only its settings entry, keeps a hook you changed and reports it. (SPEC-dqwc)

### Changed

- `scripts/test` runs the suites in parallel, one per CPU by default (`--jobs <n>` or
  `NOGG_TEST_JOBS=<n>`; `1` is the old serial run). Each suite's output is printed whole when
  it ends; names, `PASS`/`FAIL` lines, summary, exit code and `--timings` stay the same. A suite
  that must run alone marks itself `# nogg-test: serial`. See `docs/testing-policy.md`.
  (SPEC-kxky)
- CI no longer runs a second time when a pull request merges into `develop`; pushes to `main`
  still run. (SPEC-kxky)
- Every Nogging refusal names the rule and an allowed way forward: the Claude OpenSpec guard, the
  Pi guard, the Antigravity guard (which names the rule category and never echoes the command) and
  the Codex floor rules. Hard rule 6 in `AGENTS.md`, the agents block template and the launch
  prompts now say that a refusal naming an allowed alternative means use it once, and one naming
  none means signal blocked; switching runtime or retrying the same command remain forbidden.
  (SPEC-lmju)
- `CLAUDE.md` imports `AGENTS.md` with one line, keeps the managed Beads block byte-identical and
  the Lead delegation rules, drops its copies of the Orchestration Agent and multi-machine
  sections, and fills the Build & Test, Architecture and Conventions sections (115 lines).
  `AGENTS.md` keeps every hard rule word for word and falls to 215 lines by pointing at the
  runtime guides, which now hold the Codex, Pi and Antigravity *Agent notes*, and the operating
  model, which holds the full *Planning only* rule and the orchestrator reference. The
  orchestrator launch prompt is under 9 000 bytes with every prohibition kept. (SPEC-sj2e)

### Fixed

- `nogg api version`, and with it `nogg console`, works in an installed repository: it
  reported a `source_error` there because it read a `package.json` that only Nogging's own
  checkout has, and in a repository with a `package.json` of its own it would have named
  that project's version. It now names the version the installer recorded.
  `scripts/packed-console.test.sh` packs Nogging, installs it with `init` and starts the
  Console there without `node_modules`; `docs/console.md` opens with the path from a fresh
  install to a phone, and README.md and the docs index link the Console and its API.
  (SPEC-yxro)

- The CI oldest-runtime job (Node 18, Python 3.9) runs on `ubuntu-24.04`, since the newer
  default runner image has no Python 3.9. (SPEC-kxky, SPEC-quj7)
- 39 tracked scripts, among them `scripts/hooks/agy-guard` and many `*.test.sh` files, carried
  Git mode `100644`, so an installed or checked-out copy lost its executable bit. They are
  `100755`, and `scripts/script-modes.test.sh` fails naming each tracked `scripts/` file with a
  `#!` line or a `.test.sh` name that is not executable. (SPEC-lmju)
- A sandboxed Codex launch refuses the Bead's worktree as a writable root when the Bead ID is
  not a plain ID or the path is a symlink or leaves the checkout's parent, and `nogg worktree
  implement` refuses a symlinked location. (SPEC-lmju)
- The `commit-msg` hook exempts Dependabot dependency commits (a `chore(deps*)` subject with its
  `Signed-off-by` trailer) from the Bead-token rule, which they cannot satisfy; every other
  commit-message rule is unchanged. (SPEC-sx2u)

## [3.7.0] - 2026-12-10

### Fixed

- The Beads issue ID token in a commit subject accepts a prefix of either case, so a
  project whose Beads IDs use a lower-case prefix (`[myproject-5nql]`) can commit past
  the `commit-msg` hook and is seen by the LIMBO check in `doctor` and `recover`.
  Placeholders such as `[BEAD-XXX]` and an empty `[]` stay refused. (SPEC-3bne)

### Added

- `nogg api version`, `caller` and `sessions`: a versioned, read-only JSON
  contract for the Nogging Console, with allow-listed session data, grouped
  live status, operator-terminal proof and this repository's unmanaged herdr
  agents. The API schemas and examples ship with Nogging. (SPEC-jd1n)

- `nogg console` starts the Nogging Console, a separate Node.js component in `console/`
  with no runtime dependency and no build step, in the foreground on `127.0.0.1:7480`. It
  refuses a `nogg api` that does not speak its version, checks `Host`, `Origin`, method,
  size, header count, connections and time on every request, sends a strict
  Content-Security-Policy, refuses every data route until a login exists, and serves an
  app shell with navigation, a theme switch and empty states. The installer ships
  `console/` and `docs/console.md`, and `scripts/test --only` runs a changed
  `console/test/*.test.js` through `scripts/console.test.sh`. See `docs/console.md`.
  (SPEC-8s54)
- The Nogging Console login: a browser logs in only with a one-time link that
  `nogg console` or `nogg console login` prints on an operator terminal (never to a pipe,
  never in a supervised session). A code works once and for 10 minutes and is stored only
  as a hash; the session is a signed `HttpOnly`, `SameSite=Strict` cookie that guards every
  data route and event stream for 30 days; failed logins are rate-limited; and
  `nogg console login --rotate` logs every browser out. See `docs/console.md`. (SPEC-5ymu)
- `nogg api routing` and the Console's Agents page: the routing order per role, the default
  harness and backend, the model and effort per harness and tier with their source (model table
  or project override), and what each running session actually uses. A missing or invalid
  routing file is shown, not fatal; the page is read-only. See `docs/console.md`. (SPEC-akv3)
- `nogg api watch` streams a snapshot of the sessions and then their changes as
  newline-delimited JSON, re-reading on herdr pane events through its own read-only
  client, on record and lifecycle-event changes every 2 s and fully every 60 s, with a
  heartbeat every 15 s. It resynchronises with a fresh snapshot whenever the herdr event
  stream ends, marks a snapshot taken without herdr, never starts a herdr server and
  exits 0 when its standard input closes. See `docs/console-api.md`. (SPEC-n1s3)
- The Nogging Console overview shows every agent grouped by Orchestrator, Planning, Execution
  and Loops, plus unmanaged herdr agents, with harness badge, model, tier, live status, Bead
  or planning id, backend and age. One refresher reads `nogg api sessions` at most every 15
  seconds while a browser looks, so browsers cause no extra processes. See `docs/console.md`.
  (SPEC-cx4x)
- `nogg api session <name>` and `nogg api output <name> [--lines N]` return one session's
  fields, lifecycle history and latest signal, and its recent output as plain text (live
  pane or the end of the log across rotations, at most 1000 lines and 64 KiB, escape and
  control characters removed, secrets and email addresses scrubbed, lines clipped to 2000 characters). The Console's session page at
  `#/session/<name>` shows them read-only with a refresh button and no input control. See
  `docs/console.md` and `docs/console-api.md`. (SPEC-ii80)
- The `ceremony` block of `.nogging/config.json`: `ceremony.mode` (`always-full`, the
  default, `adaptive` or `always-fast`), the fast-lane file and line limits and the lite
  minimum score. `nogg ceremony` prints the mode and limits in effect, and
  `nogg triage <description>` picks a lane (full, lite or fast) by fixed rules from the
  description and the stated facts, prints every rule that fired, and with `--bead <id>`
  appends the result to that Bead's note. A bad value is a WARN in `doctor` and keeps
  the default. With the block unset nothing changes. See `docs/configuration.md`.
  (SPEC-olgu)
- The fast lane: `nogg quick "<title>" --accept "<criterion>"` (3 to 5 criteria, the
  triage flags) creates one Bead labelled `ceremony:fast` without an OpenSpec change,
  or refuses under `always-full`, for a lite or full lane, and for a wrong number of
  criteria. A Lead takes such a Bead from its kickoff, which names the title, the
  criteria and the fast-lane rules, to `nogg task-done`, which ticks nothing for it,
  on a branch `<type>/fast-<bead-id>`. The branch rule and `nogg worktree implement`
  accept that branch only when `ceremony.mode` is not `always-full`. With the default
  mode nothing changes. See `docs/operating-model.md`. (SPEC-x7l9)
- When `ceremony.mode` is not `always-full`, `nogg validate` and `doctor` print a NOTE
  for each open task whose text, outside its `Tests:` and `Check:` fields, names a code
  identifier: a call such as `parse_config()`, a `snake_case` or `CamelCase` name in
  backticks, or an `UPPER_CASE` constant. Paths, command lines, flags and dotted
  lower-case configuration keys are not noted. The NOTE never changes the exit code,
  and under the default mode nothing is printed. See `docs/operating-model.md`.
  (SPEC-zynl)
- The `/plan` prompts for Claude Code, Codex and Pi and the planning launch prompt carry
  a *Ceremony lanes* section. It applies only when `nogg ceremony` reports a mode other
  than `always-full`: the planner then starts with `nogg triage` and routes the fast
  lane to `nogg quick`, the lite lane to the lite scaffold and the full lane to the
  flow as before, and writes task text as behaviour and how it is checked, never
  function names, internal identifiers or constants. Under the default mode the
  planning flow is unchanged. The Antigravity plan skill is not changed. (SPEC-zynl)
- Lite specs, for `ceremony.mode` `adaptive` or `always-fast`. `nogg lite <change>`
  writes a lite change from the shipped template (`templates/lite/`): a `proposal.md`
  with why, what and eight completeness sections, an `.openspec.yaml` that marks the
  change lite and needs no spec deltas, and a one-task `tasks.md`. It runs only while a
  planning session holds the lock and needs OpenSpec 1.17.0 or newer. `nogg validate`
  refuses a lite change under `always-full`, and one that fills fewer than
  `ceremony.lite.min_score` (default 6) of its eight sections, naming the missing ones;
  `doctor` prints the same as a NOTE. Full changes are not scored, and with the block
  unset nothing changes. See `docs/operating-model.md`. (SPEC-3uit)
- `nogg dashboard pair`: the operator at a terminal, or the Orchestration Agent from
  the chat, gets a one-time pairing link from the running consented service, which
  signs a phone in with the same 30-day cookie as the token. A link is good for one
  sign-in within five minutes, on that server process and under the current secret;
  only a hash of its code is kept in memory, at most three are open at once, and a
  used link never yields a second cookie. The page says when a link was already used
  (from this address or another) or has expired. The service answers `pair` and
  `status` over `.nogging/state/dashboard/control.sock` (mode `0600`, same user only),
  every mint, sign-in and replay is appended to the audit trail, and `status` and
  `--rotate-token` now read the running service. See `docs/dashboard.md`. (SPEC-4sl7)
- `nogg dashboard service enable --bind <address>`: the operator enables the dashboard
  once as a user service, at a login terminal, by typing the address. The consent is
  recorded in `.nogging/state/dashboard/consent.json` (mode `0600`), the user unit
  `nogg-dashboard-<slug>.service` serves exactly that address and never prints a token
  or a link, and refuses to run outside its own cgroup or on a tampered consent.
  `service disable` (operator or Orchestration Agent) ends it, and `nogg dashboard
  status` shows the consent, the unit and the last events. Every consent, revocation,
  network start and stop, and rotation is appended to `.nogging/state/dashboard/audit.jsonl`
  and copied to the journal. `doctor` notes or warns about the service and stays silent
  when the dashboard is unused; `remove` names `service disable` while the unit is
  enabled. The installer never writes the unit. See `docs/dashboard.md`. (SPEC-c6p9)
- `nogg dashboard`, an optional foreground read-only web dashboard for desktop and
  phone. The start page shows Bead progress, project age, activity, agent-hours,
  known tokens, commits and test cost, with gaps shown as gaps and never as zero. A
  table filters, sorts and searches every Bead, one detail view holds a Bead's
  evidence, and a dependency graph covers a change, a Bead's neighbourhood and the
  ready frontier. It binds to a private address only, needs a token for every network
  bind, answers GET and HEAD with a strict response policy, and adds no state: it
  ships with `init` and `update`, and needs no configuration key. The checks on a
  real phone, by touch and over a network bind are still open in its acceptance
  report. See `docs/dashboard.md`.
- The lean install: when `.nogging/config.json` sets `ceremony.mode` to `adaptive` or
  `always-fast`, `init` and `update` write a lean `AGENTS.md` block under 150 lines
  (the hard rules, the roles, and a list of skills), a `CLAUDE.md` block that only points
  to `AGENTS.md`, and five on-demand skills (`nogging-lead-workflow`, `nogging-planning`,
  `nogging-sessions`, `nogging-specialists`, `nogging-recovery`) under `.claude/skills/`
  and `.agents/skills/`. A mode change takes effect at the next `update`, both ways, and
  `doctor` warns until then. Under the default `always-full` an install is unchanged.
  See `docs/installation.md`. (SPEC-bok8)

### Changed

- The test suite is slimmer. Of the 201 `scripts/*.test.sh` files at 3.6.0, 150 remain:
  suites that only reran other suites, packed reruns, suites that never run in CI and
  documentation wording tests are deleted, and the edge-case matrices of the session,
  usage, routing, boundary and launch suites are cut to the rules they protect. The
  pull-request CI workflow runs once per pull request and cancels a superseded run
  (`push` runs only on `main` and `develop`). See `docs/testing-policy.md`. (SPEC-42sj)
- `nogg dashboard --bind <non-loopback>` now runs only on an operator terminal:
  outside a supervised session it is refused, before any socket and before a secret,
  unless stdin is a terminal, no ancestor is the shared Nogging session server, and,
  where the host runs systemd, the cgroup is a logind session scope. This closes the
  plain bypass through `nohup`, `systemd-run` (also with `--pty`), `setsid`, a
  detached pane on the shared tmux server or a dropped session variable. The
  refusal inside a supervised session and its message are unchanged. For a remote
  command use `ssh -t`. See `docs/dashboard.md`. (SPEC-kjkk)
- Shipped files carry neutral placeholders only: the usage author is now
  `Nogging Usage <usage@nogging.bot>` (it was a `nogging.local` address), three test
  suites use a `nogging.bot` fixture identity, and the orchestrator permissions
  template no longer shows a concrete home directory. A release scan in a consumer
  project no longer reports them.

## [3.6.0] - 2026-11-01

The headline is the test policy and test control: a repository that uses Nogging no
longer ends up with an agent-written suite that takes an hour and blocks development.
See `docs/testing-policy.md` and `docs/test-control.md`; an existing repository
with no `testing` block keeps working and gets one notice.

### Added

- A short, framework-neutral test policy ships as `docs/nogging/testing-policy.md`
  (what to always test, what not to test, the level per change, mocks only at
  process boundaries, expensive setup once per run, no real sleeps). The
  `code-reviewer` specialist gains a test-value checklist. A `tasks.md` task now
  carries a `Tests:` field with sizes (`small`, `medium`, `large`) in every
  runtime's planning prompt; `nogg validate` and `materialize` refuse a new task
  whose `Check:` demands the full suite (bare `scripts/test`, a whole suite,
  `nogg test full`) before any Bead is created, and only print a NOTE for a task
  that already has a Bead. A missing or sizeless `Tests:` field is a NOTE.
  `task_sizing.bead_test_lines` (default `[1, 1500]`) adds a per-Bead test-line
  budget to `nogg task-sizing`. (SPEC-s8ev)

- `nogg test changed|commit|bead|full` is one entry point per testing moment. Each
  stage runs through `run-quiet` under the session's deny rules, reports a budget
  and never kills a run. `full` is refused wherever CI runs it, unless `--release`,
  `--nightly` or `--allow-full "<reason>"` permits it. `bead` and `full` share two
  host-wide `flock` slots, and every run appends one record to
  `.nogging/state/testing/runs.jsonl` in the main checkout. Existing repositories
  keep working with no `testing` block; `update` prints one line saying so, and a
  malformed value is only a `doctor` WARN. `scripts/test` gains `--only <path>...`
  and `--timings <file>`, and behaves as before without arguments.

- `scripts/check-test-integrity <base> [--enforce]` flags, over the whole range
  `<base>...HEAD`, a deleted test or test file, a newly added skip or
  expected-failure marker and a modified test file whose assertion count falls
  (pytest, unittest, Jest/Vitest, Go, Rust, JUnit and shell). A move or rename
  inside the range is not a finding; a `Test-Integrity: <reason>` trailer on a
  commit in the range clears the rest. The analysis is the pure
  `scripts/lib/testing_diff.py`; both ship in the package. See
  `docs/operating-model.md` *Test integrity*.

- Test cost is visible. `nogg test report [--days N] [--json]` prints a daily row
  per stage (runs, failures, median seconds, over-budget runs), the week-over-week
  change, the slowest tests, explicit full runs and the Beads outside
  `task_sizing.bead_test_lines`. `token-usage report --group-by bead` adds tests
  added, tests deleted, skips added and stage seconds per Bead, keeping every
  existing JSON field. `doctor` prints a NOTE when a stage's median rises past
  `testing.trend_threshold_percent` week over week, when its latest run was over
  budget, or when a Lead session used `--allow-full`. `nogg test bead` prints the
  Bead's test-line count and ends with the integrity rule, and `nogg test
  integrity [--base <ref>]` runs it alone; `testing.integrity` sets `report` or
  `enforce`, and a `Test-Integrity:` trailer also needs a `discovery` label on its
  Bead where `bd` is reachable. This repository sets `enforce`. (SPEC-sxk7)

- A nightly fallback for repositories whose CI runs no tests. `init` and `update` render
  `systemd/nogg-nightly-<slug>.service` and `.timer` and enable nothing; `doctor` says
  when to. `nogg test nightly` skips where CI runs the tests or the commit was already
  tested, defers on a busy host except at the 05:17 firing, and runs
  `testing.nightly.setup` and the full stage at low priority in a retained
  `<main>-nightly` worktree, leaving the shared checkout untouched. It writes
  `.nogging/state/testing/nightly-last.json`. A failed run is a `doctor` WARN and one
  non-urgent `nightly_failed` digest item that clears when a later run passes, and a
  fresh record locks `nogg test full` under `auto`. Run records also gain up to five
  `failed_names` from JUnit. `remove` names the worktree. (SPEC-kps8)

- `nogg doctor` checks, through `gh`, that CI really runs tests: a WARN when CI is
  configured and no test job is found, a NOTE for an old test job or for no CI, nothing
  when `gh` is unreachable. The result is cached in `.nogging/state/testing/ci-check.json`
  and never changes the exit code. (SPEC-4598)

- `nogg usage install-statusline --dry-run` previews the wrapper, the composed
  command and a diff of the Claude `settings.json` and writes nothing. A real
  install now backs up `settings.json` (`.nogging-install.bak`) and records
  the previous `statusLine`. New `nogg usage uninstall-statusline [--dry-run]
  [--json]` restores only that key, backs up first, removes the wrapper and the
  record, and is a no-op reporting `not_installed` when the capture is absent.
  The Claude `unknown` hint now states the effect in one line and links the
  docs section. (#280)

### Changed

- Agents work on the test stages, not on `scripts/test` once per Bead. `AGENTS.md` and its
  installed block, the Claude block, `CLAUDE.md`, the autonomous and orchestrator launch
  prompts, the `backend-engineer` and `test-runner` specialists and the operating model
  name `nogg test changed` while working, `nogg test commit` before a commit and
  `nogg test bead` once per Bead, link the test policy, and keep `nogg test full` for a
  release, the nightly run or a recorded reason. Weakening a test takes a
  `Test-Integrity: <reason>` trailer and a discovery note. (SPEC-4598)

### Fixed

- The Pi lifecycle extension now waits 20 s (was 3 s) for each `scripts/nogg session emit`,
  so a slow start under load no longer drops a Pi session's first `turn_start`/`turn_end`.
  Pi is still never blocked, events keep Pi's order and a killed call is not retried.
- Session wake and `session sweep --checks` judge a pull request's CI by the newest
  run of each check, so a failure that a later re-run superseded no longer keeps the
  pull request red (PR #350 and PR #355 stayed red after they passed). Ties and runs
  without a readable time keep the worse outcome. See `docs/session-wake.md`.
- A Codex session stopped by its usage limit is now `limit`, not `idle`. The state is
  read from the rollout's last turn (`usage_limit_exceeded`), with the pane as a
  fallback. The dispatcher no longer nudges it; it waits for the reset time (read
  against the error's own timestamp), sends one resume per limit error, waits again
  if the resume meets the limit again, and queues one `stuck` item when the message
  has no readable reset time. `session watch` carries `until` on the `limit` event.

## [3.5.0] - 2026-10-31

Session wake is the headline: finished or blocked sessions are noticed at once, and
it is on by default. See `docs/session-wake.md`; set `session_dispatch.enabled: false`
to switch it off.

### Added

- `nogg session dispatch [--once] [--dry-run] [--json]`: one deterministic
  follow-up pass with no model. It
  derives each Lead's state from live evidence, sends fixed, budgeted nudges
  to idle sessions, waits out usage limits, retires merged sessions when
  `retire_merged` is on, and queues what needs a decision. New
  `session_dispatch` and `orchestrator_context` config blocks refuse unknown
  keys in `validate` and `doctor`.
- The wake digest: `session dispatch` re-evaluates its queue on every pass and
  delivers what stays ready to the orchestrator as one message of at most
  1.5 KiB, idle-only, through the verified send, with quiet periods, a rate
  ceiling, a usage hold and one reminder. Item text is bounded, redacted and
  labelled as data. `nogg session inbox [--json]` shows the queue in every
  session, and the orchestrator prompt gains the wake protocol, the no-watcher
  rule and the capability check for kickoffs.
- `nogg pause [--until|--days] [--keep-loop <name> ...]`, `pause --status
  [--json]` and `nogg resume`: hold automation for up to 60 days. No digest,
  nudge, `limit` resume or scheduled loop goes out, the queue and retirement go
  on, and the pause ends by itself at the first `loop tick` or `session dispatch
  --once` past its end. What it held goes out as one digest with a `resumed`
  summary, and a pause in which nothing happened costs no wake. Mutations run
  from an operator shell and the Orchestration Agent; `--status` reads in every
  session. `doctor`, `session list`, `loop list` and `session inbox` show it.
- Launch-mode loops: a fresh, bounded `loop` session per run with the loop's
  exact agent, tier and authority, stopped and retired when it finishes or
  passes `max_runtime`. `init` and `update` render
  `nogg-loops-<slug>.service` and `.timer`, and `doctor` reports the timer, a
  stalled tick and unapproved, suspended or stale loops.
- Agent routing: an optional, user-owned `.nogging/agent-routing.json`
  (`agent_routing_file`) lists, per role (`lead`, `specialist`, `planning`), the
  agents to try in order, each with optional `backend`, `tiers`, per-tier `models`,
  an `allow` list and `on_unknown`. `nogg route [check]` prints or validates it,
  and `validate` and `doctor` report an invalid file. `session launch` without
  `--agent` starts the first entry that passes the real binary, authority, backend,
  selection and usage checks, or refuses with exit 75 and lists every skip. An
  explicit `--agent` is pinned to its entry, so an `allow` list holds. `--skip-agent`
  is repeatable, and `session list` shows `route=#<n>` and `skipped=`. No file means
  no routing, and nothing shipped contains a preference.
- `nogg loop add`, `list`, `show`, `log`, `pause`, `resume`, `approve` and
  `remove` for managing host-approved recurring work, with atomic host state,
  hash-bound approvals, orchestrator guidance and the scheduled-loops guide.
- `nogg session signal blocked|done "<reason>"` lets a supervised Lead state
  the end of its work as a fact (allowed in the restricted profile, no network
  or Dolt); `session watch` reports it as its own event.
- Session events use one normalized schema with a field whitelist, redacted
  one-line excerpts and rotation at 256 KiB. Claude's launch settings now also
  wire `UserPromptSubmit`, `StopFailure` and `SessionEnd`, and Codex turns are
  read from the rollout with no hook install.
- Supervised Pi sessions load `.pi/extensions/nogging-lifecycle.ts`, which
  reports `agent_start`, `agent_settled`, extension prompts and shutdown through
  `session emit`, so Pi reads `working`, `idle` or `needs_input` in `watch`
  instead of `unknown`. It does nothing outside a supervised session, never
  uses `agent_end` as completion, and a missing file only warns at launch.
- `nogg session completion-check` and a bounded stop guard: an autonomous Lead on
  Claude Code, Codex or Pi that stops with uncommitted or unpushed work, or with
  no signal, is continued once with a fixed message. Any failure of the check
  allows the stop.
- `nogg session-hooks {status,install,remove} --agent codex` manages the one
  user-level Stop hook the guard needs on Codex, with trust recorded through
  Codex's own API. `doctor` reports its state, and `init` and `update` never
  install it.
- `nogg session capabilities` reports what a Lead of an agent and authority can
  do, derived from what launch resolves.
- `.pi/nogging/`: a home for optional Pi extensions that Pi never discovers, with
  conventions, shared helpers and an offline test runner
  (`scripts/pi-extensions.test.sh`). The installer copies it on `init` and
  `update` and enables nothing.
- The `pi_extensions` config key (default `[]`): the extensions every
  `session launch --agent pi` loads after the guard. An invalid value refuses the
  launch, and `validate` and `doctor` report it.
- `nogg pi-ext list|install|remove` manages an extension for standalone Pi through
  Pi's own package command, and `doctor` notes a missing install, a stale path and
  `npm:pi-glm-usage` next to `glm-usage`.
- The `glm-usage` Pi extension: a footer and `/glm-usage` command for the Z.ai
  coding-plan quota. It gets the key only from Pi, never prints it, marks a failed
  refresh stale, and shares a key-free snapshot. See `docs/pi-extensions.md`.
- `nogg usage --agent pi` reports the Z.ai 5-hour and weekly windows from that
  snapshot, refreshed by one bounded, key-safe probe through
  `pi auth print-api-key`. `PI_NOGG_USAGE_PROBE=0` makes it cache-only.
- Release procedure step 7: verify the documentation site before the tag with
  `scripts/docs-site.test.sh` and `scripts/docs-site-build` (every internal link and
  anchor checked), after the full build repaired broken links and stale claims in
  the site (#351). See `docs/releasing.md`.

### Changed

- Session dispatch is on by default: `session_dispatch.enabled` is `true` in the
  template, and a missing key or block reads as on. Only an explicit `false`
  switches it off, `retire_merged` stays `false`, and `update` keeps an existing
  value. Without an orchestrator or a timer it degrades quietly: nudges and CI
  tracking go on, the digest is held and `doctor` prints one NOTE each. See
  `docs/session-wake.md`.
- `nogg loop tick` runs one dispatch pass first, under its own lock and exception
  boundary, and `orchestrator run` writes the `orchestrator_context` values into
  the session's effective settings `env`.
- Pi usage is known when a Z.ai key is configured in Pi, so the launch gate checks
  its cap, estimate and reservations. It stays unknown, and follows
  `usage_gate.on_unknown`, for other providers, a missing key or an unsupported
  response.
- `session watch` also reads herdr's `agent_status` (`blocked` is a question,
  `done` is idle, `unknown` proves nothing), between the rollout and the pane.
- `session watch` classifies every agent from one evidence order (structured
  event, Codex rollout, pane adapter): an idle event yields to a pane that is
  working, a Claude session no longer reads `idle` during a later turn, and
  only question notifications (not `idle_prompt`) count as `needs_input`.
- A `session launch` that cannot write its session or usage state refuses before
  any side effect and says to signal blocked, instead of a raw `Errno 30`.
- `AGENTS.md` gains hard rule 6 and the autonomous prompt replaces waiting for CI
  with `session signal done`: a run ends with a signal, and a refused step means
  signal blocked at once.
- A Codex Lead launched for a Bead acknowledges its startup turn and waits for its
  kickoff, and `recover` labels a Bead a live session owns, so no Lead adopts it.

### Fixed

- The Z.ai quota parser accepts `CREDIT_LIMIT` windows, so `nogg usage --agent pi`
  and the `glm-usage` footer no longer lose the quota when the endpoint reports
  its limit that way (#350).
- A Lead launched for a Bead holds to its kickoff and that Bead, a Codex loop run binds
  only to its own rollout, and `doctor` reports the loop timer as unknown when
  `systemctl` is denied and dispatch health on the herdr backend.
- Loop `send` runs reach a target that is waiting on background tasks.

## [3.4.0] - 2026-10-30

### Fixed

- `token-usage report`, `session`, `export` and `status` no longer hang or
  fail with "local Dolt could not run" on a large usage store. Current facts
  are read from the base tables instead of the `current_*` views, which Dolt
  evaluates quadratically (77 s to 3 s for 6,430 usage events in one consumer
  store); `status` counts facts without loading them; every read query is
  bounded by the new `token_usage_query_timeout_seconds` (default 30) and a
  timeout says so and names the remedy.

### Added

- `nogg token-usage report --group-by bead` (and a `--bead` filter): fresh
  input, cache read, cache write, output and total tokens per Bead and
  runtime, plus the Bead's commits, production lines and tokens per
  production line from its `[<bead-id>]` commits (tests, `openspec/`,
  `.beads/` and lockfiles excluded). `docs/token-usage.md` documents it as
  the efficiency metric: fresh input and output per line are the cost of the
  work, cached re-reads show waiting and context growth.
- `nogg validate` also notes open tasks whose `[~N loc]` estimate is above the
  configured `bead_prod_lines` maximum without a reason, mirroring the minimum
  note. A note never fails `validate`.
- `nogg run-quiet [--log PATH] [--tail N] -- <command>` runs a long command
  (a suite, a build) as one blocking call: one `ok:` line on success, a
  `FAIL (exit N)` line plus the log tail on failure, the full output in a
  private log (removed after a passing run unless `--log` names it) and the
  exit code passed through. It applies the command floor and the calling
  session's own `Bash(...)` deny rules to the wrapped command, at any word
  position and inside `<shell> -c` scripts, and masks credential-looking
  values in the printed command.
- `doctor_agy_models_cache_seconds` (default 3600): `doctor` reuses a
  successful `agy models` listing per `agy` executable instead of spawning
  the probe on every run; a failed probe is never cached.

### Changed

- Planning splits a task above the configured Bead maximum; a task outside
  the range states its reason in the tag. `docs/configuration.md` records the
  measured sweet spot: 500–1000 production lines per Bead cost the fewest
  tokens per line, and a maximum far above it costs more per line.
- `nogg doctor`, `validate` and `usage` read the Codex rollouts
  incrementally: a per-root byte-offset index under the usage cache means
  only appended bytes are parsed, with the same result and damaged-line
  report as a full scan. On the delivery host a warm `doctor` fell from
  about 44 s to under 4 s and `usage --agent codex` from about 20 s to about
  1 s.
- Sharper test stages: before each commit only the tests of the changed files
  plus lint of those files; once per Bead the affected suite; the full suite
  is CI's job (`scripts/test` once per Bead only where a project has no CI).
  The same wording runs through `AGENTS.md`, `CLAUDE.md`, the shipped blocks,
  the launch prompts, `/orchestrate`, the specialists and the docs.
- No polling: Leads and specialists run a long command as one blocking call
  with a timeout or yield that covers it and never poll it. `AGENTS.md` adds
  per-runtime notes (Claude Code `timeout`/`run_in_background`, Codex
  `yield_time_ms` and one long `write_stdin` wait, Pi). In one consumer
  project half of all Codex tool calls had been such polls.

## [3.3.0] - 2026-10-28

### Added

- `task_sizing` in `.nogging/config.json` (`bead_prod_lines`, default
  400–1000 production lines per Bead; `commit_lines`, default 100–600 lines
  per commit) and `nogg task-sizing`, which prints the ranges in effect.
- `nogg validate` notes open tasks whose `[~N loc]` estimate is below the
  configured minimum without a reason, and changes whose open tasks mostly
  carry no estimate. A note never fails `validate`; existing changes stay
  valid.
- Security guidance for public projects: `docs/security-model.md` and the
  FAQ explain why a Beads remote must stay private and how to configure it
  safely, naming the `__dolt_remote_info__` table and recommending the seed
  commit be authored locally (#306).
- A troubleshooting page with symptom-cause-fix entries for the most common
  operational failures (#311).

### Changed

- Planning writes each task as a vertical slice delivering one testable
  capability (backend, API, UI and docs together) in the configured Bead
  range, with a `[~N loc]` estimate; a smaller task states its reason.
- Leads commit a Bead in several coherent commits within the configured
  commit range, each carrying the `[<bead-id>]` token with its tests; the
  evidence note lists every SHA.
- Staged testing replaces "always the full suite": affected tests while
  working, the affected suite plus lint before each commit, the full suite
  once per Bead. CI stays the final gate.
- In a repository Nogging is installed into, `scripts/test` runs only that
  repository's own tests; Nogging's shipped self-tests run with
  `NOGG_SELFTEST=1 scripts/test`. The Nogging repository runs everything.
- `recover` and `validate` LIMBO lines show how many commits carry a Bead's
  token, and the recovery playbook treats a LIMBO or `resumable` Bead as
  possibly partial work (#313).
- `docs/usage-limits.md` rewritten around `nogg usage`, including how to
  install the statusline capture wrapper with `nogg usage
  install-statusline` (#312, Refs #280).

### Fixed

- `scripts/nogg.test.sh` and `scripts/session-observability.test.sh` no
  longer read the operator's real `~/.codex` after a scenario that unset
  `CODEX_HOME`; on the delivery host that cost about 90 s per run.
- The docs-site guard test derives the owner-surname check from a hash so
  the surname itself stays out of the repository (#310).

## [3.2.0] - 2026-10-27

### Added

- A branded documentation site: the Just the Docs theme in Nogging colours
  with light and dark mode, self-hosted Poppins for the wordmark and
  headings, a landing page with a pinned quick start, sidebar sections and
  search, and new pages: Your first change, Claude Code guide, command
  reference, configuration reference and glossary. Internal pages are
  excluded from the site (#281 #288 #289 #291 #292 #293 #294 #296).
- An offline docs-site test suite (`scripts/docs-site.test.sh`) and a
  container build for the site (`scripts/docs-site-build`) (#289 #293).
- `THIRD_PARTY_NOTICES.md` carries the full MIT texts for the OpenSpec and
  Beads skill material and entries for Poppins (OFL 1.1) and Just the Docs
  (MIT) (#293).
- Pi can run on the herdr backend (#299).
- How to watch all herdr sessions at once with `herdr --session nogging`
  (#303).

### Changed

- The owner surname removed from `LICENSE` and `package.json`; the copyright
  holder is now "Jonas (JoMe92)" (#279).
- Agent Console sibling-project references removed (#287).
- Internal groundwork for scheduled loops (no user-facing command yet).

### Fixed

- Documentation consistency: pinned installer lines, stale facts and
  internal IDs removed (#291).
- Session logs stay readable when log rotation splits a UTF-8 character;
  rotation now cuts on character boundaries (#304).

## [3.1.1] - 2026-10-26

### Added

- `docs/` is now a Jekyll GitHub Pages site (`docs/_config.yml`), with new
  `docs/faq.md` and `docs/comparison.md` pages.
- `CITATION.cff` for citing Nogging, and a Discussions contact link in the
  issue template.
- A square social card, `docs/brand/nogging-social-card-square.png`
  (1080x1080).

### Changed

- New tagline "Structure for a team of agents." across the README banner,
  the social card and the logo.
- `package.json` description and keywords and `docs/project-identity.md` are
  aligned with the new GitHub description and 20 topics.
- README reworked for first-time visitors: keyword intro, badges, "Why
  Nogging?", "How it compares", FAQ, image alt texts and a Discussions link.
- Stale private-repository and 2.0.x statements removed from the docs.

### Security

- `zod` updated to 4.6.7, clearing GHSA-mrhx-c7xc-m3w5.
- `actions/setup-python` updated to v7.1.0.

## [3.1.0] - 2026-10-21

### Added

- Project effort overrides: a `tier_overrides` block in `.nogging/config.json`
  changes the effort of one tier and agent (Claude, Codex) with precedence
  explicit `--effort` > override > table. `models` shows `(project; table X)`,
  `session list` shows `(project)`, `models check` validates the block, and
  `doctor` NOTEs a malformed or redundant override. Apart from the Codex
  complex default listed under Changed, the shipped table is unchanged.
- `nogg worktree rebase` brings an implementation branch up to date with
  `origin/develop` on the side that can write `openspec/` (directly when
  unfenced, through the sandbox broker for a fenced Lead), with ordered
  refusals, a journal, a backup ref and `--continue`/`--abort`: an `openspec/`
  conflict aborts with the tree proven unchanged, a code-only conflict pauses
  (exit 3).
- A read-only worktree-integrity classifier reported by `doctor` and `recover`,
  and `nogg worktree repair <record> [--apply]` to restore a half-applied
  checkout (#241) without losing local edits.
- `scripts/hooks/pre-rebase` refuses a raw `git rebase` or `git pull --rebase`
  that would replay an `openspec/` change onto a read-only tree; the launch
  prompts tell Leads to use `nogg worktree rebase`.

### Changed

- The shipped Codex `complex` default is now `gpt-6.1-sol` at effort `low`
  (was `high`; `table_version` `2026-10-19`). The Claude defaults are
  unchanged. A project that wants the previous effort sets it with a
  `tier_overrides` entry.

### Fixed

- `init` and `update` install every packaged file with the executable bit it has in the package, not only the files named in an installer list. `scripts/session-pty-recorder` was created non-executable by an upgrade from `v2.2.0`, which made `doctor` fail its session-helper check (#263). A managed file that already has the packaged content but lost the bit is repaired by the next `update` (reported as `update`, `mode 0755`); `--dry-run` reports it without changing the file; `<file>.nogging-new` and `--force` overwrites are executable, and `<file>.orig` keeps the mode of the local file.

- `scripts/test` no longer goes red when the host `.nogging/config.json`
  selects the `herdr` session backend (#264): fixtures that copy the host
  config now pin the scratch repository to `tmux` through the shipped
  `scripts/lib/test-fixture-config.sh` helper, and
  `scripts/fixture-backend-pin.test.sh` runs the affected suites under a herdr
  host config.

## [3.0.0] - 2026-10-18

Upgrade notes: run `npx github:JoMe92/nogging#<new-tag> update` from each
installed repository. Since `update` now keeps locally modified managed files,
look for `<file>.nogging-new` files afterwards (`./scripts/nogg doctor` lists
them), merge what you want, and delete them; `update --force` instead
overwrites the file and keeps your copy as `<file>.orig`. Launch automation
that starts Codex or Antigravity planning sessions must now name an authority
(`--profile trusted`, `--profile restricted` or `--full-access`). Roll back to
`v2.2.0` only after every usage reservation is released (no active supervised
sessions), because `v2.2.0` cannot read the new reservation entries; see
`docs/failure-recovery.md`.

### Added

- **Safe session launch and Codex delivery guidance.** Document backend-safe
  session names, cleanup after failed launches, Codex paste-placeholder and
  startup-turn handling, busy-queue refusal, planner process identity recovery,
  and updating older vendored Nogging copies.
- **Codex `--effort` and the tier/model/effort combination.** `session launch --effort <level>` now works for Codex sessions, validated against Codex's reasoning-effort set and forwarded to the CLI. `--tier`, `--model` and `--effort` combine with a documented precedence (explicit flag over tier over profile), and `docs/model-selection.md` records the Product Owner cost policy: `gpt-6-luna` by default, `gpt-6.1-sol` only at low effort for extremely hard tasks.
- **Installer preflight.** `init` and `update` run an advisory host preflight that reports missing prerequisites before changing anything, without blocking the install.
- **Grouped installer output and numbered next steps.** `init`, `update` and `remove` group their output by file class with per-class counts, show each path once, collect preserved and forced files into a single review block and deduplicate warnings (`--verbose` lists every file). They end with a numbered next-steps block (required before optional) and a normalized readiness verdict that points to `/plan` when ready; `npx ... doctor` prints the report once, then the same verdict.
- **A rewritten README.** It leads newcomers from purpose to daily use and presents `v3.0.0` as the first public release, with every install command pinned to it.
- **A switchable, experimental session backend with herdr.** `session_backend: tmux|herdr` in `.nogging/config.json` and `session launch --backend` choose where a supervised session runs; `tmux` stays the default and recommended backend, and the Orchestration Agent stays on it. The herdr backend adds a PTY-recorded, size-rotated session log, a live `AGENT_STATUS` column in `session list`, `session herdr-server start` to start or verify the dedicated server, conditional `doctor` herdr checks and a setup guide (`docs/using-with-herdr.md`). Mixed backends run side by side, and `list`, `reap`, `stop`, `cleanup`, `attach` and `send` follow each record's own backend.
- **Codex exact resume.** `session launch --resume <thread-id>` now works for Codex sessions, through `codex resume <id>` inside the normal launch wrapper.
- **Reliable session input.** `session send`, `nudge` and `kickoff` paste with explicit bracketed paste (multiline text arrives intact), wait `session_submit_delay_seconds` before one Enter, and verify the submission by default for Claude, Codex and Antigravity. Codex queue delivery is checked against fresh receipts from the exact thread; a message that cannot be positively verified fails as unverified instead of reporting success, and is never silently re-queued. Kickoff waits for startup readiness (`session_startup_timeout_seconds`); the new `session_submit_delay_seconds`, `session_submit_verify_delay_seconds` and `session_delivery_timeout_seconds` keys are validated.
- **`nudge --message` replaces pending input completely.** It clears wrapped pending input row by row, checks the composer is empty, and submits only when it then holds exactly the message, on both backends.
- **`orchestrator restart` relaunches the agent.** It ends the live orchestrator session before restarting the unit, so the new supervisor starts Claude under the current prompt and settings and resumes the prior conversation. `--supervisor-only` keeps the old unit-only restart, and a restart from inside the orchestrator session is refused.
- **Launch-path fail-fast.** `session launch` checks that the agent binary resolves before any side effect, and fails non-zero with the startup-log tail when the session dies within a short settle window instead of printing a success summary.
- **Antigravity can search the web.** The `agy-guard` hook accepts `search_web` with a non-empty `query` (allowed under `trusted`, asks under `restricted`), and every denial now names its cause and the tool.
- **Usage visibility.** A missing usage source carries a remediation hint (`run nogg usage install-statusline` for Claude), shown by `nogg usage`, the launch warning and `doctor`. A launch admitted with unknown usage prints a prominent `WARN`, and `doctor` prints a NOTE explaining `usage_gate.on_unknown: "deny"`. The default stays `warn`. An unset Antigravity model reports `no model selected; pass --model <id>`, and a drift guard keeps the model-selection table mapped to a `/usage` group.
- **Installer change tracking.** `.nogging/installed-manifest.json` records SHA-256 digests of installed verbatim and documentation files, with baselines for `v2.1.0` and `v2.2.0` so installs without a manifest upgrade conservatively. `update` and `init` accept `--force`, `--dry-run` distinguishes preserved from overwritten files, `doctor` reports pending `<file>.nogging-new` files, and `remove` cleans the manifest.
- **A stable, versioned usage reservation format.** Reservation entries carry a schema version; readers keep valid accounting, never probe or reap an entry they do not understand, and refuse admission with a clear message when the ledger cannot be understood. `docs/failure-recovery.md` documents ledger recovery and rollback.
- **Test isolation.** `scripts/lib/test-env.sh` strips inherited `NOGG_*` and `NOGGING_ROOT` before any test runs, so direct test invocations no longer pick up a supervised session's identity, authority or task-tick broker. It ships with the other test helpers.

### Changed

- **BREAKING**: `update` (and re-running `init`) no longer overwrites a locally modified managed file. It keeps your file and writes the new upstream content to `<file>.nogging-new` with a warning. Automation that ran `update` to reset local edits now keeps them. **Migration:** pass `--force` to overwrite them (the previous file is saved as `<file>.orig`), or merge the `.nogging-new` file by hand and delete it.
- **BREAKING**: a Codex or Antigravity planning launch without `--profile` or `--full-access` is refused before any side effect, with a message naming the options. A command line that `v2.2.0` accepted now exits non-zero. **Migration:** add `--profile trusted`, `--profile restricted` or `--full-access` to the launch. Every launch now prints its effective profile.
- **BREAKING**: usage reservation entries are backend-neutral and versioned, and `v2.2.0` crashes on them with `KeyError: 'tmux'`. This makes the documented rollback ("run `update` from the exact preceding tag") unsafe while reservations exist. **Migration:** release every reservation, or wait for active sessions to end, before rolling back to `v2.2.0`; never split the ledger or delete live reservations (`docs/failure-recovery.md`).
- **Planning close order.** A planner now runs `plan-end` from its planning worktree while that worktree and its sandbox still exist, and retires the worktree last, from the surviving canonical checkout. All planning surfaces state the new order and use `openspec validate <change> --strict --no-interactive`. `session stop` waits, within its grace period, for the planner to exit and then releases the lock without `--force`.
- **Orchestrator state is read from the main checkout.** The orchestrator lock, singleton session name and systemd unit name resolve the same way from any worktree, so `recover`, `orchestrator status` and `doctor` report the real holder. `orchestrator run` in a linked worktree is refused. The lock's staleness is bound to the holder's liveness (PID, start time and PID namespace): a verified-alive holder is never stale, however old the lock.
- **`task-done` ticks the requesting checkout.** The sandbox broker ticks the `tasks.md` of the registered worktree that asked, and refuses anything else; an older broker that rejects the request is reported as needing a session relaunch rather than retried without the checkout.
- **Launch dependency check counts only blocking edges.** Only `blocks` (or untyped) dependency edges are unmet dependencies, in both `session launch` and the Lead launch guard; a `parent-child` link to an open epic no longer blocks a ready task.
- **Claude Stop and Notification hooks use an absolute path** resolved at launch, so `turn_end` and `needs_input` events are no longer lost after the agent changes directory.
- **Codex launch flags match the current CLI.** `--add-dir` is omitted for read-only launches, and `ask_for_approval = "untrusted"` is rejected during preflight (accepted values: `on-request`, `never`).
- **Codex usage observations stay valid until each window resets.** An aged observation is marked stale but still gates, so a known window over its cap denies the launch instead of being discarded as `unknown`.
- **Cleanup is safer.** `session cleanup` stops the dedicated tmux server only when it hosts no session, and removes only herdr panes that this checkout's records name. `worktree cleanup` refuses, before deleting anything, a worktree that is a mount point, contains the caller's current directory, or is another active session's working directory. A caller inside the OpenSpec sandbox never starts the shared tmux server (the launch is refused and points to an unsandboxed launch), and a server living in another namespace is reported by `doctor`, `session list` and `orchestrator status`.
- **Session logs are byte-bounded.** `session-log-writer` appends output as it arrives without waiting for a newline, keeps memory and every log generation within `session_log_max_bytes`, and `session cleanup` archives every rotated generation (both backends).

### Fixed

- A Codex planner could not run `plan-end` once its planning worktree was retired, and `worktree cleanup` could delete tracked files before failing with `Device or resource busy`.
- A day-old `orchestrator.lock` with a live holder read as stale and halted autonomous Lead sessions.
- A usage reservation written by a newer Nogging could make an older reader fail or reap a live entry; entries of an unknown version are now retained without probing.
- Antigravity's permanent status bar was mistaken for pending input when verifying a nudge, and a Codex pane message was reported as delivered without verification.
- Mixed-version and direct test invocations inherited the calling session's identity and could send fixture task ticks to the operator's live broker.

## [2.2.0] - 2026-10-11

### Added

- A fourth supervised agent runtime, **Google Antigravity (`agy`)**: `session launch --agent antigravity` (alias `agy`), `.agy.toml` launch profiles with model forwarding and exact-conversation resume, a fail-closed command-floor/`openspec/` write-boundary guard, a `session watch` pane adapter (working/idle/needs_input/limit), and three workflow skills (`nogging-plan`, `nogging-discovery-review`, `nogging-sync-now`). Shipped through the normal init/update/remove payload; `doctor` NOTEs when `agy` is absent or the repo isn't yet trusted.
- **Researched model/effort selection**: a shipped `.nogging/model-selection.json` rule table (`routine`/`standard`/`complex` tiers × Claude/Codex/Antigravity) and `scripts/nogg models` to print/validate it; `session launch --tier <tier>` resolves the table, with an explicit `--model`/effort override still taking precedence over the tier, and the tier over the profile.
- **Claude reasoning effort**, matching what Codex already had: optional `effort` in Claude launch profiles, `session launch --effort <level>`, forwarded through the wrapper as Claude's native `--effort` (including exact-conversation resumes), with the selection and its source recorded and shown in session listings.
- **Pre-launch usage gating**: `nogg usage --agent ... --json`, a quota-aware admission check that exits `75` when a launch would exceed a configured cap, atomic same-host concurrent reservations so two simultaneous launches can't both spend the last slot, an opt-in Claude statusline composition, and bounded learned per-agent/model usage estimates for when live quota data is unavailable.
- **Cross-session token usage tracking**: `nogg token-usage collect/report/session/export/status` persists attributable input/output/cache/thinking token counts, runtime, provider, model and task complexity for Claude, Codex and Antigravity sessions into a Nogging-owned sibling Dolt store (separate from Beads), with hourly/daily/session grouping, arbitrary time filters, and an explicit opt-in multi-device sync command.
- An interactive, whiptail-based `scripts/bootstrap` wizard: a welcome screen, an install-path prompt, an optional-components checklist, a guided GitHub/Claude Code/Codex login step, and a closing summary — the fully-automated, non-interactive path is unchanged and remains the default outside a real TTY.
- `scripts/nogg session launch` now refuses to start a Lead/specialist session whose Bead has an unmet, already-recorded dependency, naming the blocking Bead; a matching Claude-only `PreToolUse` hook catches the same case one step earlier. `doctor` also flags a currently-running session whose Bead became blocked after it started.
- `scripts/nogg session kickoff`/`--kickoff`, `scripts/nogg session nudge` (clear a stale/unsent pane input and resubmit it, or an explicit message), a new `awaiting_manual_approval` pane state for Claude, and `scripts/nogg session sweep` (flags `change-complete`, `bead-blocked`, or `has-unsent-input`) — surfaced together by `doctor`.
- A supervised `--role planning` session: it owns and releases the planning lock itself, gets role-specific kickoff and scoped orchestration permissions, while execution sessions stay fenced from `openspec/`.
- A validated `agent_state_roots` config key granting a Codex session specific agent-runtime state directories (e.g. Antigravity's), replacing the interim `NOGG_CODEX_EXTRA_WRITABLE_ROOTS` env var; an offline-by-default Codex sandbox diagnosis in `doctor` (deeper probes under `doctor --sandbox`).

### Changed

- The `trusted` launch profile's `permissions.defaultMode` is now `bypassPermissions` (was `auto`): `auto` silently fell back to fully manual when Claude's classifier was unavailable, exactly the unattended-reliability gap `--full-access` is supposed to close. The existing `deny` list is unchanged.

### Fixed

- A repository missing the session-launch wrapper or log-writer (common right after a fresh install) could fail a supervised agent before its first turn; `init`/`update` now ship and refresh both and preserve a startup error durably before tmux can discard the pane.
- One Bead with an incomplete OpenSpec label pair used to abort materialization and sync mirroring for every other, unrelated change; mapping failures are now quarantined to the affected change.
- Worktree-local ignored state could make discovery acknowledgements disappear after a sync and let the Pi guard treat the `openspec/` write boundary as open from a linked worktree; both now resolve their canonical location from the shared repository.

## [2.1.0] - 2026-10-03

### Added

- `scripts/nogg session watch`: agent-neutral session-state observability for
  Claude Code and Codex sessions (`working` / `waiting_background` / `idle` /
  `needs_input` / `limit` / `stalled` / `ended`), via per-agent adapters
  (patterns as data, not free-text keyword matching) plus an optional Claude
  `Stop`/`Notification` hook events layer. Usage-limit messages are recognized
  and resolved to an absolute reset timestamp. `scripts/nogg session
  resume-when-ready` waits out a detected limit and nudges the session to
  continue without switching models. `scripts/nogg session send --verify`
  confirms a message was actually submitted, not left sitting in an input box.
- Opt-in multi-machine Beads sync: `"multi_machine": true` in
  `.nogging/config.json` makes a `trusted`/orchestrator session `bd dolt pull`
  at session start and `bd dolt push` before ending if it wrote a Bead;
  `doctor` reports unpushed local Dolt state. Default stays off.
- Cloud session (Claude Code on the web) branch discipline: the managed
  instruction block states the assigned `claude/*` branch is never a PR
  source; an optional `SessionStart` hook template bootstraps `bd`/Dolt and
  git hooks in a fresh cloud container; `check-branch-name` gives a
  cloud-specific hint.
- `scripts/nogg task-done <bead-id>` ticks a closed Bead's `tasks.md` line
  immediately; `doctor` reports a change ready to archive once every mapped
  Bead is closed; `/plan`'s sequence gained a conditional archive step.
- `scripts/bootstrap`: a standalone, pinned-version bootstrap installer for
  the whole supported toolchain (Node via `nvm`, Claude Code, Codex, the
  OpenSpec CLI, `bd`, Dolt, `git`/`tmux`/`gh`) on Debian/Ubuntu Linux, runnable
  via `curl | bash` with no prerequisite but a shell. Idempotent; a
  pin-consistency test keeps it from drifting against `docs/compatibility.md`.
- A per-persona commit identity roster (Planner, Lead, Orchestrator, Sync, and
  each specialist) in `.nogging/config.json`'s `personas` key. A session's
  worktree carries its persona's `user.name`/`user.email`, isolated per
  worktree via `extensions.worktreeConfig`; the Lead Agent delegation protocol
  credits an incorporated specialist's work with a `Co-authored-by:` trailer.
  Tier 1 only (plain git identity) in this release — real GitHub `[bot]`
  identities via a registered GitHub App remain a documented, opt-in
  follow-up.

### Fixed

- `EnterWorktree`'s relocation-approval prompt blocked every autonomous Lead
  session on its first worktree entry; the autonomous launch prompt now
  instructs a plain `cd` instead, which Claude Code does not gate the same way.
- The `trusted` launch profile's `defaultMode` is now `auto`, not
  `acceptEdits`: an unattended `--full-access` session no longer hangs on its
  first qualifying Bash command waiting for an operator to approve it.
- A Codex session's `workspace-write` sandbox now includes the shared
  checkout (`--add-dir`) at every authority level, so a session running from
  an implementation/planning worktree can reach the shared `.git`/`.beads` it
  needs for `git commit`/`push` and `bd`/`scripts/nogg`.

## [2.0.2] - 2026-09-16

Documentation-only release: no installed CLI behavior changes.

### Removed

- The README's "Brand" section (palette hex table, typography note, the
  nogging timber-framing etymology, voice guidance). Brand-design detail an
  end user of the tool doesn't need — it already lives, more completely, in
  the private `JoMe92/rooftree` companion repo. `docs/brand/` itself (the
  actual logo/banner/social-card/diagram image assets the README embeds) is
  unaffected.

## [2.0.1] - 2026-09-15

Documentation-only release: no installed CLI behavior changes.

### Added

- Four diagrams in the README (communication model, tool map, quick start,
  daily workflow), rendered from the Nogging Claude Design project.
- A CI status badge and a "Tests and CI" section documenting every
  `nogging-validate.yml` job.
- A "Brand" section in the README with the palette sampled from the shipped
  brand assets.
- `docs/README.md`, a categorized index of the `docs/` folder (Concepts /
  Using Nogging / Releasing and maintaining).

### Changed

- Moved the brand asset directory to `docs/brand/` (was `brand/`).
- Moved product-planning and internal audit/status documents
  (`docs/product-identity/`, `docs/security/`,
  `docs/public-release-readiness-report.md`) to the new private
  `JoMe92/rooftree` companion repository; they are not something an end user
  of the public tool needs.
- `docs/architecture.md` is now linked from the README documentation table.

### Fixed

- The Quick start and Install sections were still pinned to the pre-rename
  `v1.6.0` tag despite `v2.0.0` having been tagged and released; bumped to
  the current tag.
- `docs/compatibility.md` still described "Nogging 1.6.x" and linked a
  superseded acceptance report as "latest".

## [2.0.0] - 2026-09-14

A major version bump: the Nogging rename changes technical identifiers
(CLI command, state root, commit trailer) that a `v1.x` installation
relied on — see the compatibility note under Changed. Released from
release candidate `v2.0.0-rc.2` (`v2.0.0-rc.1` was pushed, found unable
to upgrade a real v1.x install, and superseded by rc.2's `update`
migration fix) with no further code changes.

### Changed

- **BREAKING**: renamed the project from Agentsembli SpecForge to
  **Nogging**. The CLI command is now `nogg` (was `specforge`), the state
  root is `.nogging/` (was `.specforge/`), the commit trailer/env var are
  `Nogging-Writer`/`NOGGING_WRITER` (were `SpecForge-Writer`/`SPECFORGE_WRITER`),
  generated systemd units use the `nogg-` prefix (were `specforge-`), and the
  canonical repository is `JoMe92/nogging` (was `JoMe92/agentsembli-specforge`).
  See `docs/product-identity/` for the full provenance chain.

### Added

- Full brand identity assets and a rewritten, user-first `README.md`.
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, a refreshed `SECURITY.md` route,
  issue forms, and a pull-request template.
- CLI release-lifecycle commands: report the installed version, update to a
  pinned tag, roll back, and uninstall while preserving target-owned state.
- A documented compatibility policy and matrix (Node 18/20/22, Python
  3.9/3.11/3.13, Git, Bash, OpenSpec, Beads, Dolt, tmux, systemd, and every
  supported Claude/Codex/Pi path).
- A public security and threat-model guide.
- CI hardening: least-privilege workflow permissions, action revisions
  pinned to full SHAs, Dependabot for npm and Actions, and dependency,
  secret, and package-content gates — each verified to fail against an
  intentionally bad fixture and pass on the real repository.
- This changelog, a release-consistency check, checksum/SBOM generation,
  and an exact-tag install smoke test (`scripts/release-check`,
  `scripts/release-artifacts`, `scripts/release-smoke-test`); see
  `docs/releasing.md`.

### Fixed

- `recover`'s stale-claim check failed to parse Beads' `Z`-suffixed
  timestamps on Python 3.9/3.10 (`datetime.fromisoformat` only accepted the
  `Z` suffix from Python 3.11), so an old claim was silently never reported
  as stale on those versions.
- `update` refused outright against a real v1.x install (`no .nogging/config.json
  — run init first`) because it never recognized the legacy `.specforge/`
  state root. `init`/`update` now migrate `.specforge/` to `.nogging/` in
  place (config, launch-profiles, launch-prompts, locks, state) the first
  time either runs against a legacy install.

### Removed

- Minimized the published npm package payload: internal research notes,
  acceptance history, and generated/cache artifacts are no longer packed.
