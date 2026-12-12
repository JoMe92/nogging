## Context

Stage five of the Nogging Console. Input: the Product Owner's question of 2026-12-11 (see the
proposal), the briefs `console-brief.md` and `console-stage-three-brief.md` (local, gitignored),
`docs/console.md` and the shipped views.

What exists:

- Pages: Overview (`#/`, agents grouped by role, live through `nogg api watch`), Session, Agents
  (becoming the Settings area in `console-settings-and-polish`), Board, Roadmap and Ticket with the
  named actions of `console-tickets` and `console-board-actions`.
- Data reaches the Console only through `nogg api` (read-only, one JSON document per call, versioned,
  schemas and examples published in `docs/console-api.md`). The server keeps one refresher per verb,
  shared by every browser, running only while a browser looked within the last 5 minutes.
- Data the Console does not show yet, all available as JSON or files: `nogg usage --agent <a> --json`
  (quota windows), `nogg token-usage report --json` (tokens per runtime, model, task, Bead),
  `nogg test report --json` and `.nogging/state/testing/runs.jsonl` (test runs),
  `.nogging/state/testing/nightly-last.json`, the test-slot lock files (holders and queue),
  `nogg loop list --json`, `nogg pause --status --json`, `nogg discoveries` (pending discovery Beads),
  the pull-request reader and its 120 s cache in `scripts/lib/console_api_evidence.py`, `git` refs and
  tags, `CHANGELOG.md`, `docs/acceptance/*.md`, and the "ready to archive" rule of `nogg doctor`.
- The design system of `console-settings-and-polish` (Decision 9 there: shared tokens, components,
  states, the stylesheet scan) is planned and lands before this change's pages.

## Goals / Non-Goals

**Goals:**

- One place answers "does anything need me?" and "is the system healthy?" in a few seconds, on a phone
  too.
- Quota, tokens, pull requests, CI, tests, discoveries and release readiness are visible without a
  terminal.
- The Roadmap tells what can start now and what blocks the rest.

**Non-Goals:**

- No new write: no action, no write route, no control that changes state. Triage, release cuts,
  session control and pausing stay where they are (Decision 12 lists them as later ideas).
- No change to the design system, the Settings area or the session page (`console-settings-and-polish`).
- No feature for dispatch, loops, session wake or Antigravity (feature freeze, Decision 11).
- No currency estimates (Decision 6).

## Decisions

### Decision 1: A Cockpit area becomes the start page

The navigation becomes Cockpit, Overview, Board, Roadmap, Settings. Cockpit has sub-pages with the
shared submenu component (as the Settings area): "Today" (`#/cockpit`), "Usage" (`#/cockpit/usage`),
"Delivery" (`#/cockpit/delivery`), "Discoveries" (`#/cockpit/discoveries`) and "Release"
(`#/cockpit/release`). `#/` opens "Today"; the Overview moves unchanged to `#/overview`. A sub-page is
in the submenu only once its task has landed. The Cockpit navigation entry carries the number of
act-now items of the "Needs you" list (Decision 3), hidden at zero.

