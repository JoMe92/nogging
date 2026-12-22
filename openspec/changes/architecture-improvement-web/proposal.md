# The Console web views share one freshness line, and the owner identity moves out of the routes

## Why

The architecture review of 2026-12-22 (planning id arch66) looked at what the last five reviews skipped: `console/web` (views and models), `scripts/hooks`, the review nit about `console/server/owner-gate.js`, and the pending discoveries. It ran against develop `dfbca4bb`, and the Console suite (line coverage of `console/web` 97.0 %, measured with `node --test --experimental-test-coverage`) leaves few gaps. Six are proven with file and line evidence:

- **A server module imports from the routes.** `console/server/owner-gate.js:4-5` imports `secretsFor` from `routes/actions.js:38` and `identityOf` from `routes/planner.js:327`, so the shared gate depends on two route files, and nine route files import the same two helpers from sibling routes (`routes/csrf.js:5`, `planner-interview.js:15,20`, `planner-transfer.js:12,20`, `planner-artifacts.js:5,12`, `notifications.js:14-15`, `chat-image-read.js:10-11`, `chat-voice.js:17-18`, `pi-search.js:14-15`, `planner.js:36`). The helpers belong to the server, not to a route.
- **The "freshness line" is written ten times.** "Updated 40 s ago · the last refresh failed" is built from `formatAge`, `relativeAgeText`, one of three message pairs and a stale flag in `views/cockpit.js:57,99,215,304`, `views/cockpit-release.js:25`, `views/cockpit-discoveries.js:57`, `views/agents.js:80`, `views/settings.js:280`, `overview-model.js:23` and `ticket-read.js:70`. The copies already drift: `views/settings.js:283` prints the raw age ("Updated 5 min", German "Aktualisiert: 5 min") where every other page localises it ("Updated 5 min ago", "vor 5 min").
- **Four pages have wiring that no test runs.** `views/plan.js:61-75`, `views/changes.js:118-135`, `views/settings.js:346-369` (the routing read, its 401, its stale answer) and `views/queue.js:140-148,177-192` (a failed read, a drag) are uncovered, the same kind of gap the Agents page had before TASK-ACN-007.
- **Two browser-side modules with a security job have no test.** `notifications.js:27-38` (`notificationApi`: fetch the CSRF token, then POST with it) and `chat-image-prepare.js:54-86` (`blobBase64`, `browserImageTools`: the decode and re-encode that drops EXIF and location data) never run in the suite (coverage 84 % and 73 %).
- **The ticket page is the hottest oversized file.** `console/web/views/ticket.js` has 988 lines and 49 commits since 2026-10-01 (`chat.js` 60 and `views/chat.js` 69 are larger in churn but 628 and 619 lines). It holds seven section builders and the page itself, so every ticket task edits it and the tasks of a change must be serialized on it.
- **The cloud bootstrap hook names a pinned version it does not install.** `scripts/hooks/session-start-cloud-bootstrap:24-25,35-42` pins `bd_version="1.2.2"` and `dolt_version="2.3.1"`, prints "installing bd v1.2.2", then pipes the installer from the `main` branch; that installer ignores any version and installs the latest release (`scripts/install.sh` at tag v1.2.2, lines 296-322). Its test checks only the no-op guard.

## What changes

1. One server module holds the secret source and the owner identity; `owner-gate.js` and the routes import it. Behaviour stays.
2. One age-and-stale function in `console/web/format.js` builds the freshness line of the ten sites; the Settings page now localises its age (the one proven fix).
3. Tests show how the Plan, Changes, Settings and Queue pages read: a missing change, a failed read, a stale answer, a drag, and leaving the page.
4. Tests show the notification API's CSRF-then-POST order and the browser's image decode and re-encode.
5. `views/ticket.js` is split in two moves: the plan and results sections, then the release and review sections, each into its own module. No behaviour changes.
6. The cloud bootstrap hook fetches the installer from the pinned tag and warns when the installed `bd` or `dolt` is not the pinned version.

## Not planned

- `routes/chat-voice.js` and `routes/pi-search.js` hold the same hand-copied CSRF, origin and device check (`chat-voice.js:63-80`, `pi-search.js:68-82`). Dictation is local-recognizer work and the Pi search approval belongs to the open `plr-consent` change, both under the freeze; Decision 1 leaves their import paths on the old modules (re-exports) so neither file is touched, and they can take `ownerOf` later.
- `views/planner-context-panel.js` (72 % lines) is mostly the public web search and comparison flow (`:182-295`): Researcher work, not planned.
- `routes/chat-image-read.js:38-47` answers 404 where `ownerOf` answers 403, and the six planner routes check the token on POST only; both differ on purpose and stay.
- `console/web/messages.js` (2 654 lines) is two catalogs; large by content, not by structure, and ACN-005 just trimmed it. `chat.js`, `views/chat.js`, `views/graph.js` and `views/board.js` are large but no duplication or untested path was proven in them.
- The other hooks were read in full: `pre-commit`, `commit-msg`, `pre-rebase`, `pre-push`, `pre-tool-use-openspec-guard` and `agy-guard` each have a named test file (`pre-commit.test.sh`, `commit-msg.test.sh`, `pre-rebase-guard.test.sh`, `install-hooks.test.sh` (it pushes through the installed `pre-push`), `openspec-guard.test.sh`, `agy-guard.test.sh`) and no duplicated logic; nothing is planned for them.
- Enforcing the pinned `bd` version (downloading the release asset and its checksum instead of running the upstream installer) is a decision for the Product Owner; Decision 6 only makes the mismatch visible.
- Of the 455 pending discoveries (10 blocking) those that touch these areas were read: the two ACN rebase conflicts (`SPEC-3ogln`, `SPEC-rjt0j`) were resolved by the orchestrator and their PRs merged; the others are live acceptances, Pi/Researcher follow-ups, the loop send bug (`SPEC-jlj1`) and `SPEC-9pvs`, which sit under the freeze or in the open stage-2 decisions. None was acknowledged here.
- The five open stage-2 Product Owner decisions, dispatch, loops and session wake are not touched.