Rejected: *putting the new panels on the Overview* (`console-settings-and-polish` keeps the Overview a
light list of agents); *one top-level entry per page* (nine entries do not fit a phone's navigation);
*keeping the Overview as start page* (the Product Owner's first question is "does anything need me",
not "which agents run").

### Decision 2: One read-only `nogg api` verb per page, degrading per section

Each page has one new verb: `attention`, `health`, `usage`, `delivery`, `discoveries`, `release`. Each
has the envelope, exit codes, schema and example of the existing verbs, changes nothing, and finishes
within 8 seconds. A verb is made of sections; each section reads one source and is either
`{"state": "ok", ...}` or `{"state": "unavailable", "error": "<code>"}`. A failing or slow source makes
only its section unavailable, never the verb. No verb runs `git fetch`, a provider usage probe or any
network call except `gh`, and `gh` only through a private cache in `nogg`'s cache directory with a
10 s timeout per call.

The Console reads each verb through one shared refresher, only while a browser looked within the last
5 minutes: `attention` every 30 s, `health` every 15 s, `usage`, `delivery` and `discoveries` every
60 s, `release` every 120 s. A failed read keeps the last good answer, marked stale with its age. Pages
poll the Console at the same pace; nothing is pushed over the event stream in this change.

Rejected: *one `status` verb for everything* (one slow source, `gh` above all, would stall every page,
and the paces differ); *the Console reading files itself* (stage one: state only through `nogg api`);
*pushing changes over `/api/v1/events`* (the watcher follows sessions only; polling at these paces is
cheap and keeps one live path).

### Decision 3: "Needs you" is computed, not stored

`nogg api attention` derives its items on every read and stores nothing; an item disappears when its
fact changes. Each item has a kind, a level (`act` or `watch`), the time since when it holds, a title
(text), and a target: a Console address (ticket, session, Cockpit sub-page) or a pull request link
that passes the existing link check. Kinds:

| Kind | Level | Source |
| --- | --- | --- |
| `session-needs-input` | act | live status `needs_input` |
| `session-blocked` | act | a current `blocked` signal |
| `session-limit` | watch | live status `limit`, with the reset time |
| `plan-awaits-release` | act | human ticket at stage `plan-review` |
| `result-awaits-review` | act | human ticket at stage `review` |
| `planner-ended` | watch | human ticket at stage `planner-ended` |
| `discovery-blocking` | act | blocked Bead with the `discovery` label |
| `bead-blocked` | watch | blocked Bead without that label |
| `acceptance-unsigned` | watch | a `docs/acceptance/<date>-<change>.md` with an empty `Signed-off-by:` line whose change is not archived |
| `develop-diverged` | watch | local `develop` both ahead of and behind `origin/develop` |
| `ci-failing` | act | an open pull request against `develop` with failing checks (added with Delivery, Decision 7) |

Order: `act` before `watch`, then oldest first. At most 100 items are listed, with the total count.
The Product Owner cannot dismiss an item in this change.

Rejected: *a stored inbox with acknowledgements* (new state and a write path; a later idea); *pushing
notifications* (later idea, needs a channel decision).

### Decision 4: Health reads local state only

`nogg api health` sections: `host` (1-, 5- and 15-minute load, cores, the share of memory in use),
`tests` (heavy slots held with each holder's stage and age, the queue length, the last nightly run's
result and time), `loops` (count active and paused, the next due run, the latest failed run), `pause`
(held or not, until when, kept loops), `sessions` (counts per role and live status), `sync` (local
`develop` ahead and behind `origin/develop`, and the age of the last fetch from the time of
`FETCH_HEAD`). Loops and pause are read through the same readers as `nogg loop list --json` and
`nogg pause --status --json`; the test-slot state through the reader `nogg test` uses. On "Today" the
panel shows each section as a line with a level (`ok`, `watch`, `act`, `unknown`): load above the core
count is `watch`, a slot queue longer than 2 is `watch`, a failed nightly or a failed loop run is
`watch`, `develop` diverged is `watch`.

### Decision 5: Usage never probes

`nogg api usage` reads, per harness (Claude, Codex, Pi, Antigravity), the same normalized observation
as `nogg usage --agent <a> --json` but in a mode that never runs a provider probe and never spawns an
agent: Pi and Antigravity show their cached snapshot with its age, or `not_sampled` with the terminal
command that samples it. A stale or unknown observation is shown as such, never as zero. A `tokens`
section reads `nogg token-usage report --json` for the current UTC day and the last 7 days, grouped by
runtime and model, plus the 10 Beads with the most tokens in 7 days. The page shows each window as a
bar with its used share, reset time and age.

### Decision 6: Tokens, not money

The usage page shows tokens and the provider's own used share of each window, never a currency
amount. Subscription plans are not billed per token and price tables change; a wrong price is worse
than none. Rejected: *a configurable price table* (another setting to keep current, for a number no
decision depends on today).

### Decision 7: Delivery reads pull requests through one cached list

`nogg api delivery` sections: `pulls` (open pull requests against `develop`: number, title as text,
branch, draft, check state from the existing state mapping, the Bead token taken from the title or the
branch, updated time; one `gh pr list` call cached for 60 s), `merged` (the last 10 merged into
`develop`, from the same cache), `develop_ci` (the check state of the latest run on `develop`), `tests`
(the `nogg test report --json` trend for 7 days: runs and failures per stage, and time waited for a
slot), and `sync` (as in Decision 4). A missing or unauthenticated `gh` makes `pulls`, `merged` and
`develop_ci` unavailable with `gh_unavailable`; the rest still answers. The same task adds the
`ci-failing` kind to `nogg api attention`, read from the same cache, so "Needs you" makes no `gh` call
of its own.

### Decision 8: Discoveries are listed, not triaged

`nogg api discoveries` lists what `nogg discoveries` counts as pending: blocking first, then open and
in-progress, then closed and awaiting planning review, each with Bead id, title, status, change, age
and the latest discovery note cut to 600 bytes (text). It returns the counts per group. The page
filters by group and change and links each Bead to its ticket page. Acknowledging stays with the
planning session (`/discovery-review`, `nogg discoveries --ack`).

### Decision 9: The roadmap shows the frontier

`nogg api roadmap` gains per change the counts `ready` (open, listed by `bd ready`), `in_work`,
`blocked`, `waiting` (open, not ready, not blocked) and `closed`, and per open task Bead the ids of its
open blockers. A top-level `flow` section gives human tickets per stage, Beads closed in the last 7
days, and the age of the oldest in-progress Bead. The Roadmap view shows the flow line on top, a
"Ready now" line per change with the ready Beads, and for a waiting Bead "waits for <ids>" with links.
The existing fields stay unchanged.

### Decision 10: Release readiness is a checklist, not a verdict

`nogg api release` sections: `tag` (latest version tag, its date, commits on `develop` since it, how
many are `feat`, `fix` and other), `changelog` (the lines under `[Unreleased]` in `CHANGELOG.md`, at
most 200, as text), `archive` (changes whose mapped Beads are all closed, the rule of `nogg doctor`),
`acceptance` (per active change its acceptance report's state: none, unsigned or signed), `develop_ci`
and `sync` (as in Decision 7, from the same cache). The page shows each check with a level and says
"N of M checks pass". It never says "ready to release" by itself and offers no release action; cutting
a release stays with the operator or the Orchestration Agent (`docs/releasing.md`).

### Decision 11: Read-only, and the feature freeze

Nothing in this change adds a feature to dispatch, loops, session wake or Antigravity: loop, pause and
test-slot state is read through the existing readers, and no behaviour of those subsystems changes.
The change adds no action, no write route and no control that changes state; the Console's security
rules (login on every bind, text as text, local assets, strict policy) apply unchanged. Every string
from a repository, a Bead, a pull request, a changelog or a note is shown as text. No verb returns an
e-mail address, a person's name from a Bead's owner field, a token or a credential; owner and author
fields are left out.

### Decision 12: Later ideas, not planned now

Ranked after this change, to be planned when the Product Owner picks them: (1) an activity feed "since
you last looked" (sessions started and ended, Beads closed, merges, releases); (2) phone push for "Needs
you" items; (3) discovery triage and "turn into ticket" from the Console (a named action through the
existing grant path); (4) stopping or pausing a session from the Console (operator-gated, a security
change); (5) per-ticket token cost and lead time on the ticket page; (6) a timeline of changes and
release groups; (7) cutting a release from the Console; (8) one Console over several repositories.

### Decision 13: Task order and file ownership

- TASK-CKP-001 owns `console/web/router.js` and `console/web/app.js` changes for the Cockpit area, the
  Cockpit shell view and its stylesheet, `scripts/lib/console_api_attention.py`.
- 002 owns `scripts/lib/console_api_health.py` and the health panel on "Today".
- 003, 004, 005 and 007 each own their verb module and sub-page; each adds its route and submenu entry
  to the files of 001, so they start after 001 is integrated. 004 also adds `ci-failing` to the
  attention module; 007 reads the cache and sync helpers of 004 and starts after it.
- 006 owns the roadmap fields in `scripts/lib/console_api_tickets.py` and `console/web/views/roadmap.*`;
  it starts after the Roadmap moved onto the design system (TASK-CSP-007).
- Every page is built from the shared components of the design system and passes its stylesheet scan;
  001 starts after TASK-CSP-006.

## Risks / Trade-offs

- **`gh` cost and rate limits.** One list call per 60 s while a browser looks, cached; failure degrades
  only the `gh` sections.
- **Test budget.** CI's test step has a 4-minute budget (`test-slimming`). Tests are small and pure on
  fixtures; at most one medium case per verb.
- **Noise in "Needs you".** Many old blocked Beads could crowd the list. `act` items come first, old
  unsigned reports are filtered by active change, and the list is capped with a total.
- **Merge contention** on `router.js` and `app.js` between 003, 004, 005 and 007. Each adds one route
  and one submenu entry; whoever merges second keeps both.

## Open Questions

None blocking. Defaults chosen: the Cockpit is the start page (the Product Owner can veto and keep the
Overview); no currency; "Needs you" cannot be dismissed in this change.
